package com.shazan.NeuraHack2026.intelligence.role.reports;

import com.shazan.NeuraHack2026.intelligence.IntelligenceProperties;
import com.shazan.NeuraHack2026.intelligence.explain.Fmt;

import java.time.Duration;
import java.util.*;

/**
 * Links each report to the root of its earliest similar report: a given duplicate_of is kept,
 * otherwise the most similar earlier report in the same DMA within the window (cosine on concept
 * tokens, threshold from config).
 */
public class Deduplicator {

    /** Input row for dedup. */
    public record Item(String reportId, java.time.Instant ts, String dmaId, String duplicateOf,
                       Map<String, Integer> concepts) {
    }

    public record Link(String rootId, String method, String linkedTo, Double similarity) {
    }

    private final IntelligenceProperties.Reports cfg;

    public Deduplicator(IntelligenceProperties.Reports cfg) {
        this.cfg = cfg;
    }

    public Map<String, Link> dedup(List<Item> items) {
        List<Item> sorted = new ArrayList<>(items);
        sorted.sort(Comparator.comparing(Item::ts).thenComparing(Item::reportId));
        Map<String, Link> links = new LinkedHashMap<>();
        List<Item> seen = new ArrayList<>();
        Duration window = Duration.ofMinutes(cfg.getDedupWindowMinutes());
        for (Item r : sorted) {
            Link link = null;
            if (r.duplicateOf() != null && links.containsKey(r.duplicateOf())) {
                link = new Link(links.get(r.duplicateOf()).rootId(), "given", r.duplicateOf(), null);
            } else if (r.dmaId() != null) {
                Item best = null;
                double bestSim = -1;
                for (Item e : seen) {
                    if (!r.dmaId().equals(e.dmaId()) || Duration.between(e.ts(), r.ts()).compareTo(window) > 0) {
                        continue;
                    }
                    double sim = TextNormalizer.cosine(r.concepts(), e.concepts());
                    if (sim > bestSim) {
                        bestSim = sim;
                        best = e;
                    }
                }
                if (best != null && bestSim >= cfg.getSimilarityThreshold()) {
                    link = new Link(links.get(best.reportId()).rootId(), "similarity", best.reportId(), Fmt.round2(bestSim));
                }
            }
            if (link == null) {
                link = new Link(r.reportId(), "root", null, null);
            }
            links.put(r.reportId(), link);
            seen.add(r);
        }
        return links;
    }
}
