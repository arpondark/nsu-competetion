package com.shazan.NeuraHack2026.intelligence.ranking;

import com.shazan.NeuraHack2026.intelligence.api.DmaAssessment;
import com.shazan.NeuraHack2026.intelligence.data.Records.Dma;
import com.shazan.NeuraHack2026.intelligence.explain.ExplanationTemplates;
import com.shazan.NeuraHack2026.intelligence.explain.Fmt;
import com.shazan.NeuraHack2026.intelligence.fusion.RiskType;
import com.shazan.NeuraHack2026.intelligence.role.*;
import com.shazan.NeuraHack2026.intelligence.score.ScoreResult;

import java.util.*;

/**
 * Used when fusion throws for a DMA: a simple weighted score over what is available,
 * risk_type unclassified, always review_required.
 */
public class FallbackRanker {

    public DmaAssessment assess(String dmaId, EvalContext ctx, Map<String, RoleResult> roles, ScoreResult impact,
                                String failure) {
        RoleResult t = roles.get(Role.TEMPORAL);
        RoleResult r = roles.get(Role.REPORTS);
        double sum = 0, w = 0;
        if (t != null && t.available()) {
            sum += 0.5 * t.scoreOrZero();
            w += 0.5;
        }
        if (r != null && r.available()) {
            sum += 0.3 * r.scoreOrZero();
            w += 0.3;
        }
        if (impact != null) {
            sum += 0.2 * impact.score();
            w += 0.2;
        }
        double priority = w == 0 ? 0 : Fmt.round1(sum / w);

        Map<String, Double> scores = new LinkedHashMap<>();
        scores.put("water_anomaly", t != null && t.available() ? t.score() : null);
        scores.put("hydraulic", null);
        scores.put("complaint", r != null && r.available() ? r.score() : null);
        scores.put("impact", impact == null ? null : impact.score());
        scores.put("urgency", null);

        List<Evidence> evidence = new ArrayList<>();
        roles.values().forEach(rr -> evidence.addAll(rr.evidence()));
        if (impact != null) {
            evidence.addAll(impact.evidence());
        }
        Map<String, Map<String, Object>> roleView = new LinkedHashMap<>();
        roles.forEach((k, v) -> roleView.put(k, new LinkedHashMap<>(Map.of("status", v.status().name()))));

        return new DmaAssessment(dmaId, ctx.data().dma(dmaId).map(Dma::name).orElse(dmaId), 0, priority, 0.3, "low",
                List.of("fallback ranker used: fusion failed (" + failure + ")"), RiskType.UNCLASSIFIED, true,
                RiskType.ACTION_MANUAL_REVIEW, null, null, scores, roleView, evidence, List.of(),
                List.of("Fusion failed for this DMA; fallback score 0.5 x anomaly + 0.3 x complaint + 0.2 x impact"),
                List.of("How to classify this DMA and what to do next"), Map.of(), null,
                ExplanationTemplates.render(RiskType.UNCLASSIFIED, RiskType.ACTION_MANUAL_REVIEW, "low", true, evidence),
                true, ctx.policyVersion(), ctx.now());
    }
}
