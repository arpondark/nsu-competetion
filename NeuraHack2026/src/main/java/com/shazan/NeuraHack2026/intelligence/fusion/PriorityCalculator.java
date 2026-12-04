package com.shazan.NeuraHack2026.intelligence.fusion;

import com.shazan.NeuraHack2026.intelligence.IntelligenceProperties;
import com.shazan.NeuraHack2026.intelligence.explain.Fmt;

import java.util.Map;

/**
 * Priority (0-100) = weighted sum of component scores. A null component (module UNAVAILABLE) is
 * dropped and the remaining weights are renormalised to 100%.
 */
public class PriorityCalculator {

    public static final String WATER_ANOMALY = "water_anomaly";
    public static final String HYDRAULIC = "hydraulic";
    public static final String COMPLAINT = "complaint";
    public static final String IMPACT = "impact";
    public static final String URGENCY = "urgency";

    private final IntelligenceProperties.Ranking cfg;

    public PriorityCalculator(IntelligenceProperties.Ranking cfg) {
        this.cfg = cfg;
    }

    public double priority(Map<String, Double> scores) {
        Map<String, Double> weights = Map.of(
                WATER_ANOMALY, cfg.getAnomalyWeight(),
                HYDRAULIC, cfg.getHydraulicWeight(),
                IMPACT, cfg.getImpactWeight(),
                COMPLAINT, cfg.getComplaintWeight(),
                URGENCY, cfg.getUrgencyWeight());
        double sum = 0, wsum = 0;
        for (var e : weights.entrySet()) {
            Double s = scores.get(e.getKey());
            if (s != null) {
                sum += e.getValue() * s;
                wsum += e.getValue();
            }
        }
        return wsum == 0 ? 0 : Fmt.round1(sum / wsum);
    }
}
