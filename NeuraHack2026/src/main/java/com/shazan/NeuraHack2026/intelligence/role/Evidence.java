package com.shazan.NeuraHack2026.intelligence.role;

import com.fasterxml.jackson.annotation.JsonInclude;
import tools.jackson.databind.PropertyNamingStrategies;
import tools.jackson.databind.annotation.JsonNaming;

import java.time.Instant;
import java.util.List;

/**
 * One fact behind a score. {@code text} is human-readable; every number in it is also present in
 * the structured fields, and explanations are built only from evidence.
 */
@JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
@JsonInclude(JsonInclude.Include.NON_NULL)
public record Evidence(String code, String text, String metric, Double value, Double baseline, Double changePct,
                       String unit, List<String> sourceIds, Instant observedAt) {

    public static Evidence note(String code, String text) {
        return new Evidence(code, text, null, null, null, null, null, null, null);
    }

    public static Evidence note(String code, String text, List<String> sourceIds) {
        return new Evidence(code, text, null, null, null, null, null, sourceIds, null);
    }
}
