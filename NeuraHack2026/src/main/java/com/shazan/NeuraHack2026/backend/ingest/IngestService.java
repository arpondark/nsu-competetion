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

    public IngestService(AppProperties app, DataStore store, DataPackLoader loader, ScenarioReplayer replayer,
                         IngestLogRepository ingestLog, DataTablesRepository tables, CaseService cases,
                         SimulatedClock clock, IntelligenceService intel, ApplicationEventPublisher events,
                         MeterRegistry meters) {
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
    public void onStartup() {
        synchronized (intel.runLock()) {
            restoreOrLoad();
        }
    }

    private void restoreOrLoad() {
        if (!app.isReloadSamplesOnStartup() && tables.hasData()) {
            store.clear();
            tables.loadInto(store);
            store.generateHistory();
            tables.replaceSyntheticHistory(store);
            tables.systemFlag("sim_now").map(Instant::parse).ifPresent(clock::set);
            int seeded = cases.seedFromWorkOrders();
            log.atInfo().addKeyValue("event", "restored_from_db").addKeyValue("counts", store.counts())
                    .addKeyValue("clock", clock.now()).addKeyValue("cases_seeded", seeded).log("restored_from_db");
            events.publishEvent(new DataChangedEvent("restore"));
            return;
        }
        log.atInfo().addKeyValue("event", "startup_load").addKeyValue("data_pack_dir", app.getDataPackDir()).log("startup_load");
        intel.clearRanking();
        tables.truncateAll();
        loadStartup("startup");
    }

    /** Clears memory, loads the samples in order, generates history, seeds cases, runs the engine. */
    private void loadStartup(String trigger) {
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
    public Map<String, Object> reset() {
        synchronized (intel.runLock()) {
            return resetData();
        }
    }

    private Map<String, Object> resetData() {
        intel.clearRanking();
        tables.truncateAll();
        clock.reset();
        clock.set(Instant.parse(app.getSimClockDefault()));
        loadStartup("reset");
        log.atInfo().addKeyValue("event", "data_reset").addKeyValue("clock", clock.now()).log("data_reset");
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("clock", clock.now());
        out.put("run_id", intel.currentRunId());
        return out;
    }

    public Map<String, Object> replay(String scenarioId, Instant now) {
        synchronized (intel.runLock()) {
            return applyReplay(scenarioId, now);
        }
    }

    private Map<String, Object> applyReplay(String scenarioId, Instant now) {
        Scenario sc = Scenario.parse(scenarioId);
        Instant replayAt = now != null ? now : sc.defaultNow;
        List<FileResult> results = replayer.replay(sc, dataPack(), store);
        clock.set(replayAt);
        List<Map<String, Object>> files = new ArrayList<>();
        for (FileResult r : results) {
            files.add(logBatch(r));
            r.workOrderChanges().forEach(cases::onWorkOrderChange);
        }
        tables.syncAll(store);
        log.atInfo().addKeyValue("event", "scenario_replayed").addKeyValue("scenario", sc.name())
                .addKeyValue("clock", clock.now()).log("scenario_replayed");
        events.publishEvent(new DataChangedEvent(sc.source()));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("scenario", sc.name());
        out.put("title", sc.title);
        out.put("files", files);
        out.put("clock", clock.now());
        out.put("run_id", intel.currentRunId());
        return out;
    }

    public List<Map<String, Object>> upload(List<MultipartFile> files) {
        synchronized (intel.runLock()) {
            return ingestUploads(files);
        }
    }

    private List<Map<String, Object>> ingestUploads(List<MultipartFile> files) {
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
            FileResult r = ingestor.ingest(name, FileIngestor.detectEntity(name, bytes), bytes, "upload", store, clock.now());
            out.add(logBatch(r));
            r.workOrderChanges().forEach(cases::onWorkOrderChange);
            changed |= r.accepted() > 0;
        }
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
