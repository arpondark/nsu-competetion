package com.shazan.NeuraHack2026.intelligence.role.reports;

import com.shazan.NeuraHack2026.intelligence.IntelligenceProperties;
import com.shazan.NeuraHack2026.intelligence.data.DataSnapshot;
import com.shazan.NeuraHack2026.intelligence.data.Records.CitizenReport;
import com.shazan.NeuraHack2026.intelligence.data.Records.Dma;

import java.util.*;

/**
 * Places a report in a DMA: valid hint, else exactly one DMA among matched landmarks, else nearest
 * centroid within the radius, else needs_review. Ambiguous text (bare "Mirpur") is never guessed.
 */
public class DmaResolver {

    public static final String HINT = "hint";
    public static final String LANDMARK = "landmark";
    public static final String GEO = "geo";
    public static final String NEEDS_REVIEW = "needs_review";

    public record Resolution(String dmaId, String method, Set<String> candidates, String reason) {
        public boolean needsReview() {
            return dmaId == null;
        }
    }

    private final IntelligenceProperties.Reports cfg;

    public DmaResolver(IntelligenceProperties.Reports cfg) {
        this.cfg = cfg;
    }

    public Resolution resolve(CitizenReport r, TextNormalizer.Normalized text, TextNormalizer normalizer, DataSnapshot data) {
        if (data.knowsDma(r.dmaIdHint())) {
            return new Resolution(r.dmaIdHint(), HINT, Set.of(r.dmaIdHint()), null);
        }
        Set<String> landmarkIds = new LinkedHashSet<>(text.landmarkIds());
        landmarkIds.addAll(normalizer.matchLandmarks(r.landmark()));
        Set<String> dmas = new TreeSet<>();
        landmarkIds.forEach(id -> dmas.add(normalizer.dmaOfLandmark(id)));
        if (dmas.size() == 1) {
            return new Resolution(dmas.iterator().next(), LANDMARK, dmas, null);
        }
        if (dmas.size() > 1) {
            return new Resolution(null, NEEDS_REVIEW, dmas, "landmarks point to more than one DMA");
        }
        Set<String> ambiguous = new TreeSet<>(normalizer.ambiguousCandidates(text));
        if (r.landmark() != null) {
            ambiguous.addAll(normalizer.ambiguousCandidates(normalizer.normalize(r.landmark())));
        }
        if (!ambiguous.isEmpty()) {
            return new Resolution(null, NEEDS_REVIEW, ambiguous, "place name matches more than one DMA");
        }
        if (r.lat() != null && r.lon() != null) {
            Dma best = null;
            double bestKm = Double.MAX_VALUE;
            for (Dma d : data.dmas()) {
                double km = haversineKm(r.lat(), r.lon(), d.centroidLat(), d.centroidLon());
                if (km < bestKm) {
                    bestKm = km;
                    best = d;
                }
            }
            if (best != null && bestKm <= cfg.getGeoRadiusKm()) {
                return new Resolution(best.dmaId(), GEO, Set.of(best.dmaId()), null);
            }
        }
        return new Resolution(null, NEEDS_REVIEW, Set.of(), "no DMA hint, landmark or nearby centroid");
    }

    static double haversineKm(double lat1, double lon1, double lat2, double lon2) {
        double r = 6371.0;
        double dLat = Math.toRadians(lat2 - lat1);
        double dLon = Math.toRadians(lon2 - lon1);
        double a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
                + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
        return 2 * r * Math.asin(Math.sqrt(a));
    }
}
