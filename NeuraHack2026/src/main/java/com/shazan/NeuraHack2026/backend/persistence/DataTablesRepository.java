package com.shazan.NeuraHack2026.backend.persistence;

import com.shazan.NeuraHack2026.backend.ingest.StoredMetric;
import com.shazan.NeuraHack2026.backend.store.DataStore;
import com.shazan.NeuraHack2026.intelligence.data.Records.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.sql.*;
import java.time.Instant;
import java.util.List;
import java.util.Map;

/**
 * Writes the in-memory data set to the PostgreSQL source tables (upsert on the natural key), so the
 * database always holds what the engine sees, with the source of every row.
 */
@Repository
public class DataTablesRepository {

    private final JdbcTemplate jdbc;

    public DataTablesRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Reset: empties every data table, cases and rankings. Ingest batches and rejects are kept. */
    @Transactional
    public void truncateAll() {
        jdbc.execute("truncate table case_audit, cases, ranking_item, ranking_run, dma_metrics, metric_flag_overlay, "
                + "feed_status, system_flags, pressure_events, citizen_reports, work_orders, critical_sites, crews, "
                + "landmark_gazetteer, dma");
    }

    @Transactional
    public void replaceSyntheticHistory(DataStore store) {
        jdbc.update("delete from dma_metrics where is_synthetic");
        syncAll(store);
    }

    @Transactional
    public void syncAll(DataStore store) {
        Map<String, String> boundaries = store.boundaries();
        batch("""
                insert into dma (dma_id, name, zone_code, centroid_lat, centroid_lon, population_est, pipe_km_est,
                  parent_dma_id, boundary_geojson, source) values (?,?,?,?,?,?,?,?,?::jsonb,?)
                on conflict (dma_id) do update set name = excluded.name, zone_code = excluded.zone_code,
                  centroid_lat = excluded.centroid_lat, centroid_lon = excluded.centroid_lon,
                  population_est = excluded.population_est, pipe_km_est = excluded.pipe_km_est,
                  parent_dma_id = excluded.parent_dma_id, boundary_geojson = excluded.boundary_geojson""",
                store.dmas(), (ps, d) -> {
                    ps.setString(1, d.dmaId());
                    ps.setString(2, d.name());
                    ps.setString(3, d.zoneCode());
                    ps.setDouble(4, d.centroidLat());
                    ps.setDouble(5, d.centroidLon());
                    setInt(ps, 6, d.populationEst());
                    setDouble(ps, 7, d.pipeKmEst());
                    ps.setString(8, d.parentDmaId());
                    ps.setString(9, boundaries.get(d.dmaId()));
                    ps.setString(10, store.source("dma", d.dmaId()));
                });
        batch("""
                insert into landmark_gazetteer (landmark_id, landmark, aliases, dma_id, lat, lon) values (?,?,?,?,?,?)
                on conflict (landmark_id) do update set landmark = excluded.landmark, aliases = excluded.aliases,
                  dma_id = excluded.dma_id, lat = excluded.lat, lon = excluded.lon""",
                store.landmarks(), (ps, l) -> {
                    ps.setString(1, l.landmarkId());
                    ps.setString(2, l.landmark());
                    ps.setArray(3, ps.getConnection().createArrayOf("text", l.aliases().toArray()));
                    ps.setString(4, l.dmaId());
                    ps.setDouble(5, l.lat());
                    ps.setDouble(6, l.lon());
                });
        batch("""
                insert into critical_sites (site_id, name, site_type, dma_id, lat, lon) values (?,?,?,?,?,?)
                on conflict (site_id) do update set name = excluded.name, site_type = excluded.site_type,
                  dma_id = excluded.dma_id, lat = excluded.lat, lon = excluded.lon""",
                store.sites(), (ps, s) -> {
                    ps.setString(1, s.siteId());
                    ps.setString(2, s.name());
                    ps.setString(3, s.siteType());
                    ps.setString(4, s.dmaId());
                    ps.setDouble(5, s.lat());
                    ps.setDouble(6, s.lon());
                });
        batch("""
                insert into crews (crew_id, crew_name, crew_type, assignee_role, shift, shift_start, shift_end, status,
                  base_zone_code, max_jobs_per_shift) values (?,?,?,?,?,?,?,?,?,?)
                on conflict (crew_id) do update set crew_name = excluded.crew_name, crew_type = excluded.crew_type,
                  assignee_role = excluded.assignee_role, shift = excluded.shift, shift_start = excluded.shift_start,
                  shift_end = excluded.shift_end, status = excluded.status, base_zone_code = excluded.base_zone_code,
                  max_jobs_per_shift = excluded.max_jobs_per_shift""",
                store.crews(), (ps, c) -> {
                    ps.setString(1, c.crewId());
                    ps.setString(2, c.crewName());
                    ps.setString(3, c.crewType());
                    ps.setString(4, c.assigneeRole());
                    ps.setString(5, c.shift());
                    setTs(ps, 6, c.shiftStart());
                    setTs(ps, 7, c.shiftEnd());
                    ps.setString(8, c.status());
                    ps.setString(9, c.baseZoneCode());
                    ps.setInt(10, c.maxJobsPerShift());
                });
        batch("""
                insert into dma_metrics (dma_id, ts, metered_consumption_kl, night_flow_kl_h, inflow_kl, apparent_loss_kl,
                  data_quality_flags, ground_truth_tag, is_synthetic, source) values (?,?,?,?,?,?,?,?,?,?)
                on conflict (dma_id, ts) do update set metered_consumption_kl = excluded.metered_consumption_kl,
                  night_flow_kl_h = excluded.night_flow_kl_h, inflow_kl = excluded.inflow_kl,
                  apparent_loss_kl = excluded.apparent_loss_kl, data_quality_flags = excluded.data_quality_flags,
                  ground_truth_tag = excluded.ground_truth_tag, is_synthetic = excluded.is_synthetic,
                  source = excluded.source""",
                store.storedMetrics(true), (ps, m) -> {
                    MetricRow r = m.row();
                    ps.setString(1, r.dmaId());
                    setTs(ps, 2, r.ts());
                    setDouble(ps, 3, r.meteredConsumptionKl());
                    setDouble(ps, 4, r.nightFlowKlH());
                    setDouble(ps, 5, r.inflowKl());
                    setDouble(ps, 6, r.apparentLoss());
                    ps.setArray(7, ps.getConnection().createArrayOf("text", r.dataQualityFlags().toArray()));
                    ps.setString(8, m.groundTruthTag());
                    ps.setBoolean(9, r.synthetic());
                    ps.setString(10, r.source());
                });
        batch("""
                insert into metric_flag_overlay (dma_id, ts, data_quality_flags, source) values (?,?,?,?)
                on conflict (dma_id, ts) do update set data_quality_flags = excluded.data_quality_flags""",
                store.flagOverlays(), (ps, o) -> {
                    ps.setString(1, o.dmaId());
                    setTs(ps, 2, o.ts());
                    ps.setArray(3, ps.getConnection().createArrayOf("text", o.dataQualityFlags().toArray()));
                    ps.setString(4, store.source("overlay", o.dmaId() + "|" + o.ts()));
                });
        batch("""
                insert into feed_status (sensor_id, dma_id, feed_status, last_live_at, source, effective_at) values (?,?,?,?,?,?)
                on conflict (sensor_id) do update set dma_id = excluded.dma_id, feed_status = excluded.feed_status,
                  last_live_at = excluded.last_live_at, source = excluded.source, effective_at = excluded.effective_at""",
                store.sensorFeeds(), (ps, f) -> {
                    ps.setString(1, f.sensorId());
                    ps.setString(2, f.dmaId());
                    ps.setString(3, f.feedStatus());
                    setTs(ps, 4, f.lastLiveAt());
                    ps.setString(5, store.source("feed", f.sensorId()));
                    setTs(ps, 6, f.effectiveAt());
                });
        batch("insert into system_flags (key, value) values (?,?) on conflict (key) do update set value = excluded.value",
                store.systemFlags().entrySet().stream().filter(e -> !e.getKey().equals("python_timeline_id")).toList(), (ps, e) -> {
                    ps.setString(1, e.getKey());
                    ps.setString(2, e.getValue());
                });
        batch("""
                insert into pressure_events (event_id, dma_id, ts_start, ts_end, severity, pressure_kpa, sensor_id,
                  feed_status, source) values (?,?,?,?,?,?,?,?,?)
                on conflict (event_id) do update set dma_id = excluded.dma_id, ts_start = excluded.ts_start,
                  ts_end = excluded.ts_end, severity = excluded.severity, pressure_kpa = excluded.pressure_kpa,
                  sensor_id = excluded.sensor_id, feed_status = excluded.feed_status""",
                store.pressureEvents(), (ps, e) -> {
                    ps.setString(1, e.eventId());
                    ps.setString(2, e.dmaId());
                    setTs(ps, 3, e.tsStart());
                    setTs(ps, 4, e.tsEnd());
                    ps.setString(5, e.severity());
                    ps.setDouble(6, e.pressureKpa());
                    ps.setString(7, e.sensorId());
                    ps.setString(8, e.feedStatus());
                    ps.setString(9, store.source("event", e.eventId()));
                });
        batch("""
                insert into work_orders (wo_id, dma_id, opened_at, type, status, priority_hint, sla_hours_remaining,
                  assignee_role, closed_at, resolution_code, notes, source) values (?,?,?,?,?,?,?,?,?,?,?,?)
                on conflict (wo_id) do update set status = excluded.status, priority_hint = excluded.priority_hint,
                  sla_hours_remaining = excluded.sla_hours_remaining, assignee_role = excluded.assignee_role,
                  closed_at = excluded.closed_at, resolution_code = excluded.resolution_code, notes = excluded.notes""",
                store.workOrders(), (ps, w) -> {
                    ps.setString(1, w.woId());
                    ps.setString(2, w.dmaId());
                    setTs(ps, 3, w.openedAt());
                    ps.setString(4, w.type());
                    ps.setString(5, w.status());
                    ps.setString(6, w.priorityHint());
                    setDouble(ps, 7, w.slaHoursRemaining());
                    ps.setString(8, w.assigneeRole());
                    setTs(ps, 9, w.closedAt());
                    ps.setString(10, w.resolutionCode());
                    ps.setString(11, w.notes());
                    ps.setString(12, store.source("wo", w.woId()));
                });
        batch("""
                insert into citizen_reports (report_id, ts, channel, text, language, landmark, dma_id_hint, lat, lon,
                  duplicate_of, source) values (?,?,?,?,?,?,?,?,?,?,?)
                on conflict (report_id) do update set ts = excluded.ts, channel = excluded.channel, text = excluded.text,
                  language = excluded.language, landmark = excluded.landmark, dma_id_hint = excluded.dma_id_hint,
                  lat = excluded.lat, lon = excluded.lon, duplicate_of = excluded.duplicate_of""",
                store.reports(), (ps, r) -> {
                    ps.setString(1, r.reportId());
                    setTs(ps, 2, r.ts());
                    ps.setString(3, r.channel());
                    ps.setString(4, r.text());
                    ps.setString(5, r.language());
                    ps.setString(6, r.landmark());
                    ps.setString(7, r.dmaIdHint());
                    setDouble(ps, 8, r.lat());
                    setDouble(ps, 9, r.lon());
                    ps.setString(10, r.duplicateOf());
                    ps.setString(11, store.source("report", r.reportId()));
                });
    }

    /** True when a previous run left data in the database (uploads, replays, cases). */
    public boolean hasData() {
        Integer n = jdbc.queryForObject("select count(*) from dma", Integer.class);
        return n != null && n > 0;
    }

    public void saveSystemFlag(String key, String value) {
        jdbc.update("insert into system_flags (key, value) values (?,?) on conflict (key) do update set value = excluded.value",
                key, value);
    }

    public java.util.Optional<String> systemFlag(String key) {
        return jdbc.queryForList("select value from system_flags where key = ?", String.class, key).stream().findFirst();
    }

    /**
     * Restart path: rebuilds the in-memory store from the tables, so uploaded and replayed data
     * survive a restart. Synthetic history is not read back; it is regenerated (same seed, same rows).
     */
    public void loadInto(DataStore store) {
        jdbc.query("select dma_id, name, zone_code, centroid_lat, centroid_lon, population_est, pipe_km_est, parent_dma_id, "
                + "boundary_geojson::text as boundary, source from dma", rs -> {
            store.upsertDmas(List.of(new Dma(rs.getString("dma_id"), rs.getString("name"), rs.getString("zone_code"),
                    rs.getDouble("centroid_lat"), rs.getDouble("centroid_lon"), (Integer) rs.getObject("population_est"),
                    dbl(rs, "pipe_km_est"), rs.getString("parent_dma_id"))), rs.getString("source"));
            if (rs.getString("boundary") != null) {
                store.putBoundary(rs.getString("dma_id"), rs.getString("boundary"));
            }
        });
        jdbc.query("select * from landmark_gazetteer", rs -> {
            store.upsertLandmarks(List.of(new Landmark(rs.getString("landmark_id"), rs.getString("landmark"),
                    List.of((String[]) rs.getArray("aliases").getArray()), rs.getString("dma_id"),
                    rs.getDouble("lat"), rs.getDouble("lon"))));
        });
        jdbc.query("select * from critical_sites", rs -> {
            store.upsertSites(List.of(new CriticalSite(rs.getString("site_id"), rs.getString("name"),
                    rs.getString("site_type"), rs.getString("dma_id"), rs.getDouble("lat"), rs.getDouble("lon"))));
        });
        jdbc.query("select * from crews", rs -> {
            store.upsertCrews(List.of(new Crew(rs.getString("crew_id"), rs.getString("crew_name"), rs.getString("crew_type"),
                    rs.getString("assignee_role"), rs.getString("shift"), ts(rs, "shift_start"), ts(rs, "shift_end"),
                    rs.getString("status"), rs.getString("base_zone_code"), rs.getInt("max_jobs_per_shift"))));
        });
        jdbc.query("select * from dma_metrics where not is_synthetic", rs -> {
            store.upsertMetrics(List.of(new StoredMetric(new MetricRow(rs.getString("dma_id"), ts(rs, "ts"),
                    dbl(rs, "metered_consumption_kl"), dbl(rs, "night_flow_kl_h"), dbl(rs, "inflow_kl"),
                    List.of((String[]) rs.getArray("data_quality_flags").getArray()), false, rs.getString("source")),
                    rs.getString("ground_truth_tag"))));
        });
        jdbc.query("select * from metric_flag_overlay", rs -> {
            store.upsertFlagOverlays(List.of(new FlagOverlay(rs.getString("dma_id"), ts(rs, "ts"),
                    List.of((String[]) rs.getArray("data_quality_flags").getArray()))), rs.getString("source"));
        });
        jdbc.query("select * from feed_status", rs -> {
            store.upsertSensorFeeds(List.of(new SensorFeed(rs.getString("sensor_id"), rs.getString("dma_id"),
                    rs.getString("feed_status"), ts(rs, "last_live_at"), ts(rs, "effective_at"))), rs.getString("source"));
        });
        jdbc.query("select * from system_flags where key <> 'sim_now'", rs -> {
            store.putSystemFlag(rs.getString("key"), rs.getString("value"));
        });
        jdbc.query("select * from pressure_events", rs -> {
            store.upsertPressureEvents(List.of(new PressureEvent(rs.getString("event_id"), rs.getString("dma_id"),
                    ts(rs, "ts_start"), ts(rs, "ts_end"), rs.getString("severity"), rs.getDouble("pressure_kpa"),
                    rs.getString("sensor_id"), rs.getString("feed_status"))), rs.getString("source"));
        });
        jdbc.query("select * from work_orders", rs -> {
            store.upsertWorkOrders(List.of(new WorkOrder(rs.getString("wo_id"), rs.getString("dma_id"), ts(rs, "opened_at"),
                    rs.getString("type"), rs.getString("status"), rs.getString("priority_hint"),
                    dbl(rs, "sla_hours_remaining"), rs.getString("assignee_role"), ts(rs, "closed_at"),
                    rs.getString("resolution_code"), rs.getString("notes"))), rs.getString("source"));
        });
        jdbc.query("select * from citizen_reports", rs -> {
            store.upsertReports(List.of(new CitizenReport(rs.getString("report_id"), ts(rs, "ts"), rs.getString("channel"),
                    rs.getString("text"), rs.getString("language"), rs.getString("landmark"), rs.getString("dma_id_hint"),
                    dbl(rs, "lat"), dbl(rs, "lon"), rs.getString("duplicate_of"))), rs.getString("source"));
        });
    }

    private static Instant ts(ResultSet rs, String col) throws SQLException {
        Timestamp t = rs.getTimestamp(col);
        return t == null ? null : t.toInstant();
    }

    private static Double dbl(ResultSet rs, String col) throws SQLException {
        double v = rs.getDouble(col);
        return rs.wasNull() ? null : v;
    }

    @FunctionalInterface
    interface Setter<T> {
        void set(PreparedStatement ps, T item) throws SQLException;
    }

    private <T> void batch(String sql, List<T> items, Setter<T> setter) {
        if (items.isEmpty()) {
            return;
        }
        jdbc.batchUpdate(sql, items, 200, setter::set);
    }

    static void setTs(PreparedStatement ps, int i, Instant t) throws SQLException {
        if (t == null) {
            ps.setNull(i, Types.TIMESTAMP_WITH_TIMEZONE);
        } else {
            ps.setTimestamp(i, Timestamp.from(t));
        }
    }

    static void setDouble(PreparedStatement ps, int i, Double v) throws SQLException {
        if (v == null) {
            ps.setNull(i, Types.DOUBLE);
        } else {
            ps.setDouble(i, v);
        }
    }

    static void setInt(PreparedStatement ps, int i, Integer v) throws SQLException {
        if (v == null) {
            ps.setNull(i, Types.INTEGER);
        } else {
            ps.setInt(i, v);
        }
    }
}
