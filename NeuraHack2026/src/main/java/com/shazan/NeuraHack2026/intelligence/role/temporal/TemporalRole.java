package com.shazan.NeuraHack2026.intelligence.role.temporal;

import com.shazan.NeuraHack2026.intelligence.IntelligenceProperties;
import com.shazan.NeuraHack2026.intelligence.data.Records.FlagOverlay;
import com.shazan.NeuraHack2026.intelligence.data.Records.MetricRow;
import com.shazan.NeuraHack2026.intelligence.explain.Fmt;
import com.shazan.NeuraHack2026.intelligence.role.*;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.*;

/**
 * Module 1: compares the latest metric row at or before now with the DMA's own previous rows
 * using robust statistics, then names the pattern (section 4 of the spec).
 */
public class TemporalRole implements IntelligenceRole {

    public static final String VERSION = "temporal-v1";

    public static final String BILLING_ARTIFACT = "billing_artifact";
    public static final String SUSPECTED_LEAK = "suspected_leak";
    public static final String SUSPECTED_LEAK_NF_ONLY = "suspected_leak_nf_only";
    public static final String UNUSUAL_PATTERN = "unusual_pattern";
    public static final String DEMAND_SURGE = "demand_surge";
    public static final String NORMAL = "normal";

    private static final Set<String> BASELINE_EXCLUDED_FLAGS = Set.of("billing_batch", "stale", "estimated");

    private final IntelligenceProperties.Temporal cfg;

    public TemporalRole(IntelligenceProperties.Temporal cfg) {
        this.cfg = cfg;
    }

    @Override
    public String name() {
        return Role.TEMPORAL;
    }

    /** Analysis of one row against its baseline. */
    public record Analysis(MetricRow row, MetricRow previous, Set<String> flags, int baselineCount,
                           String basePattern, boolean demandSurge,
                           double nightFlow, double nfMedian, double nfZ, double nfChangePct,
                           Double apparentLoss, Double alMedian, Double alZ,
                           Double consumptionChangePct, Double inflowChangePct,
                           int runLength, double score) {

        public boolean leak() {
            return SUSPECTED_LEAK.equals(basePattern) || SUSPECTED_LEAK_NF_ONLY.equals(basePattern);
        }

        public String pattern() {
            if (demandSurge && !BILLING_ARTIFACT.equals(basePattern)) {
                return NORMAL.equals(basePattern) ? DEMAND_SURGE : basePattern + "+" + DEMAND_SURGE;
            }
            return basePattern;
        }
    }

    @Override
    public RoleResult evaluate(String dmaId, EvalContext ctx) {
        List<MetricRow> rows = collapseByDay(ctx.data().metrics(dmaId));
        if (rows.isEmpty()) {
            return RoleResult.unavailable(name(), "no metric rows at or before now", VERSION);
        }
        int last = rows.size() - 1;
        Set<String> currentFlags = effectiveFlags(rows.get(last), ctx.data().flagOverlays(dmaId));

        // Walk forward so rows classified as a leak never become part of a later baseline.
        Set<Integer> leakRows = new HashSet<>();
        Analysis current = null;
        for (int i = 0; i <= last; i++) {
            Set<String> flags = i == last ? currentFlags : new LinkedHashSet<>(rows.get(i).dataQualityFlags());
            Analysis a = analyse(rows, i, flags, leakRows);
            if (a != null && a.leak()) {
                leakRows.add(i);
            }
            if (i == last) {
                current = a;
            }
        }
        if (current == null) {
            int available = baselineIndices(rows, last, leakRows).size();
            return RoleResult.unavailable(name(), "only " + available + " baseline rows (need "
                    + cfg.getMinBaselineRows() + ")", VERSION);
        }

        boolean degraded = currentFlags.contains("stale") || currentFlags.contains("estimated");
        return new RoleResult(name(), degraded ? RoleStatus.DEGRADED : RoleStatus.OK, Fmt.round1(current.score()),
                current.pattern(), evidence(dmaId, current), details(current), VERSION);
    }

    /** Analyses every visible row (used by tests and the debug API). */
    public List<Analysis> analyseAll(String dmaId, EvalContext ctx) {
        List<MetricRow> rows = collapseByDay(ctx.data().metrics(dmaId));
        Set<Integer> leakRows = new HashSet<>();
        List<Analysis> out = new ArrayList<>();
        for (int i = 0; i < rows.size(); i++) {
            Set<String> flags = i == rows.size() - 1
                    ? effectiveFlags(rows.get(i), ctx.data().flagOverlays(dmaId))
                    : new LinkedHashSet<>(rows.get(i).dataQualityFlags());
            Analysis a = analyse(rows, i, flags, leakRows);
            if (a != null) {
                if (a.leak()) {
                    leakRows.add(i);
                }
                out.add(a);
            }
        }
        return out;
    }

    /** Latest metric row for a DMA and its effective flags (row flags plus flag-only overlays). */
    public record CurrentMetric(MetricRow row, Set<String> flags) {
    }

    public static Optional<CurrentMetric> currentMetric(String dmaId, EvalContext ctx) {
        List<MetricRow> rows = collapseByDay(ctx.data().metrics(dmaId));
        if (rows.isEmpty()) {
            return Optional.empty();
        }
        MetricRow last = rows.get(rows.size() - 1);
        return Optional.of(new CurrentMetric(last, effectiveFlags(last, ctx.data().flagOverlays(dmaId))));
    }

    /** One row per UTC day: an intraday overlay (e.g. Scenario B at 18:00) replaces that day's row. */
    public static List<MetricRow> collapseByDay(List<MetricRow> rows) {
        Map<LocalDate, MetricRow> byDay = new TreeMap<>();
        for (MetricRow r : rows) {
            LocalDate day = r.ts().atZone(ZoneOffset.UTC).toLocalDate();
            MetricRow existing = byDay.get(day);
            if (existing == null || !r.ts().isBefore(existing.ts())) {
                byDay.put(day, r);
            }
        }
        return new ArrayList<>(byDay.values());
    }

    private static Set<String> effectiveFlags(MetricRow row, List<FlagOverlay> overlays) {
        Set<String> flags = new LinkedHashSet<>(row.dataQualityFlags());
        for (FlagOverlay o : overlays) {
            if (!o.ts().isBefore(row.ts())) {
                flags.addAll(o.dataQualityFlags());
            }
        }
        if (flags.size() > 1) {
            flags.remove("ok");
        }
        return flags;
    }

    private List<Integer> baselineIndices(List<MetricRow> rows, int i, Set<Integer> leakRows) {
        List<Integer> idx = new ArrayList<>();
        for (int j = i - 1; j >= 0 && idx.size() < cfg.getBaselineRows(); j--) {
            MetricRow r = rows.get(j);
            if (leakRows.contains(j) || r.dataQualityFlags().stream().anyMatch(BASELINE_EXCLUDED_FLAGS::contains)) {
                continue;
            }
            idx.add(j);
        }
        return idx;
    }

    private Analysis analyse(List<MetricRow> rows, int i, Set<String> flags, Set<Integer> leakRows) {
        List<Integer> base = baselineIndices(rows, i, leakRows);
        if (base.size() < cfg.getMinBaselineRows()) {
            return null;
        }
        MetricRow row = rows.get(i);
        MetricRow prev = i > 0 ? rows.get(i - 1) : null;

        List<Double> nfVals = base.stream().map(j -> rows.get(j).nightFlowKlH()).filter(Objects::nonNull).toList();
        List<Double> alVals = base.stream().map(j -> rows.get(j).apparentLoss()).filter(Objects::nonNull).toList();
        if (nfVals.isEmpty() || row.nightFlowKlH() == null) {
            return null;
        }
        double nf = row.nightFlowKlH();
        double nfMed = RobustStats.median(nfVals);
        double nfS = RobustStats.scale(nfVals, nfMed, cfg.getMadScale(), cfg.getRelativeScaleFloor(), cfg.getAbsoluteScaleFloor());
        double nfZ = (nf - nfMed) / nfS;
        double nfChange = (nf / nfMed - 1) * 100;

        Double al = row.apparentLoss();
        Double alMed = null, alZ = null;
        if (al != null && !alVals.isEmpty()) {
            alMed = RobustStats.median(alVals);
            double alS = RobustStats.scale(alVals, alMed, cfg.getMadScale(), cfg.getRelativeScaleFloor(), cfg.getAbsoluteScaleFloor());
            alZ = (al - alMed) / alS;
        }

        Double dc = pctChange(row.meteredConsumptionKl(), prev == null ? null : prev.meteredConsumptionKl());
        Double di = pctChange(row.inflowKl(), prev == null ? null : prev.inflowKl());

        double z = cfg.getZThreshold();
        boolean billing = flags.contains("billing_batch")
                || (al != null && al < 0 && prev != null && prev.meteredConsumptionKl() != null
                && row.meteredConsumptionKl() > cfg.getBillingConsumptionRatio() * prev.meteredConsumptionKl());
        boolean nfLeak = nfZ >= z && nfChange >= cfg.getNightFlowChangePct();
        boolean alLeak = alZ != null && alZ >= z;
        boolean surge = dc != null && di != null && dc >= cfg.getSurgeConsumptionPct()
                && di >= cfg.getSurgeInflowRatio() * dc;

        String base0;
        if (billing) {
            base0 = BILLING_ARTIFACT;
        } else if (nfLeak && alLeak) {
            base0 = SUSPECTED_LEAK;
        } else if (nfLeak) {
            base0 = SUSPECTED_LEAK_NF_ONLY;
        } else if (nfZ >= z || alLeak) {
            base0 = UNUSUAL_PATTERN;
        } else {
            base0 = NORMAL;
        }

        double strength = Math.min(100, cfg.getStrengthPerZ() * Math.max(nfZ, 0));
        double volume = (al == null || alMed == null) ? 0 : Math.min(100, Math.max(al - alMed, 0) / cfg.getVolumeDivisor());
        double score = switch (base0) {
            case BILLING_ARTIFACT -> 0;
            case SUSPECTED_LEAK -> 0.5 * strength + 0.5 * volume;
            case SUSPECTED_LEAK_NF_ONLY -> cfg.getNightFlowOnlyFactor() * (0.5 * strength + 0.5 * volume);
            case UNUSUAL_PATTERN -> Math.max(Math.min(cfg.getUnusualCap(),
                    cfg.getUnusualBase() + cfg.getUnusualPerZ() * Math.max(nfZ, alZ == null ? nfZ : alZ)),
                    surge ? cfg.getSurgeScore() : 0);
            default -> surge ? cfg.getSurgeScore() : Math.min(cfg.getNormalCap(), cfg.getNormalPerZ() * Math.max(nfZ, 0));
        };

        int run = 0;
        for (int j = i; j >= 0; j--) {
            Double v = rows.get(j).nightFlowKlH();
            if (v == null || v <= nfMed) {
                break;
            }
            run++;
        }

        return new Analysis(row, prev, flags, base.size(), base0, surge && !billing, nf, nfMed, nfZ, nfChange,
                al, alMed, alZ, dc, di, run, score);
    }

    private static Double pctChange(Double now, Double before) {
        if (now == null || before == null || before == 0) {
            return null;
        }
        return (now / before - 1) * 100;
    }

    private static String sourceId(MetricRow r) {
        return "dma_metrics:" + r.dmaId() + ":" + (r.ts().atZone(ZoneOffset.UTC).toLocalTime().equals(java.time.LocalTime.MIDNIGHT)
                ? r.ts().atZone(ZoneOffset.UTC).toLocalDate().toString() : r.ts().toString());
    }

    private List<Evidence> evidence(String dmaId, Analysis a) {
        List<Evidence> ev = new ArrayList<>();
        Instant at = a.row().ts();
        List<String> src = List.of(sourceId(a.row()));

        boolean nfUp = a.nfZ() >= cfg.getZThreshold() && a.nfChangePct() >= cfg.getNightFlowChangePct();
        double nfV = Fmt.round1(a.nightFlow());
        double nfB = Fmt.round1(a.nfMedian());
        double nfC = Fmt.round1(a.nfChangePct());
        ev.add(new Evidence(nfUp ? "NIGHT_FLOW_UP" : "NIGHT_FLOW",
                "Night flow " + Fmt.num(nfV) + " kL/h, " + Fmt.signedPct(nfC) + " vs " + a.baselineCount()
                        + "-day median " + Fmt.num(nfB) + " (z " + Fmt.num(a.nfZ()) + ")",
                "night_flow_kl_h", nfV, nfB, nfC, "kL/h", src, at));

        if (a.apparentLoss() != null) {
            double alV = Fmt.round1(a.apparentLoss());
            Double alB = a.alMedian() == null ? null : Fmt.round1(a.alMedian());
            String code;
            String text;
            if (alV < 0) {
                code = "LOSS_NEGATIVE";
                text = "Apparent loss " + Fmt.num(alV) + " kL/day: metered consumption above inflow";
            } else {
                code = a.alZ() != null && a.alZ() >= cfg.getZThreshold() ? "LOSS_UP" : "APPARENT_LOSS";
                text = "Apparent loss " + Fmt.num(alV) + " kL/day vs baseline about " + (alB == null ? "n/a" : Fmt.num(alB));
            }
            ev.add(new Evidence(code, text, "apparent_loss_kl", alV, alB,
                    alB == null || alB == 0 ? null : Fmt.round1((alV / alB - 1) * 100), "kL/day", src, at));
        } else {
            ev.add(Evidence.note("LOSS_NOT_AVAILABLE", "Apparent loss not available (no consumption or inflow in this row)", src));
        }

        if (a.consumptionChangePct() != null && a.inflowChangePct() != null
                && (a.demandSurge() || BILLING_ARTIFACT.equals(a.basePattern())
                || Math.abs(a.consumptionChangePct()) >= cfg.getSurgeConsumptionPct())) {
            double dc = Fmt.round1(a.consumptionChangePct());
            double di = Fmt.round1(a.inflowChangePct());
            ev.add(new Evidence(a.demandSurge() ? "DEMAND_SURGE" : "CONSUMPTION_CHANGE",
                    "Consumption " + Fmt.signedPct(dc) + " and inflow " + Fmt.signedPct(di) + " vs previous day",
                    "metered_consumption_kl", a.row().meteredConsumptionKl(), a.previous().meteredConsumptionKl(), dc,
                    "kL/day", src, at));
        }

        if (a.runLength() >= 2 && (a.leak() || UNUSUAL_PATTERN.equals(a.basePattern()))) {
            ev.add(new Evidence("NIGHT_FLOW_RUN", "Night flow above baseline median " + a.runLength() + " days in a row",
                    "night_flow_run_days", (double) a.runLength(), null, null, "days", src, at));
        }

        List<String> notOk = a.flags().stream().filter(f -> !"ok".equals(f)).toList();
        if (!notOk.isEmpty()) {
            ev.add(Evidence.note("DATA_FLAGS", "Data flags: " + String.join(", ", notOk)
                    + " (values observed " + Fmt.dayTime(at) + ")", src));
        }
        return ev;
    }

    private Map<String, Object> details(Analysis a) {
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("base_pattern", a.basePattern());
        d.put("demand_surge", a.demandSurge());
        d.put("nf_z", Fmt.round2(a.nfZ()));
        d.put("nf_change_pct", Fmt.round1(a.nfChangePct()));
        d.put("al_z", a.alZ() == null ? null : Fmt.round2(a.alZ()));
        d.put("apparent_loss_kl", a.apparentLoss() == null ? null : Fmt.round1(a.apparentLoss()));
        d.put("baseline_rows", a.baselineCount());
        d.put("observed_at", a.row().ts());
        d.put("flags", List.copyOf(a.flags()));
        d.put("alternatives_considered", alternatives(a));
        return d;
    }

    private List<Map<String, String>> alternatives(Analysis a) {
        List<Map<String, String>> alt = new ArrayList<>();
        String dc = a.consumptionChangePct() == null ? "n/a" : Fmt.signedPct(a.consumptionChangePct());
        String di = a.inflowChangePct() == null ? "n/a" : Fmt.signedPct(a.inflowChangePct());
        switch (a.basePattern()) {
            case BILLING_ARTIFACT -> {
                alt.add(Map.of("type", "billing_artifact", "supported",
                        "metered consumption " + dc + " while inflow " + di + "; apparent loss negative"
                                + (a.flags().contains("billing_batch") ? "; billing_batch flag" : "")));
                alt.add(Map.of("type", "physical_leak", "ruled_out", "inflow did not rise with the consumption jump"));
                alt.add(Map.of("type", "demand_surge", "ruled_out", "inflow did not follow consumption"));
            }
            case SUSPECTED_LEAK, SUSPECTED_LEAK_NF_ONLY -> {
                alt.add(Map.of("type", "physical_leak", "supported", "night flow " + Fmt.signedPct(a.nfChangePct())
                        + " vs baseline" + (SUSPECTED_LEAK.equals(a.basePattern()) ? " and apparent loss up" : "; apparent loss not confirming")));
                alt.add(Map.of("type", "billing_artifact", "ruled_out", "inflow rose with consumption flat; no billing_batch flag"));
                alt.add(a.demandSurge()
                        ? Map.of("type", "demand_surge", "supported", "also present: consumption " + dc + " with inflow " + di)
                        : Map.of("type", "demand_surge", "ruled_out", "consumption change below " + Fmt.num(cfg.getSurgeConsumptionPct()) + "%"));
            }
            case UNUSUAL_PATTERN -> {
                alt.add(Map.of("type", "physical_leak", "possible", "signal not strong enough for a leak pattern yet (early warning)"));
                alt.add(Map.of("type", "metering_issue", "possible", "loss moved without a matching night-flow rise"));
            }
            default -> {
                if (a.demandSurge()) {
                    alt.add(Map.of("type", "demand_surge", "supported", "consumption " + dc + " with inflow " + di + ", night flow flat"));
                    alt.add(Map.of("type", "physical_leak", "ruled_out", "night flow within baseline"));
                } else {
                    alt.add(Map.of("type", "physical_leak", "ruled_out", "night flow and apparent loss within baseline"));
                }
            }
        }
        return alt;
    }
}
