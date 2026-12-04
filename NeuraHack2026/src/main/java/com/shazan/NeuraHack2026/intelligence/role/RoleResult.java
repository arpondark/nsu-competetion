package com.shazan.NeuraHack2026.intelligence.role;

import java.util.List;
import java.util.Map;

/**
 * Output of one role for one DMA.
 *
 * @param score 0-100, null if UNAVAILABLE
 */
public record RoleResult(String role, RoleStatus status, Double score, String pattern, List<Evidence> evidence,
                         Map<String, Object> details, String version) {

    public RoleResult {
        evidence = evidence == null ? List.of() : List.copyOf(evidence);
        details = details == null ? Map.of() : java.util.Collections.unmodifiableMap(new java.util.LinkedHashMap<>(details));
    }

    public static RoleResult unavailable(String role, String reason, String version) {
        return new RoleResult(role, RoleStatus.UNAVAILABLE, null, null,
                List.of(Evidence.note("ROLE_UNAVAILABLE", role + " unavailable: " + reason)),
                Map.of("reason", reason), version);
    }

    public boolean available() {
        return status != RoleStatus.UNAVAILABLE;
    }

    public double scoreOrZero() {
        return score == null ? 0.0 : score;
    }

    public Object detail(String key) {
        return details.get(key);
    }
}
