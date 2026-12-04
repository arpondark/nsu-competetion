package com.shazan.NeuraHack2026.intelligence.fusion;

import com.shazan.NeuraHack2026.intelligence.IntelligenceProperties;
import com.shazan.NeuraHack2026.intelligence.role.RoleResult;
import com.shazan.NeuraHack2026.intelligence.role.temporal.TemporalRole;

import static com.shazan.NeuraHack2026.intelligence.fusion.RiskType.*;

/** Section 7 decision table: first matching row wins. */
public class DecisionTable {

    public record Decision(String riskType, String action, int row, String hydraulicLevel, String complaintLevel,
                           String temporalPattern) {
    }

    private final IntelligenceProperties.Fusion cfg;

    public DecisionTable(IntelligenceProperties.Fusion cfg) {
        this.cfg = cfg;
    }

    public String hydraulicLevel(RoleResult h) {
        if (h == null || !h.available()) {
            return "unavailable";
        }
        return h.scoreOrZero() >= cfg.getHydraulicHigh() ? "high" : h.scoreOrZero() >= cfg.getHydraulicMedium() ? "medium" : "low";
    }

    public String complaintLevel(RoleResult r) {
        if (r == null || !r.available()) {
            return "unavailable";
        }
        return r.scoreOrZero() >= cfg.getComplaintHigh() ? "high" : r.scoreOrZero() >= cfg.getComplaintMedium() ? "medium" : "low";
    }

    public Decision decide(RoleResult temporal, RoleResult hydraulic, RoleResult reports) {
        String hyd = hydraulicLevel(hydraulic);
        String cmp = complaintLevel(reports);
        boolean tAvail = temporal != null && temporal.available();
        String base = tAvail ? String.valueOf(temporal.detail("base_pattern")) : "unavailable";
        boolean surge = tAvail && Boolean.TRUE.equals(temporal.detail("demand_surge"));
        boolean normal = TemporalRole.NORMAL.equals(base) && !surge;
        boolean surgeOnly = TemporalRole.NORMAL.equals(base) && surge;
        boolean unusual = TemporalRole.UNUSUAL_PATTERN.equals(base);
        boolean leak = TemporalRole.SUSPECTED_LEAK.equals(base) || TemporalRole.SUSPECTED_LEAK_NF_ONLY.equals(base);
        // Temporal unavailable: decide from the remaining rows, treating meters as "no signal"; never a leak.
        boolean noMeterSignal = normal || !tAvail;
        String pattern = tAvail ? temporal.pattern() : "unavailable";

        if (TemporalRole.BILLING_ARTIFACT.equals(base)) {
            return new Decision(DATA_ARTIFACT, ACTION_METER_REVIEW, 1, hyd, cmp, pattern);
        }
        if (leak && surge) {
            return new Decision(SUSPECTED_LEAK_WITH_DEMAND, ACTION_ACOUSTIC_DEMAND, 2, hyd, cmp, pattern);
        }
        if (leak) {
            return new Decision(SUSPECTED_LEAK, ACTION_ACOUSTIC, 3, hyd, cmp, pattern);
        }
        if ((noMeterSignal || surgeOnly) && (hyd.equals("low") || hyd.equals("unavailable")) && cmp.equals("high")) {
            return new Decision(REPORT_DRIVEN_SUSPICION, ACTION_FIELD_VERIFICATION, 4, hyd, cmp, pattern);
        }
        if ((noMeterSignal || unusual) && hyd.equals("high")) {
            return new Decision(PRESSURE_ISSUE, ACTION_PRESSURE_SURVEY, 5, hyd, cmp, pattern);
        }
        if (unusual) {
            return new Decision(UNUSUAL_PATTERN, ACTION_ANALYST_REVIEW, 6, hyd, cmp, pattern);
        }
        if (surgeOnly && cmp.equals("low")) {
            return new Decision(DEMAND_SURGE, ACTION_MONITOR, 7, hyd, cmp, pattern);
        }
        if (normal && hyd.equals("low") && (cmp.equals("low") || cmp.equals("medium"))) {
            return new Decision(NORMAL, ACTION_NONE, 8, hyd, cmp, pattern);
        }
        return new Decision(UNCLASSIFIED, ACTION_MANUAL_REVIEW, 0, hyd, cmp, pattern);
    }
}
