package com.shazan.NeuraHack2026.intelligence.orchestrator;

import com.shazan.NeuraHack2026.intelligence.api.DmaAssessment;
import tools.jackson.databind.PropertyNamingStrategies;
import tools.jackson.databind.annotation.JsonNaming;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/** One ranking run: the ranked assessments plus run metadata. */
@JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
public record RunResult(String runId, Instant asOf, String policyVersion, long durationMs,
                        Map<String, Boolean> roleToggles, List<DmaAssessment> ranking) {

    public Optional<DmaAssessment> forDma(String dmaId) {
        return ranking.stream().filter(a -> a.dmaId().equals(dmaId)).findFirst();
    }
}
