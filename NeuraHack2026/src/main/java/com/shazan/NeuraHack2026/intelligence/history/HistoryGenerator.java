package com.shazan.NeuraHack2026.intelligence.history;

import com.shazan.NeuraHack2026.intelligence.IntelligenceProperties;
import com.shazan.NeuraHack2026.intelligence.data.Records.Dma;
import com.shazan.NeuraHack2026.intelligence.data.Records.MetricRow;

import java.time.DayOfWeek;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.*;

/**
 * Generates the synthetic 28-day history that precedes each DMA's first real row, so the
 * temporal module has a baseline. Fixed seed: every run and every teammate gets the same rows.
 * Original rows are never changed.
 */
public class HistoryGenerator {

    public static final String SOURCE = "generated";
    public static final String DATA_NOTE = "Baselines are synthetic, centred on each DMA's first observed day "
            + "with 1.5-5% noise; z-scores therefore depend on this assumed noise level.";

    private final IntelligenceProperties.History cfg;

    public HistoryGenerator(IntelligenceProperties.History cfg) {
        this.cfg = cfg;
    }

    public List<MetricRow> generate(List<Dma> dmas, List<MetricRow> realRows) {
        Random rnd = new Random(cfg.getSeed());
        List<MetricRow> out = new ArrayList<>();
        List<Dma> ordered = dmas.stream().sorted(Comparator.comparing(Dma::dmaId)).toList(); // fixed order for the seed
        for (Dma dma : ordered) {
            Optional<MetricRow> first = realRows.stream()
                    .filter(r -> r.dmaId().equals(dma.dmaId()) && !r.synthetic())
                    .filter(r -> r.meteredConsumptionKl() != null && r.inflowKl() != null && r.nightFlowKlH() != null)
                    .min(Comparator.comparing(MetricRow::ts));
            if (first.isEmpty()) {
                continue;
            }
            MetricRow f = first.get();
            double c0 = f.meteredConsumptionKl();
            double nf0 = f.nightFlowKlH();
            double l0 = f.inflowKl() - c0;
            for (int d = cfg.getDays(); d >= 1; d--) {
                Instant ts = f.ts().minus(Duration.ofDays(d));
                DayOfWeek dow = ts.atZone(ZoneOffset.UTC).getDayOfWeek();
                double weekly = (dow == DayOfWeek.FRIDAY || dow == DayOfWeek.SATURDAY) ? cfg.getWeekendFactor() : 1.0;
                double c, inflow, nf;
                do {
                    c = c0 * weekly * (1 + cfg.getConsumptionNoise() * rnd.nextGaussian());
                    double loss = l0 * (1 + cfg.getLossNoise() * rnd.nextGaussian());
                    inflow = c + loss;
                    nf = nf0 * (1 + cfg.getNightFlowNoise() * rnd.nextGaussian());
                } while (!(nf < inflow / 24.0)); // README rule: night flow below average hourly inflow
                out.add(new MetricRow(dma.dmaId(), ts, round2(c), round2(nf), round2(inflow),
                        List.of("ok"), true, SOURCE));
            }
        }
        return out;
    }

    private static double round2(double v) {
        return Math.round(v * 100.0) / 100.0;
    }
}
