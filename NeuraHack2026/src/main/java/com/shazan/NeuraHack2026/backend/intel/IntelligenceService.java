package com.shazan.NeuraHack2026.backend.intel;

import com.shazan.NeuraHack2026.backend.common.ApiException;
import com.shazan.NeuraHack2026.backend.common.DataChangedEvent;
import com.shazan.NeuraHack2026.backend.persistence.DataTablesRepository;
import com.shazan.NeuraHack2026.backend.persistence.RankingRepository;
import com.shazan.NeuraHack2026.backend.store.DataStore;
import com.shazan.NeuraHack2026.intelligence.api.DmaAssessment;
import com.shazan.NeuraHack2026.intelligence.clock.SimulatedClock;
import com.shazan.NeuraHack2026.intelligence.data.DataSnapshot;
import com.shazan.NeuraHack2026.intelligence.data.SnapshotLoader;
import com.shazan.NeuraHack2026.intelligence.orchestrator.IntelligenceOrchestrator;
import com.shazan.NeuraHack2026.intelligence.orchestrator.RoleToggles;
import com.shazan.NeuraHack2026.intelligence.orchestrator.RunResult;
import com.shazan.NeuraHack2026.intelligence.role.reports.ReportsAnalyzer;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;

import java.time.Instant;
import java.util.*;

@Service
public class IntelligenceService {
    private static final Logger log = LoggerFactory.getLogger("intel");

    public record LatestRanking(RunResult run, String trigger, Instant computedAt, boolean fallbackUsed,
                                JsonNode pythonResult) {
    }

    private final DataStore store;
    private final SimulatedClock clock;
    private final IntelligenceOrchestrator orchestrator;
    private final FailableFusionEngine fusion;
    private final RankingRepository rankings;
    private final MeterRegistry meters;
    private final DataTablesRepository tables;
    private final PythonIntelligenceClient python;
    private final PythonSnapshotMapper snapshots;
    private final PythonRankingAdapter adapter;
    private final PythonCheckpointRepository checkpoints;
    private final RoleToggles toggles;
    private final boolean legacy;
    private final Object runLock = new Object();

    private volatile LatestRanking latest;
    private volatile DataSnapshot lastSnapshot;
    private volatile String lastError;
    private volatile String lastPersistError;
    private volatile boolean running;

    public IntelligenceService(DataStore store, SimulatedClock clock, IntelligenceOrchestrator orchestrator,
                               FailableFusionEngine fusion, RankingRepository rankings, MeterRegistry meters,
                               DataTablesRepository tables, PythonIntelligenceClient python, PythonSnapshotMapper snapshots,
                               PythonRankingAdapter adapter, PythonCheckpointRepository checkpoints, RoleToggles toggles,
                               @Value("${app.intelligence-provider}") String provider) {
        this.store = store;
        this.clock = clock;
        this.orchestrator = orchestrator;
        this.fusion = fusion;
        this.rankings = rankings;
        this.meters = meters;
        this.tables = tables;
        this.python = python;
        this.snapshots = snapshots;
        this.adapter = adapter;
        this.checkpoints = checkpoints;
        this.toggles = toggles;
        this.legacy = switch (provider) {
            case "python" -> false;
            case "legacy" -> true;
            default -> throw new IllegalArgumentException("INTELLIGENCE_PROVIDER must be python or legacy");
        };
    }

    @TransactionalEventListener(fallbackExecution = true)
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void onDataChanged(DataChangedEvent event) {
        run(event.trigger());
    }

    public Object runLock() {
        return runLock;
    }

    /** Called before replacing the source timeline. */
    public void clearRanking() {
        synchronized (runLock) {
            latest = null;
            lastSnapshot = null;
            lastError = null;
        }
    }

    public LatestRanking run(String trigger) {
        synchronized (runLock) {
            return runOnce(trigger);
        }
    }

    private LatestRanking runOnce(String trigger) {
        if (!store.isLoaded()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "NOT_LOADED", "data is not loaded yet");
        }
        Instant now = clock.now();
        Timer.Sample sample = Timer.start(meters);
        running = true;
        try {
            // Restore the actual requested clock even if intelligence is temporarily unavailable.
            tables.saveSystemFlag("sim_now", now.toString());
            LatestRanking result = legacy ? legacyRun(trigger, now) : pythonRun(trigger, now);
            latest = result;
            lastError = null;
            publishMetrics(result);
            try {
                rankings.save(result.run(), result.computedAt(), trigger, result.fallbackUsed());
                lastPersistError = null;
            } catch (RuntimeException error) {
                lastPersistError = error.getClass().getSimpleName();
                log.atError().addKeyValue("event", "ranking_persist_failed")
                        .addKeyValue("run_id", result.run().runId()).addKeyValue("error_class", lastPersistError)
                        .log("ranking_persist_failed");
            }
            return result;
        } catch (RuntimeException error) {
            lastError = error instanceof PythonIntelligenceClient.Unavailable ? error.getMessage() :
                    (legacy ? "legacy_" : "python_pipeline_") + error.getClass().getSimpleName();
            log.atWarn().addKeyValue("event", "intel_run_aborted").addKeyValue("trigger", trigger)
                    .addKeyValue("sim_now", now).addKeyValue("reason", lastError).log("intel_run_aborted");
            return latest;
        } finally {
            running = false;
            sample.stop(meters.timer("intel_run_seconds"));
        }
    }

    private LatestRanking pythonRun(String trigger, Instant now) {
        long started = System.nanoTime();
        String runId = UUID.randomUUID().toString();
        UUID timeline = checkpoints.timeline();
        long revision = checkpoints.reserveRevision();
        PythonSnapshotMapper.Inputs inputs = snapshots.capture(store);
        log.atInfo().addKeyValue("event", "intel_run_started").addKeyValue("run_id", runId)
                .addKeyValue("timeline_id", timeline).addKeyValue("now", now).addKeyValue("trigger", trigger)
                .addKeyValue("dma_count", inputs.data().dmas().size()).log("intel_run_started");
        JsonNode previous = checkpoints.atOrBefore(timeline, now);
        Instant boundary = inputs.scenarioCBoundary();
        if (boundary != null && !boundary.isAfter(now)
                && (now.equals(boundary) || previous == null || checkpointTime(previous).isBefore(boundary))) {
            // A pre-overlay assessment is strictly earlier than C, including when B ran at C's clock.
            previous = anchor(timeline, boundary.minusSeconds(1), revision, inputs, null);
        }
        Instant closedAt = inputs.scenarioEClosure(now);
        if (closedAt != null) {
            JsonNode closure = checkpoints.atOrBefore(timeline, closedAt);
            if (closure == null || !checkpointTime(closure).equals(closedAt)) {
                previous = anchor(timeline, closedAt, revision, inputs, closure);
            } else if (previous == null || checkpointTime(previous).isBefore(closedAt)) {
                previous = closure;
            }
        }

        Map<String, Boolean> roleStates = toggles.snapshot();
        List<String> failures = new ArrayList<>();
        roleStates.forEach((role, enabled) -> {
            if (!enabled) {
                failures.add("reports".equals(role) ? "citizen" : role);
            }
        });
        boolean forceFusion = fusion.armed();
        if (forceFusion) {
            failures.add("fusion");
        }
        JsonNode result = python.run(timeline, now, snapshots.snapshot(inputs, now), previous, failures);
        Instant computedAt = Instant.now();
        long durationMs = (System.nanoTime() - started) / 1_000_000;
        RunResult run = adapter.adapt(runId, result, now, computedAt, durationMs, roleStates,
                new HashSet<>(inputs.data().dmas().stream().map(dma -> dma.dmaId()).toList()));
        if (!checkpoints.save(timeline, now, revision, result.path("next_assessments"))) {
            throw new PythonIntelligenceClient.Unavailable("python_superseded_checkpoint");
        }
        if (forceFusion) {
            fusion.beginRun();
            fusion.endRun();
        }
        logPythonResult(run, result);
        return new LatestRanking(run, trigger, computedAt, run.ranking().stream().anyMatch(DmaAssessment::fallbackUsed), result);
    }

    private JsonNode anchor(UUID timeline, Instant at, long revision, PythonSnapshotMapper.Inputs inputs,
                            JsonNode earlier) {
        JsonNode existing = checkpoints.atOrBefore(timeline, at);
        if (existing != null && checkpointTime(existing).equals(at)) {
            return existing;
        }
        JsonNode result = python.run(timeline, at, snapshots.snapshot(inputs, at), earlier, List.of());
        JsonNode checkpoint = result.path("next_assessments");
        if (!checkpoints.save(timeline, at, revision, checkpoint)) {
            throw new PythonIntelligenceClient.Unavailable("python_superseded_checkpoint");
        }
        return checkpoint;
    }

    private static Instant checkpointTime(JsonNode node) {
        return Instant.parse(node.path("replay_at").asString());
    }

    private LatestRanking legacyRun(String trigger, Instant now) {
        DataSnapshot snapshot = SnapshotLoader.build(store.raw(), now);
        RunResult run;
        fusion.beginRun();
        try {
            run = orchestrator.run(snapshot);
        } finally {
            fusion.endRun();
        }
        lastSnapshot = snapshot;
        return new LatestRanking(run, trigger, Instant.now(),
                run.ranking().stream().anyMatch(DmaAssessment::fallbackUsed), null);
    }

    private void logPythonResult(RunResult run, JsonNode result) {
        for (JsonNode failure : result.path("failed_roles")) {
            log.atWarn().addKeyValue("event", "role_failed").addKeyValue("run_id", run.runId())
                    .addKeyValue("dma", failure.path("dma_id").asString(null))
                    .addKeyValue("role", failure.path("role").asString())
                    .addKeyValue("error_class", failure.path("error_type").asString(null))
                    .addKeyValue("code", failure.path("code").asString()).log("role_failed");
        }
        for (DmaAssessment row : run.ranking()) {
            if (row.fallbackUsed()) {
                log.atWarn().addKeyValue("event", "fallback_used").addKeyValue("run_id", run.runId())
                        .addKeyValue("dma", row.dmaId()).log("fallback_used");
            }
            log.atInfo().addKeyValue("event", "fusion_decision").addKeyValue("run_id", run.runId())
                    .addKeyValue("dma", row.dmaId()).addKeyValue("risk_type", row.riskType())
                    .addKeyValue("priority", row.priorityScore()).addKeyValue("confidence_level", row.confidenceLevel())
                    .addKeyValue("review_required", row.reviewRequired()).addKeyValue("policy_version", row.policyVersion())
                    .log("fusion_decision");
        }
        log.atInfo().addKeyValue("event", "intel_run_finished").addKeyValue("run_id", run.runId())
                .addKeyValue("now", run.asOf()).addKeyValue("duration_ms", run.durationMs())
                .addKeyValue("engine_status", result.path("engine_status").asString())
                .addKeyValue("dma_count", run.ranking().size()).log("intel_run_finished");
    }

    private void publishMetrics(LatestRanking result) {
        result.run().ranking().forEach(a -> {
            meters.counter("fusion_decisions_total", "risk_type", a.riskType()).increment();
            a.roles().forEach((role, value) -> meters.counter("role_status_total", "role", role,
                    "status", String.valueOf(value.get("status"))).increment());
        });
    }

    public Optional<LatestRanking> latest() {
        return Optional.ofNullable(latest);
    }

    public LatestRanking requireLatest() {
        return latest().orElseThrow(() -> new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "NO_RANKING",
                "no intelligence assessment is available"));
    }

    public String currentRunId() {
        return !historical() ? latest().map(l -> l.run().runId()).orElse(null) : null;
    }

    public boolean historical() {
        return running || lastError != null || latest().filter(l -> !l.run().asOf().equals(clock.now())).isPresent();
    }

    public Optional<DmaAssessment> latestFor(String dmaId) {
        return historical() ? Optional.empty() : latest().flatMap(l -> l.run().forDma(dmaId));
    }

    public Optional<ReportsAnalyzer.Analysis> reportAnalysis() {
        DataSnapshot snapshot = lastSnapshot;
        return legacy && snapshot != null && !historical() ? orchestrator.reportsRole().map(r -> r.analysis(snapshot)) : Optional.empty();
    }

    public void armFusionFailure() {
        synchronized (runLock) {
            fusion.armFailNext();
        }
    }

    public Map<String, Object> assessmentMetadata(LatestRanking result) {
        Map<String, Object> fields = new LinkedHashMap<>();
        fields.put("intelligence_provider", legacy ? "legacy" : "python");
        fields.put("assessment_status", result == null ? "unavailable" : historical() ? "historical" : "current");
        fields.put("requested_replay_at", clock.now());
        fields.put("intelligence_error", lastError);
        if (result != null && result.pythonResult() != null) {
            JsonNode body = result.pythonResult();
            for (String field : List.of("timeline_id", "engine_status", "policy_versions", "source_health",
                    "dataset_counts", "generated_history_provenance", "unresolved_complaints", "failed_roles",
                    "warnings", "stage_timings_ms", "processing_time_ms", "limitations")) {
                fields.put(field, body.get(field));
            }
            if (!historical() && "unavailable".equals(body.path("source_health").path("ranking").asString())) {
                fields.put("assessment_status", "unavailable");
            }
        }
        return fields;
    }

    public Map<String, Object> health() {
        LatestRanking result = latest;
        Map<String, Object> fields = assessmentMetadata(result);
        fields.put("last_run_ok", lastRunOk());
        fields.put("last_error", lastError);
        fields.put("last_persist_error", lastPersistError);
        fields.put("fusion_fail_next_armed", fusion.armed());
        if (result != null) {
            fields.put("run_id", result.run().runId());
            fields.put("sim_now", result.run().asOf());
            fields.put("computed_at", result.computedAt());
            fields.put("duration_ms", result.run().durationMs());
            fields.put("trigger", result.trigger());
            fields.put("fallback_used", result.fallbackUsed());
        }
        return fields;
    }

    public boolean lastRunOk() {
        LatestRanking result = latest;
        return result != null && !historical() && (result.pythonResult() == null
                || !"unavailable".equals(result.pythonResult().path("source_health").path("ranking").asString()));
    }
}
