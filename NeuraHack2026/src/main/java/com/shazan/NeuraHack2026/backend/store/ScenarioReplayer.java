package com.shazan.NeuraHack2026.backend.store;

import com.shazan.NeuraHack2026.backend.ingest.FileIngestor;
import com.shazan.NeuraHack2026.backend.ingest.FileIngestor.FileResult;

import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Scenario A-E (plus the holdout self-test) replay files, ingested through the same
 * {@link FileIngestor} pipeline as everything else. Replays stack until a reset.
 */
public class ScenarioReplayer {

    public enum Scenario {
        A("scenarios/scenario_a_billing_spike", "Billing spike (JTR-002)",
                "Inspect a billing-cycle change against the original meter, inflow and night-flow evidence.",
                List.of("DMA-JTR-002"), "2025-12-02T06:00:00Z",
                List.<String[]>of(new String[]{"dma_metrics_overlay.csv", FileIngestor.DMA_METRICS})),
        B("scenarios/scenario_b_report_flood", "Report flood (DHN-003)",
                "Replay multiple incoming complaints and inspect duplicate relationships and distinct complaint groups.",
                List.of("DMA-DHN-003"), "2025-12-01T18:00:00Z",
                List.of(new String[]{"citizen_reports_burst.csv", FileIngestor.CITIZEN_REPORTS},
                        new String[]{"dma_metrics_overlay.csv", FileIngestor.DMA_METRICS})),
        C("scenarios/scenario_c_stale_pressure", "Stale / offline pressure feeds",
                "Inspect how stale, offline and live feed metadata affect the available evidence.",
                List.of("DMA-GUL-014", "DMA-MDP-007", "DMA-DHN-003"), "2025-12-01T18:00:00Z",
                List.<String[]>of(new String[]{"pressure_feed_status.json", FileIngestor.FEED_STATUS})),
        D("scenarios/scenario_d_combined_stress", "Leak plus heat demand (MDP-007)",
                "Compare two replay checkpoints and the competing explanations in Mirpur.",
                List.of("DMA-MDP-007"), "2025-12-03T06:00:00Z",
                List.<String[]>of(new String[]{"dma_metrics_overlay.csv", FileIngestor.DMA_METRICS})),
        // BACKEND.md suggests 21:00Z on 1 Dec. The normalised metric row is stamped 2 Dec 00:00Z, so the
        // default is the first moment both the closure (20:15Z) and that row are visible. Override with ?now=.
        E("scenarios/scenario_e_case_closure", "Work order closure + normalised metrics (GUL-014)",
                "Replay a work-order closure and review how the later measurements change the decision.",
                List.of("DMA-GUL-014"), "2025-12-02T00:00:00Z",
                List.of(new String[]{"work_order_update.json", FileIngestor.WORK_ORDER_UPDATE},
                        new String[]{"dma_metrics_normalize.csv", FileIngestor.DMA_METRICS})),
        HOLDOUT("samples", "Holdout injection self-test (BRD-005, UTT-011)", "",
                List.of(), "2025-12-02T06:00:00Z",
                List.<String[]>of(new String[]{"holdout_injection.csv", FileIngestor.HOLDOUT}));

        public final String folder;
        public final String title;
        public final String description;
        public final List<String> affectedDmaIds;
        public final Instant defaultNow;
        public final List<String[]> files;

        Scenario(String folder, String title, String description, List<String> affectedDmaIds,
                 String defaultNow, List<String[]> files) {
            this.folder = folder;
            this.title = title;
            this.description = description;
            this.affectedDmaIds = affectedDmaIds;
            this.defaultNow = Instant.parse(defaultNow);
            this.files = files;
        }

        public String source() {
            return this == HOLDOUT ? "holdout" : "scenario_" + name().toLowerCase(Locale.ROOT);
        }

        public static Scenario parse(String id) {
            try {
                return Scenario.valueOf(id.trim().toUpperCase(Locale.ROOT));
            } catch (IllegalArgumentException e) {
                throw new IllegalArgumentException("unknown scenario '" + id + "' (use a, b, c, d, e or holdout)");
            }
        }
    }

    private final FileIngestor ingestor = new FileIngestor();

    public List<FileResult> replay(Scenario sc, Path dataPackDir, DataStore store) {
        Path dir = dataPackDir.resolve(sc.folder);
        List<FileResult> out = new ArrayList<>();
        for (String[] f : sc.files) {
            out.add(ingestor.ingest(f[0], f[1], DataPackLoader.read(dir.resolve(f[0])), sc.source(), store));
        }
        return out;
    }
}
