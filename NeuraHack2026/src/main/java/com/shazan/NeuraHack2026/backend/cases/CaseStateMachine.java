package com.shazan.NeuraHack2026.backend.cases;

import java.util.Map;
import java.util.Set;

/**
 * Case statuses and the legal transitions (BACKEND.md section 14).
 * OPEN -> ASSIGNED -> ACKNOWLEDGED -> IN_PROGRESS -> CLOSED; ESCALATED from any non-closed status.
 */
public final class CaseStateMachine {

    public static final String OPEN = "OPEN";
    public static final String ASSIGNED = "ASSIGNED";
    public static final String ACKNOWLEDGED = "ACKNOWLEDGED";
    public static final String IN_PROGRESS = "IN_PROGRESS";
    public static final String ESCALATED = "ESCALATED";
    public static final String CLOSED = "CLOSED";

    public static final Set<String> RESOLUTION_CODES = Set.of("leak_repaired", "no_leak_found", "data_artifact",
            "duplicate", "other");

    public record Transition(Set<String> from, String to, String workOrderStatus) {
    }

    public static final Map<String, Transition> ACTIONS = Map.of(
            "assign", new Transition(Set.of(OPEN, ESCALATED), ASSIGNED, "assigned"),
            "acknowledge", new Transition(Set.of(ASSIGNED), ACKNOWLEDGED, null),
            "start", new Transition(Set.of(ACKNOWLEDGED), IN_PROGRESS, "in_progress"),
            "escalate", new Transition(Set.of(OPEN, ASSIGNED, ACKNOWLEDGED, IN_PROGRESS), ESCALATED, "escalated"),
            "close", new Transition(Set.of(ASSIGNED, ACKNOWLEDGED, IN_PROGRESS, ESCALATED), CLOSED, "closed"));

    private CaseStateMachine() {
    }

    /** Case status for a seeded work order. */
    public static String fromWorkOrderStatus(String woStatus) {
        return switch (woStatus) {
            case "assigned" -> ASSIGNED;
            case "in_progress" -> IN_PROGRESS;
            case "escalated" -> ESCALATED;
            case "closed" -> CLOSED;
            default -> OPEN;
        };
    }

    public static String nextStep(String status) {
        return switch (status) {
            case OPEN -> "Coordinator reviews the evidence and assigns a crew";
            case ASSIGNED -> "Crew lead acknowledges the job";
            case ACKNOWLEDGED -> "Crew starts the field work";
            case IN_PROGRESS -> "Crew reports the result; coordinator closes";
            case ESCALATED -> "Supervisor decides: reassign or close";
            default -> "None";
        };
    }
}
