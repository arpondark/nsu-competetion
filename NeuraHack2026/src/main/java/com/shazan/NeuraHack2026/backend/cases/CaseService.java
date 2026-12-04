package com.shazan.NeuraHack2026.backend.cases;

import com.shazan.NeuraHack2026.backend.common.ApiException;
import com.shazan.NeuraHack2026.backend.common.DataChangedEvent;
import com.shazan.NeuraHack2026.backend.common.Roles;
import com.shazan.NeuraHack2026.backend.crews.CrewService;
import com.shazan.NeuraHack2026.backend.crews.CrewService.CrewLive;
import com.shazan.NeuraHack2026.backend.ingest.FileIngestor.WorkOrderChange;
import com.shazan.NeuraHack2026.backend.intel.IntelligenceService;
import com.shazan.NeuraHack2026.backend.persistence.CaseRepository;
import com.shazan.NeuraHack2026.backend.persistence.CaseRepository.AuditEntry;
import com.shazan.NeuraHack2026.backend.persistence.CaseRepository.CaseRecord;
import com.shazan.NeuraHack2026.backend.persistence.DataTablesRepository;
import com.shazan.NeuraHack2026.backend.store.DataStore;
import com.shazan.NeuraHack2026.intelligence.api.DmaAssessment;
import com.shazan.NeuraHack2026.intelligence.clock.SimulatedClock;
import com.shazan.NeuraHack2026.intelligence.data.Records.Crew;
import com.shazan.NeuraHack2026.intelligence.data.Records.WorkOrder;
import io.micrometer.core.instrument.MeterRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.*;

import static com.shazan.NeuraHack2026.backend.cases.CaseStateMachine.*;

/**
 * Human case workflow with a full audit trail. The engine only suggests a crew; only a transition
 * made here by a person assigns one. The linked work order follows the case status.
 */
@Service
public class CaseService {

    private static final Logger log = LoggerFactory.getLogger("cases");

    public record TransitionRequest(String action, String crewId, String note, String resolutionCode,
                                    Boolean evidenceReviewed) {
    }

    private final CaseRepository repo;
    private final DataStore store;
    private final DataTablesRepository tables;
    private final SimulatedClock clock;
    private final IntelligenceService intel;
    private final ApplicationEventPublisher events;
    private final MeterRegistry meters;
    private final CrewService crews;

    public CaseService(CaseRepository repo, DataStore store, DataTablesRepository tables, SimulatedClock clock,
                       IntelligenceService intel, ApplicationEventPublisher events, MeterRegistry meters,
                       CrewService crews) {
        this.crews = crews;
        this.repo = repo;
        this.store = store;
        this.tables = tables;
        this.clock = clock;
        this.intel = intel;
        this.events = events;
        this.meters = meters;
    }

    /** Startup / reset: one case per work order that is not closed, so ownership is visible from the start. */
    @Transactional
    public int seedFromWorkOrders() {
        int n = 0;
        Instant now = clock.now();
        for (WorkOrder w : store.workOrders()) {
            if ("closed".equals(w.status()) || repo.openCaseForWorkOrder(w.woId()).isPresent()) {
                continue;
            }
            String status = fromWorkOrderStatus(w.status());
            CaseRecord c = new CaseRecord(repo.nextCaseId(), w.dmaId(), w.woId(), status, w.assigneeRole(), null, null,
                    nextStep(status), null, now, now, null, null);
            repo.insert(c);
            repo.audit(c.caseId(), w.woId(), Roles.SYSTEM, "seed", null, status,
                    "seeded from work order " + w.woId() + " (" + w.type() + ", " + w.status() + ")", now);
            n++;
        }
        return n;
    }

    @Transactional
    public CaseRecord create(String dmaId, String note, String actor) {
        if (!store.dmaIds().contains(dmaId)) {
            throw ApiException.notFound("DMA", dmaId);
        }
        repo.openCaseForDma(dmaId).ifPresent(c -> {
            throw new ApiException(HttpStatus.CONFLICT, "CASE_ALREADY_OPEN",
                    "an open case already exists for " + dmaId, Map.of("case_id", c.caseId()));
        });
        Instant now = clock.now();
        UUID run = intel.latest().map(l -> UUID.fromString(l.run().runId())).orElse(null);
        String woId = store.workOrders().stream().filter(w -> w.dmaId().equals(dmaId) && !"closed".equals(w.status()))
                .map(WorkOrder::woId).findFirst().orElse(null);
        CaseRecord c = new CaseRecord(repo.nextCaseId(), dmaId, woId, OPEN, actor, null, null, nextStep(OPEN), run,
                now, now, null, null);
        repo.insert(c);
        repo.audit(c.caseId(), woId, actor, "create", null, OPEN, note, now);
        logTransition(c.caseId(), null, OPEN, actor, "create");
        return c;
    }

    @Transactional
    public CaseRecord transition(String caseId, TransitionRequest req, String actor) {
        CaseRecord c = get(caseId);
        String action = req.action() == null ? "" : req.action().trim().toLowerCase(Locale.ROOT);
        Transition t = ACTIONS.get(action);
        if (t == null) {
            throw ApiException.badRequest("unknown action '" + req.action() + "'; use one of " + new TreeSet<>(ACTIONS.keySet()));
        }
        if (!t.from().contains(c.status())) {
            throw ApiException.unprocessable("ILLEGAL_TRANSITION", "cannot " + action + " a case in status " + c.status(),
                    Map.of("allowed_from", t.from()));
        }
        Instant now = clock.now();
        String crewId = c.assignedCrewId();
        String sentTo = c.sentTo();
        String owner = c.ownerRole();
        String resolution = c.resolutionCode();
        Instant closedAt = c.closedAt();
        switch (action) {
            case "assign" -> {
                if (req.crewId() == null || req.crewId().isBlank()) {
                    throw ApiException.unprocessable("CREW_REQUIRED", "crew_id is required to assign");
                }
                Crew crew = store.crew(req.crewId()).orElseThrow(() -> ApiException.notFound("crew", req.crewId()));
                CrewLive live = crews.live(crew.crewId(), now).orElseThrow();
                if (!CrewService.AVAILABLE.equals(live.status())) {
                    throw ApiException.unprocessable("CREW_NOT_AVAILABLE", crew.crewId() + " cannot take this job: "
                            + live.reason().toLowerCase(Locale.ROOT));
                }
                boolean review = intel.latestFor(c.dmaId()).map(DmaAssessment::reviewRequired).orElse(true);
                if (review && !Boolean.TRUE.equals(req.evidenceReviewed())) {
                    throw ApiException.unprocessable("EVIDENCE_REVIEW_REQUIRED",
                            "the latest assessment needs human review: send evidence_reviewed=true to confirm");
                }
                crewId = crew.crewId();
                sentTo = crew.crewId();
                owner = crew.assigneeRole() != null ? crew.assigneeRole() : owner;
            }
            case "acknowledge" -> {
                if (!Roles.CREW_LEAD.equals(actor)) {
                    throw ApiException.unprocessable("ROLE_NOT_ALLOWED", "acknowledge is done by a crew_lead (X-Role)");
                }
            }
            case "escalate" -> {
                if (req.note() == null || req.note().isBlank()) {
                    throw ApiException.unprocessable("NOTE_REQUIRED", "a note is required to escalate");
                }
                sentTo = "supervisor";
                crewId = null; // the crew is released; the supervisor reassigns or closes
            }
            case "close" -> {
                if (req.resolutionCode() == null || !RESOLUTION_CODES.contains(req.resolutionCode())) {
                    throw ApiException.unprocessable("RESOLUTION_REQUIRED", "resolution_code must be one of "
                            + new TreeSet<>(RESOLUTION_CODES));
                }
                resolution = req.resolutionCode();
                closedAt = now;
            }
            default -> {
            }
        }
        CaseRecord updated = new CaseRecord(c.caseId(), c.dmaId(), c.woId(), t.to(), owner, crewId, sentTo,
                nextStep(t.to()), c.openedFromRun(), c.createdAt(), now, closedAt, resolution);
        repo.update(updated);
        String note = req.note();
        if ("assign".equals(action)) {
            note = (note == null ? "" : note + "; ") + "crew " + crewId + (Boolean.TRUE.equals(req.evidenceReviewed())
                    ? "; evidence reviewed" : "");
        } else if ("close".equals(action)) {
            note = (note == null ? "" : note + "; ") + "resolution " + resolution;
        }
        repo.audit(c.caseId(), c.woId(), actor, action, c.status(), t.to(), note, now);
        meters.counter("case_transitions_total", "action", action).increment();
        if (c.assignedCrewId() != null && ("close".equals(action) || crewId == null)) {
            log.atInfo().addKeyValue("event", "crew_released").addKeyValue("crew_id", c.assignedCrewId())
                    .addKeyValue("case_id", c.caseId()).addKeyValue("action", action).log("crew_released");
        }
        logTransition(c.caseId(), c.status(), t.to(), actor, action);

        if (c.woId() != null && t.workOrderStatus() != null) {
            syncWorkOrder(c.woId(), t.workOrderStatus(), closedAt, resolution, actor, c.caseId(), now);
        }
        if (t.workOrderStatus() != null) {
            // assign / escalate / close change crew load: re-rank so crew suggestions stay true
            events.publishEvent(new DataChangedEvent("case_transition"));
        }
        return updated;
    }

    private void syncWorkOrder(String woId, String woStatus, Instant closedAt, String resolution, String actor,
                               String caseId, Instant now) {
        store.workOrder(woId).ifPresent(w -> {
            if (w.status().equals(woStatus)) {
                return;
            }
            store.upsertWorkOrders(List.of(new WorkOrder(w.woId(), w.dmaId(), w.openedAt(), w.type(), woStatus,
                    w.priorityHint(), w.slaHoursRemaining(), w.assigneeRole(),
                    "closed".equals(woStatus) ? closedAt : w.closedAt(),
                    "closed".equals(woStatus) ? resolution : w.resolutionCode(), w.notes())), "case");
            tables.syncAll(store);
            repo.audit(caseId, woId, actor, "work_order_status", w.status(), woStatus, "work order follows the case", now);
        });
    }

    /** A replayed / uploaded work-order update (Scenario E): audit it and close the linked case as `system`. */
    @Transactional
    public void onWorkOrderChange(WorkOrderChange ch) {
        Instant now = clock.now();
        Optional<CaseRecord> open = repo.openCaseForWorkOrder(ch.woId());
        String caseId = open.map(CaseRecord::caseId).orElse(null);
        repo.audit(caseId, ch.woId(), Roles.SYSTEM, "work_order_update", ch.fromStatus(), ch.toStatus(),
                "status " + ch.fromStatus() + " -> " + ch.toStatus()
                        + (ch.closedAt() == null ? "" : "; closed_at " + ch.closedAt())
                        + (ch.resolutionCode() == null ? "" : "; resolution " + ch.resolutionCode()), now);
        if (open.isPresent() && "closed".equals(ch.toStatus())) {
            CaseRecord c = open.get();
            String resolution = ch.resolutionCode() != null && RESOLUTION_CODES.contains(ch.resolutionCode())
                    ? ch.resolutionCode() : "other";
            Instant closedAt = ch.closedAt() != null ? ch.closedAt() : now;
            repo.update(new CaseRecord(c.caseId(), c.dmaId(), c.woId(), CLOSED, c.ownerRole(), c.assignedCrewId(),
                    c.sentTo(), nextStep(CLOSED), c.openedFromRun(), c.createdAt(), now, closedAt, resolution));
            repo.audit(c.caseId(), ch.woId(), Roles.SYSTEM, "close", c.status(), CLOSED,
                    "closed by work order update; resolution " + resolution, now);
            logTransition(c.caseId(), c.status(), CLOSED, Roles.SYSTEM, "close");
            if (c.assignedCrewId() != null) {
                log.atInfo().addKeyValue("event", "crew_released").addKeyValue("crew_id", c.assignedCrewId())
                        .addKeyValue("case_id", c.caseId()).log("crew_released");
            }
        }
    }

    public CaseRecord get(String caseId) {
        return repo.find(caseId).orElseThrow(() -> ApiException.notFound("case", caseId));
    }

    public List<CaseRecord> list(String status, String dmaId) {
        return repo.list(status, dmaId);
    }

    public List<AuditEntry> audit(String caseId) {
        return repo.audit(caseId);
    }

    public String auditCsv() {
        StringBuilder sb = new StringBuilder("id,case_id,wo_id,actor_role,action,from_status,to_status,note,sim_time,wall_time\n");
        for (AuditEntry a : repo.allAudit()) {
            sb.append(a.id()).append(',').append(csv(a.caseId())).append(',').append(csv(a.woId())).append(',')
                    .append(csv(a.actorRole())).append(',').append(csv(a.action())).append(',').append(csv(a.fromStatus()))
                    .append(',').append(csv(a.toStatus())).append(',').append(csv(a.note())).append(',')
                    .append(a.simTime()).append(',').append(a.wallTime()).append('\n');
        }
        return sb.toString();
    }

    private static String csv(String v) {
        if (v == null) {
            return "";
        }
        return v.contains(",") || v.contains("\"") || v.contains("\n") ? "\"" + v.replace("\"", "\"\"") + "\"" : v;
    }

    private static void logTransition(String caseId, String from, String to, String actor, String action) {
        log.atInfo().addKeyValue("event", "case_transition").addKeyValue("case_id", caseId)
                .addKeyValue("action", action).addKeyValue("from", from).addKeyValue("to", to)
                .addKeyValue("actor_role", actor).log("case_transition");
    }
}
