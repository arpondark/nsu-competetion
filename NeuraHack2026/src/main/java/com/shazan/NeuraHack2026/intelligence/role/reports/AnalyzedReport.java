package com.shazan.NeuraHack2026.intelligence.role.reports;

import tools.jackson.databind.PropertyNamingStrategies;
import tools.jackson.databind.annotation.JsonNaming;

import java.time.Instant;
import java.util.Map;
import java.util.Set;

/**
 * One report after normalisation, DMA resolution, language fix and dedup. Contains no report text,
 * so it is safe to log and to expose for review.
 *
 * @param linkMethod root | given | similarity
 */
@JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
public record AnalyzedReport(String reportId, Instant ts, String channel, String dmaId, String resolutionMethod,
                             Set<String> candidateDmas, String languageOriginal, String languageDetected,
                             Set<String> landmarkIds, Map<String, Integer> concepts,
                             String rootId, String linkMethod, String linkedTo, Double similarity) {

    public boolean needsReview() {
        return dmaId == null;
    }

    public boolean duplicate() {
        return !reportId.equals(rootId);
    }
}
