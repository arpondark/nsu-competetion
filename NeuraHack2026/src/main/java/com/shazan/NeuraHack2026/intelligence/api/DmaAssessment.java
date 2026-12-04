package com.shazan.NeuraHack2026.intelligence.api;

import com.shazan.NeuraHack2026.intelligence.role.Evidence;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.PropertyNamingStrategies;
import tools.jackson.databind.annotation.JsonNaming;

import java.time.Instant;
import java.util.List;
import java.util.Map;

/**
 * Output contract (spec section 9): one assessment per DMA. Priority ("how urgent") and confidence
 * ("how sure") are computed separately and never multiplied together.
 */
@JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
public record DmaAssessment(
        String dmaId,
        String dmaName,
        int rank,
        double priorityScore,
        Double confidence,
        String confidenceLevel,
        List<String> confidenceReasons,
        String riskType,
        boolean reviewRequired,
        String recommendedAction,
        String crewTypeNeeded,
        CrewSuggestion crewSuggestion,
        Map<String, Double> scores,
        Map<String, Map<String, Object>> roles,
        List<Evidence> evidence,
        List<Map<String, String>> alternativesConsidered,
        List<String> caveats,
        List<String> humanDecides,
        Map<String, Object> dataFreshness,
        Instant rankBasisAsOf,
        Map<String, String> explanation,
        boolean fallbackUsed,
        String policyVersion,
        Instant computedAt,
        JsonNode pythonAssessment) {

    public DmaAssessment(String dmaId, String dmaName, int rank, double priorityScore, double confidence,
                         String confidenceLevel, List<String> confidenceReasons, String riskType,
                         boolean reviewRequired, String recommendedAction, String crewTypeNeeded,
                         CrewSuggestion crewSuggestion, Map<String, Double> scores,
                         Map<String, Map<String, Object>> roles, List<Evidence> evidence,
                         List<Map<String, String>> alternativesConsidered, List<String> caveats,
                         List<String> humanDecides, Map<String, Object> dataFreshness, Instant rankBasisAsOf,
                         Map<String, String> explanation, boolean fallbackUsed, String policyVersion, Instant computedAt) {
        this(dmaId, dmaName, rank, priorityScore, confidence, confidenceLevel, confidenceReasons, riskType,
                reviewRequired, recommendedAction, crewTypeNeeded, crewSuggestion, scores, roles, evidence,
                alternativesConsidered, caveats, humanDecides, dataFreshness, rankBasisAsOf,
                explanation, fallbackUsed, policyVersion, computedAt, null);
    }

    /** A suggestion only: never changes the rank, and a human always confirms. crewId null = none available. */
    @JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
    public record CrewSuggestion(String crewId, String crewType, String reason) {
    }

    public DmaAssessment withRank(int newRank) {
        return new DmaAssessment(dmaId, dmaName, newRank, priorityScore, confidence, confidenceLevel, confidenceReasons,
                riskType, reviewRequired, recommendedAction, crewTypeNeeded, crewSuggestion, scores, roles, evidence,
                alternativesConsidered, caveats, humanDecides, dataFreshness, rankBasisAsOf, explanation, fallbackUsed,
                policyVersion, computedAt, pythonAssessment);
    }

    public DmaAssessment withCrewSuggestion(CrewSuggestion crew) {
        return new DmaAssessment(dmaId, dmaName, rank, priorityScore, confidence, confidenceLevel, confidenceReasons,
                riskType, reviewRequired, recommendedAction, crewTypeNeeded, crew, scores, roles, evidence,
                alternativesConsidered, caveats, humanDecides, dataFreshness, rankBasisAsOf, explanation, fallbackUsed,
                policyVersion, computedAt, pythonAssessment);
    }

    public DmaAssessment withExplanation(Map<String, String> newExplanation) {
        return new DmaAssessment(dmaId, dmaName, rank, priorityScore, confidence, confidenceLevel, confidenceReasons,
                riskType, reviewRequired, recommendedAction, crewTypeNeeded, crewSuggestion, scores, roles, evidence,
                alternativesConsidered, caveats, humanDecides, dataFreshness, rankBasisAsOf, newExplanation, fallbackUsed,
                policyVersion, computedAt, pythonAssessment);
    }
}
