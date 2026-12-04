package com.shazan.NeuraHack2026.intelligence.fusion;

import com.shazan.NeuraHack2026.intelligence.IntelligenceProperties;
import com.shazan.NeuraHack2026.intelligence.api.DmaAssessment;
import com.shazan.NeuraHack2026.intelligence.data.Records.Dma;
import com.shazan.NeuraHack2026.intelligence.explain.ExplanationTemplates;
import com.shazan.NeuraHack2026.intelligence.explain.Fmt;
import com.shazan.NeuraHack2026.intelligence.role.*;
import com.shazan.NeuraHack2026.intelligence.role.hydraulic.HydraulicRole;
import com.shazan.NeuraHack2026.intelligence.role.temporal.TemporalRole;
import com.shazan.NeuraHack2026.intelligence.score.ScoreResult;

import java.time.Instant;
import java.util.*;

import static com.shazan.NeuraHack2026.intelligence.fusion.PriorityCalculator.*;

/**
 * Turns the role results and the impact/urgency scores into one {@link DmaAssessment}: risk type,
 * action, priority, confidence, review flag, caveats and explanation. Versioned as fusion-v1.
 */
public class FusionEngine {

    private final IntelligenceProperties props;
    private final DecisionTable table;
    private final ConfidenceCalculator confidence;
    private final PriorityCalculator priority;

    public FusionEngine(IntelligenceProperties props) {
        this.props = props;
        this.table = new DecisionTable(props.getFusion());
        this.confidence = new ConfidenceCalculator(props.getFusion());
        this.priority = new PriorityCalculator(props.getRanking());
    }

    public DmaAssessment fuse(String dmaId, EvalContext ctx, Map<String, RoleResult> roles,
                              ScoreResult impact, ScoreResult urgency) {
        RoleResult t = roles.get(Role.TEMPORAL);
        RoleResult h = roles.get(Role.HYDRAULIC);
        RoleResult r = roles.get(Role.REPORTS);

        DecisionTable.Decision d = table.decide(t, h, r);
        HydraulicRole.FeedInfo feed = HydraulicRole.feedInfo(dmaId, ctx);
        Optional<TemporalRole.CurrentMetric> metric = TemporalRole.currentMetric(dmaId, ctx);
        Set<String> metricFlags = metric.map(TemporalRole.CurrentMetric::flags).orElse(Set.of());

        Map<String, Double> scores = new LinkedHashMap<>();
        scores.put(WATER_ANOMALY, !t.available() ? null : RiskType.DATA_ARTIFACT.equals(d.riskType()) ? 0.0 : t.score());
        scores.put(HYDRAULIC, h.available() ? h.score() : null);
        scores.put(COMPLAINT, r.available() ? r.score() : null);
        scores.put(IMPACT, impact.score());
        scores.put(URGENCY, urgency.score());
        double prio = priority.priority(scores);

        ConfidenceCalculator.Confidence conf = confidence.compute(d.riskType(), t, h, r, feed, metricFlags);

        boolean anyUnavailable = !t.available() || !h.available() || !r.available();
        boolean feedNotLive = HydraulicRole.FEED_STALE.equals(feed.status()) || HydraulicRole.FEED_OFFLINE.equals(feed.status());
        boolean review = conf.value() < props.getFusion().getReviewBelow()
                || RiskType.ALWAYS_REVIEW.contains(d.riskType()) || anyUnavailable || feedNotLive;

        List<Evidence> evidence = new ArrayList<>();
        evidence.addAll(t.evidence());
        evidence.addAll(h.evidence());
        evidence.addAll(r.evidence());
        evidence.addAll(urgency.evidence());
        evidence.addAll(impact.evidence());

        List<String> caveats = new ArrayList<>();
        for (RoleResult rr : List.of(t, h, r)) {
            if (!rr.available()) {
                caveats.add("gap: " + rr.role() + " unavailable" + (rr.detail("reason") == null ? "" : " (" + rr.detail("reason") + ")")
                        + "; its weight was redistributed");
            }
        }
        if (feedNotLive) {
            caveats.add("Pressure feed " + feed.status() + (feed.lastLiveAt() == null ? "" : " since " + Fmt.hhmm(feed.lastLiveAt()))
                    + "; rank based on data up to then");
        }
        List<String> badFlags = metricFlags.stream().filter(f -> f.equals("stale") || f.equals("estimated")).toList();
        if (!badFlags.isEmpty()) {
            caveats.add("Metric values flagged " + String.join(", ", badFlags) + "; last known values kept from "
                    + Fmt.dayTime(metric.get().row().ts()));
        }
        if (Boolean.TRUE.equals(r.detail("viral_burst"))) {
            caveats.add("Social media burst: near-identical posts counted as one complaint");
        }
        if (t.available()) {
            caveats.add("Baseline is synthetic (generated history around the first observed day)");
        }
        if (d.row() == 0) {
            caveats.add("No decision rule matched (" + d.temporalPattern() + ", hydraulic " + d.hydraulicLevel()
                    + ", complaints " + d.complaintLevel() + "); manual review");
        }

        Map<String, Map<String, Object>> roleView = new LinkedHashMap<>();
        roleView.put(Role.TEMPORAL, roleSummary(t, "pattern", t.pattern(), "observed_at", t.detail("observed_at")));
        roleView.put(Role.HYDRAULIC, roleSummary(h, "sensor_reliability", h.detail("sensor_reliability"),
                "feed_status", h.detail("feed_status")));
        roleView.put(Role.REPORTS, roleSummary(r, "distinct_themes", r.detail("distinct_themes"),
                "total_reports", r.detail("total_reports")));

        Map<String, Object> freshness = new LinkedHashMap<>();
        freshness.put("metrics_observed_at", metric.map(m -> (Object) m.row().ts()).orElse(null));
        freshness.put("metric_flags", List.copyOf(metricFlags));
        freshness.put("pressure_feed", feed.status());
        freshness.put("pressure_last_live_at", feed.lastLiveAt());

        Instant rankBasis = feedNotLive ? feed.lastLiveAt() : null;

        @SuppressWarnings("unchecked")
        List<Map<String, String>> alternatives = t.available() && t.detail("alternatives_considered") instanceof List<?> l
                ? (List<Map<String, String>>) l : List.of();

        Map<String, String> explanation = ExplanationTemplates.render(d.riskType(), d.action(), conf.level(), review, evidence);

        return new DmaAssessment(dmaId, ctx.data().dma(dmaId).map(Dma::name).orElse(dmaId), 0, prio,
                conf.value(), conf.level(), conf.reasons(), d.riskType(), review, d.action(),
                RiskType.crewTypeFor(d.riskType()), null, scores, roleView, evidence, alternatives, caveats,
                humanDecides(d.riskType()), freshness, rankBasis, explanation, false, ctx.policyVersion(), ctx.now());
    }

    static Map<String, Object> roleSummary(RoleResult rr, Object... kv) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("status", rr.status().name());
        m.put("score", rr.score());
        for (int i = 0; i + 1 < kv.length; i += 2) {
            if (kv[i + 1] != null) {
                m.put((String) kv[i], kv[i + 1]);
            }
        }
        m.put("version", rr.version());
        return m;
    }

    static List<String> humanDecides(String riskType) {
        return switch (riskType) {
            case RiskType.SUSPECTED_LEAK, RiskType.SUSPECTED_LEAK_WITH_DEMAND ->
                    List.of("Whether to excavate after the acoustic result", "Which crew to send and when");
            case RiskType.REPORT_DRIVEN_SUSPICION ->
                    List.of("Whether field verification shows a real supply problem", "Whether to escalate after verification");
            case RiskType.DATA_ARTIFACT -> List.of("Whether the billing batch needs correction");
            case RiskType.PRESSURE_ISSUE -> List.of("Whether valves or pumps need adjustment after the pressure survey");
            case RiskType.UNUSUAL_PATTERN -> List.of("Whether the pattern needs a field visit");
            case RiskType.DEMAND_SURGE -> List.of("Whether supply scheduling needs adjustment");
            case RiskType.NORMAL -> List.of();
            default -> List.of("How to classify this DMA and what to do next");
        };
    }
}
