package com.shazan.NeuraHack2026.intelligence.role.reports;

import com.shazan.NeuraHack2026.intelligence.IntelligenceProperties;
import com.shazan.NeuraHack2026.intelligence.data.DataSnapshot;
import com.shazan.NeuraHack2026.intelligence.data.Records.CitizenReport;

import java.time.Instant;
import java.util.*;

/** Runs normalisation, DMA resolution, language fix and dedup over all reports in a snapshot. */
public class ReportsAnalyzer {

    /** A root report plus its duplicates: one distinct complaint. */
    public record Theme(String rootId, String dmaId, List<AnalyzedReport> members, Instant lastTs, String label) {
        public long socialCount() {
            return members.stream().filter(m -> "social".equals(m.channel())).count();
        }
    }

    public record Analysis(List<AnalyzedReport> reports, List<Theme> themes) {
    }

    private final IntelligenceProperties.Reports cfg;
    private final DmaResolver resolver;
    private final Deduplicator deduplicator;

    public ReportsAnalyzer(IntelligenceProperties.Reports cfg) {
        this.cfg = cfg;
        this.resolver = new DmaResolver(cfg);
        this.deduplicator = new Deduplicator(cfg);
    }

    public Analysis analyze(DataSnapshot data) {
        TextNormalizer normalizer = new TextNormalizer(data.landmarks());
        List<CitizenReport> reports = data.reports();
        Map<String, TextNormalizer.Normalized> norm = new HashMap<>();
        Map<String, DmaResolver.Resolution> res = new HashMap<>();
        List<Deduplicator.Item> items = new ArrayList<>();
        for (CitizenReport r : reports) {
            TextNormalizer.Normalized n = normalizer.normalize(r.text());
            DmaResolver.Resolution rs = resolver.resolve(r, n, normalizer, data);
            norm.put(r.reportId(), n);
            res.put(r.reportId(), rs);
            items.add(new Deduplicator.Item(r.reportId(), r.ts(), rs.dmaId(), r.duplicateOf(), n.concepts()));
        }
        Map<String, Deduplicator.Link> links = deduplicator.dedup(items);

        List<AnalyzedReport> out = new ArrayList<>();
        for (CitizenReport r : reports) {
            TextNormalizer.Normalized n = norm.get(r.reportId());
            DmaResolver.Resolution rs = res.get(r.reportId());
            Deduplicator.Link l = links.get(r.reportId());
            out.add(new AnalyzedReport(r.reportId(), r.ts(), r.channel(), rs.dmaId(), rs.method(), rs.candidates(),
                    r.language(), TextNormalizer.detectLanguage(r.text()), n.landmarkIds(), n.concepts(),
                    l.rootId(), l.method(), l.linkedTo(), l.similarity()));
        }

        Map<String, List<AnalyzedReport>> byRoot = new LinkedHashMap<>();
        for (AnalyzedReport a : out) {
            byRoot.computeIfAbsent(a.rootId(), k -> new ArrayList<>()).add(a);
        }
        Map<String, AnalyzedReport> byId = new HashMap<>();
        out.forEach(a -> byId.put(a.reportId(), a));
        List<Theme> themes = new ArrayList<>();
        byRoot.forEach((root, members) -> {
            AnalyzedReport rootReport = byId.get(root);
            String dma = rootReport != null ? rootReport.dmaId() : members.get(0).dmaId();
            Instant last = members.stream().map(AnalyzedReport::ts).max(Comparator.naturalOrder()).orElseThrow();
            themes.add(new Theme(root, dma, List.copyOf(members), last, label(members)));
        });
        return new Analysis(List.copyOf(out), List.copyOf(themes));
    }

    static String label(List<AnalyzedReport> members) {
        Map<String, Integer> all = new HashMap<>();
        members.forEach(m -> m.concepts().forEach((k, v) -> all.merge(k, v, Integer::sum)));
        boolean water = all.containsKey("water"), none = all.containsKey("none");
        boolean pressure = all.containsKey("pressure"), low = all.containsKey("low");
        if (pressure && low) {
            return "low pressure";
        }
        if (water && low) {
            return "low water supply";
        }
        if (water || none) {
            return "no water";
        }
        if (pressure) {
            return "pressure problem";
        }
        return "other supply complaint";
    }

    public IntelligenceProperties.Reports config() {
        return cfg;
    }
}
