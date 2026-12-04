package com.shazan.NeuraHack2026.backend.ingest;

import com.shazan.NeuraHack2026.backend.common.ApiException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Scenario bundles uploaded by the operator (same file formats as Data_Pack/scenarios). Stored in
 * memory until deleted or the backend restarts; a baseline reset keeps them so they can be replayed
 * again on a clean baseline. Replaying one runs its files through the normal ingest pipeline.
 */
@Component
public class CustomScenarios {

    public static final String PREFIX = "U";
    private static final Pattern DMA_ID = Pattern.compile("DMA-[A-Z]{3}-\\d{3}");

    public record StoredFile(String name, String entity, byte[] content) {
    }

    public record Custom(String id, String title, String description, Instant createdAt, Instant simNow,
                         List<StoredFile> files, List<String> affectedDmaIds) {
    }

    private final Map<String, Custom> byId = new LinkedHashMap<>();
    private final AtomicInteger seq = new AtomicInteger();

    public static boolean isCustom(String id) {
        return id != null && id.trim().toUpperCase(Locale.ROOT).matches(PREFIX + "\\d+");
    }

    public synchronized Custom add(String title, String description, Instant simNow, List<StoredFile> files,
                                   Set<String> knownDmas) {
        if (files.isEmpty()) {
            throw ApiException.badRequest("a scenario needs at least one file");
        }
        for (StoredFile f : files) {
            if (FileIngestor.UNKNOWN.equals(f.entity())) {
                throw new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, "UNKNOWN_FILE_TYPE",
                        f.name() + ": not a recognised Data_Pack file (use the organiser file names or headers, "
                                + "e.g. dma_metrics_overlay.csv, citizen_reports_burst.csv, pressure_feed_status.json, "
                                + "work_order_update.json)");
            }
        }
        Set<String> dmas = new TreeSet<>();
        for (StoredFile f : files) {
            Matcher m = DMA_ID.matcher(new String(f.content(), StandardCharsets.UTF_8));
            while (m.find()) {
                if (knownDmas.contains(m.group())) {
                    dmas.add(m.group());
                }
            }
        }
        String id = PREFIX + seq.incrementAndGet();
        String name = title == null || title.isBlank()
                ? "Uploaded scenario " + id : title.trim();
        Custom c = new Custom(id, name.length() > 80 ? name.substring(0, 80) : name,
                description == null ? "" : description.trim(), Instant.now(), simNow, List.copyOf(files),
                List.copyOf(dmas));
        byId.put(id, c);
        return c;
    }

    public synchronized Optional<Custom> get(String id) {
        return Optional.ofNullable(byId.get(id.trim().toUpperCase(Locale.ROOT)));
    }

    public synchronized List<Custom> list() {
        return List.copyOf(byId.values());
    }

    public synchronized boolean remove(String id) {
        return byId.remove(id.trim().toUpperCase(Locale.ROOT)) != null;
    }
}
