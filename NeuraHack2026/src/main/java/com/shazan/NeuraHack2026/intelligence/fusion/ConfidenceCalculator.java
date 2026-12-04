package com.shazan.NeuraHack2026.intelligence.fusion;

import com.shazan.NeuraHack2026.intelligence.IntelligenceProperties;
import com.shazan.NeuraHack2026.intelligence.explain.Fmt;
import com.shazan.NeuraHack2026.intelligence.role.RoleResult;
import com.shazan.NeuraHack2026.intelligence.role.hydraulic.HydraulicRole;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/** Confidence = agreement x freshness x completeness, capped. Independent of priority. */
public class ConfidenceCalculator {

    public record Confidence(double value, String level, List<String> reasons, double agreement, double freshness,
                             double completeness) {
    }

    private final IntelligenceProperties.Fusion cfg;

    public ConfidenceCalculator(IntelligenceProperties.Fusion cfg) {
        this.cfg = cfg;
    }

    public Confidence compute(String riskType, RoleResult temporal, RoleResult hydraulic, RoleResult reports,
                              HydraulicRole.FeedInfo feed, Set<String> metricFlags) {
        List<String> reasons = new ArrayList<>();

        // Agreement
        double a;
        if (RiskType.LEAK_TYPES.contains(riskType)) {
            a = 0.6;
            reasons.add("night flow pattern points to a suspected leak (agreement base 0.6)");
            if (hydraulic != null && hydraulic.available() && hydraulic.scoreOrZero() >= cfg.getHydraulicMedium()) {
                a += 0.2;
                reasons.add("hydraulic stress agrees (+0.2)");
            }
            if (reports != null && reports.available() && reports.scoreOrZero() >= cfg.getComplaintMedium()) {
                a += 0.2;
                reasons.add("citizen complaints agree (+0.2)");
            }
            a = Math.min(1.0, a);
        } else if (RiskType.REPORT_DRIVEN_SUSPICION.equals(riskType)) {
            a = 0.5;
            reasons.add("reports high but night flow normal (signals disagree)");
        } else if (RiskType.DATA_ARTIFACT.equals(riskType)) {
            a = 0.8;
            reasons.add("clear billing-artifact signature");
        } else if (RiskType.NORMAL.equals(riskType)) {
            a = 0.9;
            reasons.add("all signals within baseline");
        } else {
            a = 0.7;
        }

        // Freshness: the lowest factor that applies
        double f = 1.0;
        switch (feed.status()) {
            case HydraulicRole.FEED_STALE -> {
                f = Math.min(f, cfg.getFeedStale());
                reasons.add("pressure feed stale" + since(feed) + " (x" + Fmt.num(cfg.getFeedStale()) + ")");
            }
            case HydraulicRole.FEED_OFFLINE -> {
                f = Math.min(f, cfg.getFeedOffline());
                reasons.add("pressure feed offline" + since(feed) + " (x" + Fmt.num(cfg.getFeedOffline()) + ")");
            }
            case HydraulicRole.FEED_NONE -> {
                f = Math.min(f, cfg.getNoSensor());
                reasons.add("no pressure sensor in DMA (x" + Fmt.num(cfg.getNoSensor()) + ")");
            }
            default -> {
            }
        }
        List<String> bad = metricFlags.stream().filter(x -> x.equals("stale") || x.equals("estimated")).toList();
        if (!bad.isEmpty()) {
            f = Math.min(f, cfg.getFlaggedMetrics());
            reasons.add("metric data flagged " + String.join(", ", bad) + " (x" + Fmt.num(cfg.getFlaggedMetrics()) + ")");
        }

        // Completeness
        int available = 0;
        for (RoleResult r : new RoleResult[]{temporal, hydraulic, reports}) {
            if (r != null && r.available()) {
                available++;
            }
        }
        double c = 0.5 + 0.5 * (available / 3.0);
        if (available < 3) {
            reasons.add((3 - available) + " of 3 modules unavailable (x" + Fmt.round2(c) + ")");
        }

        double raw = a * f * c;
        double value = Fmt.round2(Math.min(cfg.getConfidenceCap(), raw));
        if (raw > cfg.getConfidenceCap()) {
            reasons.add("capped at " + Fmt.round2(cfg.getConfidenceCap()));
        }
        String level = value >= 0.75 ? "high" : value >= 0.5 ? "medium" : "low";
        return new Confidence(value, level, reasons, a, f, c);
    }

    private static String since(HydraulicRole.FeedInfo feed) {
        return feed.lastLiveAt() == null ? "" : " since " + feed.lastLiveAt();
    }
}
