package com.shazan.NeuraHack2026.intelligence.fusion;

import java.util.Set;

/** Risk types and the actions they map to (soft wording only). */
public final class RiskType {

    public static final String DATA_ARTIFACT = "data_artifact";
    public static final String SUSPECTED_LEAK_WITH_DEMAND = "suspected_leak_with_demand";
    public static final String SUSPECTED_LEAK = "suspected_leak";
    public static final String REPORT_DRIVEN_SUSPICION = "report_driven_suspicion";
    public static final String PRESSURE_ISSUE = "pressure_issue";
    public static final String UNUSUAL_PATTERN = "unusual_pattern";
    public static final String DEMAND_SURGE = "demand_surge";
    public static final String NORMAL = "normal";
    public static final String UNCLASSIFIED = "unclassified";

    public static final Set<String> LEAK_TYPES = Set.of(SUSPECTED_LEAK, SUSPECTED_LEAK_WITH_DEMAND);
    public static final Set<String> ALWAYS_REVIEW = Set.of(REPORT_DRIVEN_SUSPICION, DATA_ARTIFACT, UNCLASSIFIED);

    public static final String ACTION_METER_REVIEW = "Meter and billing data review (no crew)";
    public static final String ACTION_ACOUSTIC_DEMAND = "Acoustic survey - verify before excavation; note demand surge";
    public static final String ACTION_ACOUSTIC = "Acoustic survey - verify before excavation";
    public static final String ACTION_FIELD_VERIFICATION = "Field verification first; call back reporters; no excavation";
    public static final String ACTION_PRESSURE_SURVEY = "Pressure survey";
    public static final String ACTION_ANALYST_REVIEW = "Analyst review of meter data";
    public static final String ACTION_MONITOR = "Monitor; no crew needed";
    public static final String ACTION_NONE = "No action";
    public static final String ACTION_MANUAL_REVIEW = "Manual review";

    private RiskType() {
    }

    /** Crew type a recommended action needs, or null when no crew is needed. */
    public static String crewTypeFor(String riskType) {
        return switch (riskType) {
            case SUSPECTED_LEAK, SUSPECTED_LEAK_WITH_DEMAND, REPORT_DRIVEN_SUSPICION -> "acoustic_survey";
            case PRESSURE_ISSUE -> "pressure_survey";
            case DATA_ARTIFACT -> "meter_audit";
            default -> null;
        };
    }
}
