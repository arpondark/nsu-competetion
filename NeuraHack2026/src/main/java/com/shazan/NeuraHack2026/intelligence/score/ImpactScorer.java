package com.shazan.NeuraHack2026.intelligence.score;

import com.shazan.NeuraHack2026.intelligence.IntelligenceProperties;
import com.shazan.NeuraHack2026.intelligence.data.DataSnapshot;
import com.shazan.NeuraHack2026.intelligence.data.Records.CriticalSite;
import com.shazan.NeuraHack2026.intelligence.data.Records.Dma;
import com.shazan.NeuraHack2026.intelligence.explain.Fmt;
import com.shazan.NeuraHack2026.intelligence.role.Evidence;

import java.util.ArrayList;
import java.util.List;

/** Critical sites (capped) plus population share. Pure function of the snapshot. */
public class ImpactScorer {

    private final IntelligenceProperties.Impact cfg;

    public ImpactScorer(IntelligenceProperties.Impact cfg) {
        this.cfg = cfg;
    }

    public ScoreResult score(String dmaId, DataSnapshot data) {
        List<CriticalSite> sites = data.sites(dmaId);
        double siteScore = 0;
        for (CriticalSite s : sites) {
            siteScore += switch (s.siteType()) {
                case "hospital" -> cfg.getHospital();
                case "clinic" -> cfg.getClinic();
                case "school" -> cfg.getSchool();
                default -> cfg.getOther();
            };
        }
        siteScore = Math.min(cfg.getSiteCap(), siteScore);
        int pop = data.dma(dmaId).map(Dma::populationEst).orElse(0); // map() of a null population is empty
        int maxPop = data.maxPopulation();
        double popScore = maxPop == 0 ? 0 : cfg.getPopulationWeight() * pop / maxPop;

        List<Evidence> ev = new ArrayList<>();
        if (!sites.isEmpty()) {
            ev.add(Evidence.note("CRITICAL_SITES", "Critical sites in DMA: " + String.join(", ",
                    sites.stream().map(s -> s.name() + " (" + s.siteType() + ")").toList()),
                    sites.stream().map(CriticalSite::siteId).toList()));
        }
        if (pop > 0) {
            ev.add(new Evidence("POPULATION", "Population about " + pop + " people", "population_est",
                    (double) pop, null, null, "people", null, null));
        }
        return new ScoreResult(Fmt.round1(Math.min(100, siteScore + popScore)), ev);
    }
}
