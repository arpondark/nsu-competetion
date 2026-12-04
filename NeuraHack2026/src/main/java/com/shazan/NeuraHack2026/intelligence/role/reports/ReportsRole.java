package com.shazan.NeuraHack2026.intelligence.role.reports;

import com.shazan.NeuraHack2026.intelligence.IntelligenceProperties;
import com.shazan.NeuraHack2026.intelligence.data.DataSnapshot;
import com.shazan.NeuraHack2026.intelligence.explain.Fmt;
import com.shazan.NeuraHack2026.intelligence.role.*;

import java.time.Duration;
import java.util.*;

/**
 * Module 3: counts distinct complaints (themes), weighted by channel and recency, so a copied
 * social post cannot outweigh the meters. (NOT VERIFIED weights.)
 */
public class ReportsRole implements IntelligenceRole {

    public static final String VERSION = "reports-v1";

    private final IntelligenceProperties.Reports cfg;
    private final ReportsAnalyzer analyzer;

    // The analysis covers all DMAs, so compute it once per snapshot.
    private DataSnapshot cachedFor;
    private ReportsAnalyzer.Analysis cached;

    public ReportsRole(IntelligenceProperties.Reports cfg) {
        this.cfg = cfg;
        this.analyzer = new ReportsAnalyzer(cfg);
    }

    @Override
    public String name() {
        return Role.REPORTS;
    }

    public synchronized ReportsAnalyzer.Analysis analysis(DataSnapshot data) {
        if (cachedFor != data) {
            cached = analyzer.analyze(data);
            cachedFor = data;
        }
        return cached;
    }

    @Override
    public RoleResult evaluate(String dmaId, EvalContext ctx) {
        ReportsAnalyzer.Analysis a = analysis(ctx.data());
        double recentSum = 0, olderSum = 0;
        int total = 0, themesCount = 0, duplicates = 0;
        boolean viral = false;
        Set<String> channels = new TreeSet<>();
        Set<String> landmarks = new TreeSet<>();
        List<String> ids = new ArrayList<>();
        List<Evidence> themeEvidence = new ArrayList<>();
        java.time.Instant first = null, last = null;

        for (ReportsAnalyzer.Theme t : a.themes()) {
            if (!dmaId.equals(t.dmaId())) {
                continue;
            }
            double ageH = Duration.between(t.lastTs(), ctx.now()).toMinutes() / 60.0;
            if (ageH > cfg.getOlderHours()) {
                continue;
            }
            double maxChannel = t.members().stream()
                    .mapToDouble(m -> "social".equals(m.channel()) ? cfg.getSocialChannelWeight() : cfg.getOtherChannelWeight())
                    .max().orElse(0);
            double w = Math.min(cfg.getThemeWeightCap(), maxChannel + cfg.getMemberBonus() * (t.members().size() - 1));
            if (ageH <= cfg.getRecentHours()) {
                recentSum += w;
            } else {
                olderSum += w;
            }
            themesCount++;
            total += t.members().size();
            duplicates += t.members().size() - 1;
            boolean themeViral = t.members().size() >= cfg.getViralMinMembers()
                    && t.socialCount() >= cfg.getViralSocialShare() * t.members().size();
            viral |= themeViral;
            for (AnalyzedReport m : t.members()) {
                channels.add(m.channel());
                landmarks.addAll(m.landmarkIds());
                ids.add(m.reportId());
                first = first == null || m.ts().isBefore(first) ? m.ts() : first;
                last = last == null || m.ts().isAfter(last) ? m.ts() : last;
            }
            themeEvidence.add(new Evidence("REPORT_THEME", "Complaint '" + t.label() + "': " + t.members().size()
                    + " reports (" + (t.members().size() - 1) + " linked as duplicates), latest " + Fmt.hhmm(t.lastTs())
                    + (themeViral ? ", viral burst" : ""), "theme_reports", (double) t.members().size(), null, null,
                    "reports", t.members().stream().map(AnalyzedReport::reportId).toList(), t.lastTs()));
        }

        long needsReview = a.reports().stream()
                .filter(r -> r.needsReview() && r.candidateDmas().contains(dmaId))
                .filter(r -> Duration.between(r.ts(), ctx.now()).toMinutes() / 60.0 <= cfg.getOlderHours())
                .count();

        double score = Math.min(100, cfg.getRecentThemeWeight() * recentSum + cfg.getOlderThemeWeight() * olderSum);
        List<Evidence> ev = new ArrayList<>();
        if (total > 0) {
            ev.add(new Evidence("REPORT_CLUSTER", total + " reports, " + themesCount + " distinct complaint"
                    + (themesCount == 1 ? "" : "s") + " (" + duplicates + " duplicates), " + String.join(" + ", channels),
                    "distinct_complaints", (double) themesCount, null, null, "themes", ids, last));
            ev.addAll(themeEvidence);
        } else {
            ev.add(Evidence.note("NO_REPORTS", "No citizen reports in the last 72 h"));
        }
        if (viral) {
            ev.add(Evidence.note("VIRAL_BURST", "Social burst detected: many near-identical posts counted as one complaint"));
        }
        if (needsReview > 0) {
            ev.add(new Evidence("REPORTS_NEED_REVIEW", needsReview + " report(s) could not be placed in a DMA (needs review)",
                    "needs_review", (double) needsReview, null, null, "reports", null, null));
        }

        Map<String, Object> d = new LinkedHashMap<>();
        d.put("total_reports", total);
        d.put("distinct_themes", themesCount);
        d.put("duplicates", duplicates);
        d.put("channels", List.copyOf(channels));
        d.put("time_span", first == null ? null : Map.of("from", first, "to", last));
        d.put("landmarks", List.copyOf(landmarks));
        d.put("needs_review", needsReview);
        d.put("viral_burst", viral);

        boolean degraded = needsReview > 0 && needsReview > (total + needsReview) / 2.0;
        return new RoleResult(name(), degraded ? RoleStatus.DEGRADED : RoleStatus.OK, Fmt.round1(score), null, ev, d, VERSION);
    }
}
