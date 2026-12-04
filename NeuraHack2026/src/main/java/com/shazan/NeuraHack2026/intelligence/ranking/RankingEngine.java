package com.shazan.NeuraHack2026.intelligence.ranking;

import com.shazan.NeuraHack2026.intelligence.api.DmaAssessment;
import com.shazan.NeuraHack2026.intelligence.data.DataSnapshot;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/** Sorts by priority desc, confidence desc, dma_id; numbers ranks from 1; then suggests crews. */
public class RankingEngine {

    private final CrewMatcher crewMatcher;

    public RankingEngine(CrewMatcher crewMatcher) {
        this.crewMatcher = crewMatcher;
    }

    public List<DmaAssessment> rank(List<DmaAssessment> assessments, DataSnapshot data) {
        List<DmaAssessment> sorted = new ArrayList<>(assessments);
        sorted.sort(Comparator.comparingDouble(DmaAssessment::priorityScore).reversed()
                .thenComparing(Comparator.comparingDouble(DmaAssessment::confidence).reversed())
                .thenComparing(DmaAssessment::dmaId));
        List<DmaAssessment> ranked = new ArrayList<>();
        for (int i = 0; i < sorted.size(); i++) {
            ranked.add(sorted.get(i).withRank(i + 1));
        }
        return crewMatcher.assign(ranked, data.crews(), data.now());
    }
}
