package com.shazan.NeuraHack2026.intelligence.orchestrator;

import com.shazan.NeuraHack2026.intelligence.IntelligenceProperties;
import com.shazan.NeuraHack2026.intelligence.api.DmaAssessment;
import com.shazan.NeuraHack2026.intelligence.data.DataSnapshot;
import com.shazan.NeuraHack2026.intelligence.data.Records.Dma;
import com.shazan.NeuraHack2026.intelligence.fusion.FusionEngine;
import com.shazan.NeuraHack2026.intelligence.ranking.CrewMatcher;
import com.shazan.NeuraHack2026.intelligence.ranking.FallbackRanker;
import com.shazan.NeuraHack2026.intelligence.ranking.RankingEngine;
import com.shazan.NeuraHack2026.intelligence.role.*;
import com.shazan.NeuraHack2026.intelligence.role.hydraulic.HydraulicRole;
import com.shazan.NeuraHack2026.intelligence.role.reports.ReportsRole;
import com.shazan.NeuraHack2026.intelligence.role.temporal.TemporalRole;
import com.shazan.NeuraHack2026.intelligence.score.ImpactScorer;
import com.shazan.NeuraHack2026.intelligence.score.ScoreResult;
import com.shazan.NeuraHack2026.intelligence.score.UrgencyScorer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.*;

/**
 * One run: every DMA through every enabled role (failures isolated), impact and urgency, fusion
 * (fallback on failure), then ranking. Emits structured log events without report text or personal data.
 */
public class IntelligenceOrchestrator {

    private static final Logger log = LoggerFactory.getLogger("intel");

    private final IntelligenceProperties props;
    private final List<IntelligenceRole> roles;
    private final ImpactScorer impact;
    private final UrgencyScorer urgency;
    private final FusionEngine fusion;
    private final FallbackRanker fallback;
    private final RankingEngine ranking;
    private final RoleToggles toggles;

    public IntelligenceOrchestrator(IntelligenceProperties props, List<IntelligenceRole> roles, ImpactScorer impact,
                                    UrgencyScorer urgency, FusionEngine fusion, FallbackRanker fallback,
                                    RankingEngine ranking, RoleToggles toggles) {
        this.props = props;
        this.roles = List.copyOf(roles);
        this.impact = impact;
        this.urgency = urgency;
        this.fusion = fusion;
        this.fallback = fallback;
        this.ranking = ranking;
        this.toggles = toggles;
    }

    /** Standard wiring with the default modules. */
    public static IntelligenceOrchestrator create(IntelligenceProperties props, RoleToggles toggles) {
        return create(props, toggles, new FusionEngine(props));
    }

    public static IntelligenceOrchestrator create(IntelligenceProperties props, RoleToggles toggles, FusionEngine fusion) {
        return new IntelligenceOrchestrator(props,
                List.of(new TemporalRole(props.getTemporal()), new HydraulicRole(props.getHydraulic()),
                        new ReportsRole(props.getReports())),
                new ImpactScorer(props.getImpact()), new UrgencyScorer(props.getUrgency()), fusion,
                new FallbackRanker(), new RankingEngine(new CrewMatcher()), toggles);
    }

    public RunResult run(DataSnapshot data) {
        long started = System.nanoTime(); // duration only; "now" always comes from the snapshot
        String runId = UUID.randomUUID().toString();
        EvalContext ctx = new EvalContext(data.now(), data, props.getPolicyVersion());
        log.atInfo().addKeyValue("event", "intel_run_started").addKeyValue("run_id", runId)
                .addKeyValue("now", data.now()).addKeyValue("dma_count", data.dmas().size()).log("intel_run_started");

        List<DmaAssessment> assessments = new ArrayList<>();
        for (Dma dma : data.dmas()) {
            String dmaId = dma.dmaId();
            Map<String, RoleResult> results = new LinkedHashMap<>();
            for (IntelligenceRole role : roles) {
                results.put(role.name(), evaluate(role, dmaId, ctx, runId));
            }
            ScoreResult imp = impact.score(dmaId, data);
            ScoreResult urg = urgency.score(dmaId, data);
            DmaAssessment a;
            try {
                a = fusion.fuse(dmaId, ctx, results, imp, urg);
            } catch (RuntimeException e) {
                a = fallback.assess(dmaId, ctx, results, imp, e.getClass().getSimpleName());
                log.atWarn().addKeyValue("event", "fallback_used").addKeyValue("run_id", runId)
                        .addKeyValue("dma", dmaId).addKeyValue("error_class", e.getClass().getName()).log("fallback_used");
            }
            log.atInfo().addKeyValue("event", "fusion_decision").addKeyValue("run_id", runId).addKeyValue("dma", dmaId)
                    .addKeyValue("risk_type", a.riskType()).addKeyValue("priority", a.priorityScore())
                    .addKeyValue("confidence", a.confidence()).addKeyValue("review_required", a.reviewRequired())
                    .addKeyValue("policy_version", a.policyVersion()).log("fusion_decision");
            assessments.add(a);
        }

        List<DmaAssessment> ranked = ranking.rank(assessments, data);
        long ms = (System.nanoTime() - started) / 1_000_000;
        log.atInfo().addKeyValue("event", "intel_run_finished").addKeyValue("run_id", runId)
                .addKeyValue("now", data.now()).addKeyValue("duration_ms", ms)
                .addKeyValue("dma_count", ranked.size()).log("intel_run_finished");
        return new RunResult(runId, data.now(), props.getPolicyVersion(), ms, toggles.snapshot(), ranked);
    }

    private RoleResult evaluate(IntelligenceRole role, String dmaId, EvalContext ctx, String runId) {
        RoleResult r;
        if (!toggles.isEnabled(role.name())) {
            r = RoleResult.unavailable(role.name(), "disabled", "n/a");
        } else {
            try {
                r = role.evaluate(dmaId, ctx);
            } catch (RuntimeException e) {
                log.atError().addKeyValue("event", "role_failed").addKeyValue("run_id", runId).addKeyValue("dma", dmaId)
                        .addKeyValue("role", role.name()).addKeyValue("error_class", e.getClass().getName())
                        .log("role_failed");
                r = RoleResult.unavailable(role.name(), "failed: " + e.getClass().getSimpleName(), "n/a");
            }
        }
        log.atDebug().addKeyValue("event", "role_result").addKeyValue("run_id", runId).addKeyValue("dma", dmaId)
                .addKeyValue("role", role.name()).addKeyValue("status", r.status())
                .addKeyValue("score", r.score()).log("role_result");
        return r;
    }

    /** Exposed for the report-analysis API. */
    public Optional<ReportsRole> reportsRole() {
        return roles.stream().filter(r -> r instanceof ReportsRole).map(r -> (ReportsRole) r).findFirst();
    }

    public Optional<TemporalRole> temporalRole() {
        return roles.stream().filter(r -> r instanceof TemporalRole).map(r -> (TemporalRole) r).findFirst();
    }
}
