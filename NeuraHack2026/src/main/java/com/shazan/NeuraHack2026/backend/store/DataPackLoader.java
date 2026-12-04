package com.shazan.NeuraHack2026.backend.store;

import com.shazan.NeuraHack2026.backend.ingest.FileIngestor;
import com.shazan.NeuraHack2026.backend.ingest.FileIngestor.FileResult;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

/**
 * Startup load of {@code Data_Pack/samples} in dependency order, then the history generator.
 * invalid_ingest.csv and holdout_injection.csv are deliberately NOT loaded here.
 */
public class DataPackLoader {

    /** Load order from BACKEND.md section 7: dma_master first so DMA ids can be checked. */
    public static final List<String[]> STARTUP_FILES = List.of(
            new String[]{"dma_master.csv", FileIngestor.DMA_MASTER},
            new String[]{"landmark_gazetteer.csv", FileIngestor.LANDMARKS},
            new String[]{"critical_sites.csv", FileIngestor.CRITICAL_SITES},
            new String[]{"crews.csv", FileIngestor.CREWS},
            new String[]{"dma_metrics.csv", FileIngestor.DMA_METRICS},
            new String[]{"pressure_events.csv", FileIngestor.PRESSURE_EVENTS},
            new String[]{"work_orders.csv", FileIngestor.WORK_ORDERS},
            new String[]{"citizen_reports.csv", FileIngestor.CITIZEN_REPORTS},
            new String[]{"dma_boundaries.geojson", FileIngestor.BOUNDARIES});

    private final FileIngestor ingestor = new FileIngestor();

    /** Loads the samples into an empty store and generates the history. */
    public List<FileResult> loadSamples(Path dataPackDir, DataStore store) {
        List<FileResult> out = new ArrayList<>();
        Path samples = dataPackDir.resolve("samples");
        for (String[] f : STARTUP_FILES) {
            Path p = samples.resolve(f[0]);
            if (!Files.exists(p)) {
                continue;
            }
            out.add(ingestor.ingest(f[0], f[1], read(p), DataStore.SOURCE_SAMPLE, store));
        }
        store.generateHistory();
        return out;
    }

    static byte[] read(Path p) {
        try {
            return Files.readAllBytes(p);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
