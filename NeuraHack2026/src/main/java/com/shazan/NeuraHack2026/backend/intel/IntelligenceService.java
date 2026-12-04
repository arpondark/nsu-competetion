package com.shazan.NeuraHack2026.backend.intel;

import com.shazan.NeuraHack2026.backend.common.ApiException;
import com.shazan.NeuraHack2026.backend.common.DataChangedEvent;
import com.shazan.NeuraHack2026.backend.crews.CrewService;
import com.shazan.NeuraHack2026.backend.persistence.DataTablesRepository;
import com.shazan.NeuraHack2026.backend.persistence.RankingRepository;
import com.shazan.NeuraHack2026.backend.store.DataStore;
import com.shazan.NeuraHack2026.intelligence.api.DmaAssessment;
import com.shazan.NeuraHack2026.intelligence.clock.SimulatedClock;
import com.shazan.NeuraHack2026.intelligence.data.DataSnapshot;
import com.shazan.NeuraHack2026.intelligence.data.RawData;
import com.shazan.NeuraHack2026.intelligence.data.SnapshotLoader;
import com.shazan.NeuraHack2026.intelligence.orchestrator.IntelligenceOrchestrator;
import com.shazan.NeuraHack2026.intelligence.orchestrator.RunResult;
import com.shazan.NeuraHack2026.intelligence.role.reports.ReportsAnalyzer;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.event.EventListener;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Runs the engine after every data change, keeps the latest ranking in memory (the queue API never
 * waits on the database) and persists each run. Runs are serialised: one at a time.
 */
@Service
public class IntelligenceService {

    private static final Logger log = LoggerFactory.getLogger("intel");

    /** What the queue API serves. computedAt is wall time (audit only); run.asOf() is the simulated now. */
    public record LatestRanking(RunResult run, String trigger, Instant computedAt, boolean fallbackUsed) {
    }

    private final DataStore store;
    private final SimulatedClock clock;
    private final IntelligenceOrchestrator orchestrator;
    private final FailableFusionEngine fusion;
    private final RankingRepository rankings;
    private final MeterRegistry meters;
    private final DataTablesRepository tables;
    private final CrewService crews;

    private final AtomicReference<LatestRanking> latest = new AtomicReference<>();
    private volatile DataSnapshot lastSnapshot;
    private volatile boolean lastRunOk = true;
    private volatile String lastError;
    private volatile String lastPersistError;

    public IntelligenceService(DataStore store, SimulatedClock clock, IntelligenceOrchestrator orchestrator,
                               FailableFusionEngine fusion, RankingRepository rankings, MeterRegistry meters,
                               DataTablesRepository tables, CrewService crews) {
        this.crews = crews;
        this.tables = tables;
        this.store = store;
        this.clock = clock;
        this.orchestrator = orchestrator;
        this.fusion = fusion;
        this.rankings = rankings;
        this.meters = meters;
    }

    @EventListener
    public void onDataChanged(DataChangedEvent e) {
        run(e.trigger());
    }

    /** One run. If the snapshot cannot be built, the previous ranking stays published. */
    public synchronized LatestRanking run(String trigger) {
        if (!store.isLoaded()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "NOT_LOADED", "data is not loaded yet");
        }
        Timer.Sample sample = Timer.start(meters);
        DataSnapshot snapshot;
        try {
            Instant now = clock.now();
            RawData raw = store.raw();
            // crews with today's load applied (assigned, not yet closed cases), so suggestions never overbook
            RawData withLoad = new RawData(raw.dmas(), raw.metrics(), raw.flagOverlays(), raw.sensorFeeds(),
                    raw.pressureEvents(), raw.reports(), raw.workOrders(), raw.sites(),
                    crews.forEngine(raw.crews(), now), raw.landmarks());
            snapshot = SnapshotLoader.build(withLoad, now);
        } catch (RuntimeException e) {
            lastRunOk = false;
            lastError = "snapshot failed: " + e.getClass().getSimpleName();
            log.atError().addKeyValue("event", "intel_run_aborted").addKeyValue("trigger", trigger)
                    .addKeyValue("error_class", e.getClass().getName()).log("intel_run_aborted");
            LatestRanking prev = latest.get();
            if (prev == null) {
                throw e;
            }
            return prev;
        }
        RunResult run;
        fusion.beginRun();
        try {
            run = orchestrator.run(snapshot);
        } finally {
            fusion.endRun();
        }
        boolean fallback = run.ranking().stream().anyMatch(DmaAssessment::fallbackUsed);
        LatestRanking result = new LatestRanking(run, trigger, Instant.now(), fallback);
        latest.set(result);
        lastSnapshot = snapshot;
        lastRunOk = true;
        lastError = null;
        sample.stop(meters.timer("intel_run_seconds"));
        run.ranking().forEach(a -> {
            meters.counter("fusion_decisions_total", "risk_type", a.riskType()).increment();
            a.roles().forEach((role, v) -> meters.counter("role_status_total", "role", role,
                    "status", String.valueOf(v.get("status"))).increment());
        });
        try {
            rankings.save(run, result.computedAt(), trigger, fallback);
            tables.saveSystemFlag("sim_now", run.asOf().toString()); // restored on restart
            lastPersistError = null;
        } catch (RuntimeException e) {
            // The ranking is still served from memory; the DB write is retried by the next run.
            lastPersistError = e.getClass().getSimpleName();
            log.atError().addKeyValue("event", "ranking_persist_failed").addKeyValue("run_id", run.runId())
                    .addKeyValue("error_class", e.getClass().getName()).log("ranking_persist_failed");
        }
        return result;
    }

    public Optional<LatestRanking> latest() {
        return Optional.ofNullable(latest.get());
    }

    public LatestRanking requireLatest() {
        return latest().orElseThrow(() -> new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "NO_RANKING",
                "no ranking has been computed yet"));
    }

    public Optional<DmaAssessment> latestFor(String dmaId) {
        return latest().flatMap(l -> l.run().forDma(dmaId));
    }

    /** Report analysis (language fix, DMA resolution, themes) for the snapshot of the latest run. */
    public Optional<ReportsAnalyzer.Analysis> reportAnalysis() {
        DataSnapshot s = lastSnapshot;
        return s == null ? Optional.empty() : orchestrator.reportsRole().map(r -> r.analysis(s));
    }

    public void armFusionFailure() {
        fusion.armFailNext();
    }

    public Map<String, Object> health() {
        LatestRanking l = latest.get();
        java.util.LinkedHashMap<String, Object> m = new java.util.LinkedHashMap<>();
        m.put("last_run_ok", lastRunOk);
        m.put("last_error", lastError);
        m.put("last_persist_error", lastPersistError);
        m.put("fusion_fail_next_armed", fusion.armed());
        if (l != null) {
            m.put("run_id", l.run().runId());
            m.put("sim_now", l.run().asOf());
            m.put("computed_at", l.computedAt());
            m.put("duration_ms", l.run().durationMs());
            m.put("trigger", l.trigger());
            m.put("fallback_used", l.fallbackUsed());
        }
        return m;
    }

    public boolean lastRunOk() {
        return lastRunOk;
    }
}
