package com.shazan.NeuraHack2026.intelligence.api;

import tools.jackson.databind.PropertyNamingStrategies;
import tools.jackson.databind.annotation.JsonNaming;

/** Compact row of the ranked list, for list views. */
@JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
public record RankedItem(int rank, String dmaId, String dmaName, double priorityScore, Double confidence,
                         String confidenceLevel, String riskType, boolean reviewRequired, String recommendedAction,
                         String crewId) {

    public static RankedItem of(DmaAssessment a) {
        return new RankedItem(a.rank(), a.dmaId(), a.dmaName(), a.priorityScore(), a.confidence(), a.confidenceLevel(),
                a.riskType(), a.reviewRequired(), a.recommendedAction(),
                a.crewSuggestion() == null ? null : a.crewSuggestion().crewId());
    }
}
