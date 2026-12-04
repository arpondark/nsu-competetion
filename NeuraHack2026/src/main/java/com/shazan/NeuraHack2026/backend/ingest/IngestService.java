package com.shazan.NeuraHack2026.backend.ingest;

import com.shazan.NeuraHack2026.backend.cases.CaseService;
import com.shazan.NeuraHack2026.backend.common.ApiException;
import com.shazan.NeuraHack2026.backend.common.DataChangedEvent;
import com.shazan.NeuraHack2026.backend.config.AppProperties;
import com.shazan.NeuraHack2026.backend.ingest.FileIngestor.FileResult;
import com.shazan.NeuraHack2026.backend.intel.IntelligenceService;
import com.shazan.NeuraHack2026.backend.persistence.DataTablesRepository;
import com.shazan.NeuraHack2026.backend.persistence.IngestLogRepository;
import com.shazan.NeuraHack2026.backend.store.DataPackLoader;
import com.shazan.NeuraHack2026.backend.store.DataStore;
import com.shazan.NeuraHack2026.backend.store.ScenarioReplayer;
import com.shazan.NeuraHack2026.backend.store.ScenarioReplayer.Scenario;
import com.shazan.NeuraHack2026.intelligence.clock.SimulatedClock;
import io.micrometer.core.instrument.MeterRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.event.EventListener;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.*;

/**
 * Entry point for every data change: startup load, scenario replay, upload and reset. Each file is
 * logged as an ingest batch (with its rejects), the database tables are synced, and a
 * {@link DataChangedEvent} triggers a new ranking run.
 */
@Service
public class IngestService {

    private static final Logger log = LoggerFactory.getLogger("ingest");

    private final AppProperties app;
    private final DataStore store;
    private final DataPackLoader loader;
    private final ScenarioReplayer replayer;
    private final FileIngestor ingestor = new FileIngestor();
    private final IngestLogRepository ingestLog;
    private final DataTablesRepository tables;
    private final CaseService cases;
    private final SimulatedClock clock;
    private final IntelligenceService intel;
    private final ApplicationEventPublisher events;
    private final MeterRegistry meters;
    private final CustomScenarios customs;

    public IngestService(AppProperties app, DataStore store, DataPackLoader loader, ScenarioReplayer replayer,
                         IngestLogRepository ingestLog, DataTablesRepository tables, CaseService cases,
                         SimulatedClock clock, IntelligenceService intel, ApplicationEventPublisher events,
                         MeterRegistry meters, CustomScenarios customs) {
        this.customs = customs;
        this.app = app;
        this.store = store;
        this.loader = loader;
        this.replayer = replayer;
        this.ingestLog = ingestLog;
        this.tables = tables;
        this.cases = cases;
        this.clock = clock;
        this.intel = intel;
        this.events = events;
        this.meters = meters;
    }

    public Path dataPack() {
        String configured = app.getDataPackDir();
        List<String> candidates = configured == null || configured.isBlank()
                ? List.of("../Data_Pack", "Data_Pack") // works from NeuraHack2026/ and from the repo root
                : List.of(configured);
        for (String c : candidates) {
            Path p = Path.of(c);
            if (Files.isDirectory(p.resolve("samples"))) {
                return p;
            }
        }
        throw new IllegalStateException("Data_Pack with samples/ not found (tried " + candidates
                + " from " + Path.of("").toAbsolutePath() + "); set DATA_PACK_DIR");
    }

    /**
     * First start (empty DB): load the Data_Pack samples. Later starts: restore from PostgreSQL, so
     * uploads, replays, cases and the clock survive a restart. Only POST /ingest/reset goes back to samples.
     */
    @EventListener(ApplicationReadyEvent.class)
    public synchronized void onStartup() {
        if (!app.isReloadSamplesOnStartup() && tables.hasData()) {
            store.clear();
            tables.loadInto(store);
            store.generateHistory();
            tables.syncAll(store);
            tables.systemFlag("sim_now").map(Instant::parse).ifPresent(clock::set);
            int seeded = cases.seedFromWorkOrders();
            log.atInfo().addKeyValue("event", "restored_from_db").addKeyValue("counts", store.counts())
                    .addKeyValue("clock", clock.now()).addKeyValue("cases_seeded", seeded).log("restored_from_db");
            events.publishEvent(new DataChangedEvent("restore"));
            return;
        }
        log.atInfo().addKeyValue("event", "startup_load").addKeyValue("data_pack_dir", app.getDataPackDir()).log("startup_load");
        tables.truncateAll();
        loadStartup("startup");
    }

    /** Clears memory, loads the samples in order, generates history, seeds cases, runs the engine. */
    private synchronized void loadStartup(String trigger) {
        store.clear();
        List<FileResult> results = loader.loadSamples(dataPack(), store);
        results.forEach(this::logBatch);
        tables.syncAll(store);
        int seeded = cases.seedFromWorkOrders();
        log.atInfo().addKeyValue("event", "samples_loaded").addKeyValue("counts", store.counts())
                .addKeyValue("cases_seeded", seeded).log("samples_loaded");
        events.publishEvent(new DataChangedEvent(trigger));
    }

    /** Reset: empties data tables, cases and rankings (rejects are kept), then reruns the startup load. */
    public synchronized Map<String, Object> reset() {
        tables.truncateAll();
        clock.reset();
        clock.set(Instant.parse(app.getSimClockDefault()));
        loadStartup("reset");
        meters.counter("data_resets_total").increment();
        log.atInfo().addKeyValue("event", "data_reset").addKeyValue("clock", clock.now()).log("data_reset");
        return Map.of("clock", clock.now(), "run_id", intel.requireLatest().run().runId());
    }

    /** Stores an uploaded scenario bundle (validated for file type now, row by row when it is replayed). */
    public synchronized CustomScenarios.Custom addCustomScenario(List<MultipartFile> files, String title,
                                                                 String description, Instant simNow) {
        if (files == null || files.isEmpty()) {
            throw ApiException.badRequest("no files uploaded (multipart field 'files')");
        }
        List<CustomScenarios.StoredFile> stored = new ArrayList<>();
        for (MultipartFile f : files) {
            String name = Optional.ofNullable(f.getOriginalFilename()).orElse("upload");
            if (f.getSize() > app.getUploadMaxBytes()) {
                throw new ApiException(HttpStatus.CONTENT_TOO_LARGE, "UPLOAD_TOO_LARGE",
                        name + " is larger than " + app.getUploadMaxBytes() + " bytes");
            }
            try {
                byte[] bytes = f.getBytes();
                stored.add(new CustomScenarios.StoredFile(name, FileIngestor.detectEntity(name, bytes), bytes));
            } catch (IOException e) {
                throw ApiException.badRequest("could not read " + name);
            }
        }
        CustomScenarios.Custom c = customs.add(title, description, simNow, stored, store.dmaIds());
        log.atInfo().addKeyValue("event", "scenario_uploaded").addKeyValue("scenario", c.id())
                .addKeyValue("title", c.title()).addKeyValue("files", stored.size())
                .addKeyValue("entities", String.join(",", stored.stream().map(CustomScenarios.StoredFile::entity).toList()))
                .log("scenario_uploaded");
        return c;
    }

    public List<CustomScenarios.Custom> customScenarios() {
        return customs.list();
    }

    public boolean deleteCustomScenario(String id) {
        return customs.remove(id);
    }

    private Map<String, Object> replayCustom(CustomScenarios.Custom c, Instant now) {
        String source = "scenario_" + c.id().toLowerCase(Locale.ROOT);
        List<FileResult> results = new ArrayList<>();
        List<Map<String, Object>> files = new ArrayList<>();
        for (CustomScenarios.StoredFile f : c.files()) {
            FileResult r = ingestor.ingest(f.name(), f.entity(), f.content(), source, store);
            results.add(r);
            files.add(logBatch(r));
            r.workOrderChanges().forEach(cases::onWorkOrderChange);
        }
        tables.syncAll(store);
        Instant at = now != null ? now : c.simNow();
        if (at != null) {
            clock.set(at);
        }
        meters.counter("scenario_replays_total", "scenario", c.id()).increment();
        log.atInfo().addKeyValue("event", "scenario_replayed").addKeyValue("scenario", c.id())
                .addKeyValue("files", results.size())
                .addKeyValue("accepted", results.stream().mapToInt(FileResult::accepted).sum())
                .addKeyValue("rejected", results.stream().mapToInt(FileResult::rejected).sum())
                .addKeyValue("clock", clock.now()).log("scenario_replayed");
        events.publishEvent(new DataChangedEvent(source));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("scenario", c.id());
        out.put("title", c.title());
        out.put("files", files);
        out.put("clock", clock.now());
        out.put("run_id", intel.requireLatest().run().runId());
        return out;
    }

    public synchronized Map<String, Object> replay(String scenarioId, Instant now) {
        if (CustomScenarios.isCustom(scenarioId)) {
            return replayCustom(customs.get(scenarioId)
                    .orElseThrow(() -> ApiException.notFound("scenario", scenarioId)), now);
        }
        Scenario sc = Scenario.parse(scenarioId);
        List<FileResult> results = replayer.replay(sc, dataPack(), store);
        List<Map<String, Object>> files = new ArrayList<>();
        for (FileResult r : results) {
            files.add(logBatch(r));
            r.workOrderChanges().forEach(cases::onWorkOrderChange);
        }
        tables.syncAll(store);
        clock.set(now != null ? now : sc.defaultNow);
        meters.counter("scenario_replays_total", "scenario", sc.name()).increment();
        log.atInfo().addKeyValue("event", "scenario_replayed").addKeyValue("scenario", sc.name())
                .addKeyValue("files", results.size())
                .addKeyValue("accepted", results.stream().mapToInt(FileResult::accepted).sum())
                .addKeyValue("rejected", results.stream().mapToInt(FileResult::rejected).sum())
                .addKeyValue("clock", clock.now()).log("scenario_replayed");
        events.publishEvent(new DataChangedEvent(sc.source()));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("scenario", sc.name());
        out.put("title", sc.title);
        out.put("files", files);
        out.put("clock", clock.now());
        out.put("run_id", intel.requireLatest().run().runId());
        return out;
    }

    public synchronized List<Map<String, Object>> upload(List<MultipartFile> files) {
        if (files == null || files.isEmpty()) {
            throw ApiException.badRequest("no files uploaded (multipart field 'files')");
        }
        List<Map<String, Object>> out = new ArrayList<>();
        boolean changed = false;
        for (MultipartFile f : files) {
            String name = Optional.ofNullable(f.getOriginalFilename()).orElse("upload");
            if (f.getSize() > app.getUploadMaxBytes()) {
                throw new ApiException(HttpStatus.CONTENT_TOO_LARGE, "UPLOAD_TOO_LARGE",
                        name + " is larger than " + app.getUploadMaxBytes() + " bytes");
            }
            byte[] bytes;
            try {
                bytes = f.getBytes();
            } catch (IOException e) {
                throw ApiException.badRequest("could not read " + name);
            }
            FileResult r = ingestor.ingest(name, FileIngestor.detectEntity(name, bytes), bytes, "upload", store);
            out.add(logBatch(r));
            r.workOrderChanges().forEach(cases::onWorkOrderChange);
            changed |= r.accepted() > 0;
        }
        meters.counter("ingest_uploads_total").increment();
        log.atInfo().addKeyValue("event", "upload_received").addKeyValue("files", files.size())
                .addKeyValue("accepted", out.stream().mapToInt(m -> ((Number) m.getOrDefault("accepted", 0)).intValue()).sum())
                .addKeyValue("rejected", out.stream().mapToInt(m -> ((Number) m.getOrDefault("rejected", 0)).intValue()).sum())
                .log("upload_received");
        if (changed) {
            tables.syncAll(store);
            events.publishEvent(new DataChangedEvent("upload"));
        }
        return out;
    }

    private Map<String, Object> logBatch(FileResult r) {
        UUID batchId = UUID.randomUUID();
        long start = System.nanoTime();
        ingestLog.saveBatch(batchId, r.fileName(), r.entity(), r.source(), Instant.now(), r.accepted(), r.rejects());
        meters.counter("ingest_rows_total", "entity", r.entity(), "result", "accepted").increment(r.accepted());
        meters.counter("ingest_rows_total", "entity", r.entity(), "result", "rejected").increment(r.rejected());
        for (IngestReject rej : r.rejects()) {
            log.atWarn().addKeyValue("event", "ingest_row_rejected").addKeyValue("file", rej.fileName())
                    .addKeyValue("row", rej.rowNumber()).addKeyValue("reason_code", rej.reasonCode())
                    .addKeyValue("reason", rej.reasonDetail()) // never the raw row (may hold report text)
                    .log("ingest_row_rejected");
        }
        log.atInfo().addKeyValue("event", "ingest_batch_completed").addKeyValue("file", r.fileName())
                .addKeyValue("entity", r.entity()).addKeyValue("source", r.source())
                .addKeyValue("accepted", r.accepted()).addKeyValue("rejected", r.rejected())
                .addKeyValue("ms", (System.nanoTime() - start) / 1_000_000).log("ingest_batch_completed");
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("file_name", r.fileName());
        m.put("entity", r.entity());
        m.put("source", r.source());
        m.put("accepted", r.accepted());
        m.put("rejected", r.rejected());
        m.put("batch_id", batchId);
        if (!r.rejects().isEmpty()) {
            m.put("rejects", r.rejects());
        }
        if (!r.notes().isEmpty()) {
            m.put("notes", r.notes());
        }
        return m;
    }
}
