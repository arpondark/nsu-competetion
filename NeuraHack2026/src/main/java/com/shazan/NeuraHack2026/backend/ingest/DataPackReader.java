package com.shazan.NeuraHack2026.backend.ingest;

import com.shazan.NeuraHack2026.intelligence.data.Records.*;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.*;
import java.util.regex.Pattern;

/**
 * Parses Data_Pack files into typed records with format validation (types, enums, flag lists,
 * "null" strings). Bad rows are rejected with a reason instead of being loaded. Plain Java: usable
 * from tests without Spring.
 */
public class DataPackReader {

    public static final Set<String> FLAGS = Set.of("ok", "estimated", "stale", "interpolated", "billing_batch");
    public static final Set<String> CHANNELS = Set.of("app", "call_center", "social", "ward_booth");
    public static final Set<String> LANGUAGES = Set.of("bn", "en", "mixed");
    public static final Set<String> SEVERITIES = Set.of("low", "medium", "high");
    public static final Set<String> FEEDS = Set.of("live", "stale", "offline");
    public static final Set<String> WO_TYPES = Set.of("suspected_leak", "meter_audit", "pressure_survey", "illegal_connection_review");
    public static final Set<String> WO_STATUSES = Set.of("open", "assigned", "in_progress", "closed", "escalated");
    public static final Set<String> SITE_TYPES = Set.of("school", "clinic", "hospital", "other");
    public static final Set<String> CREW_TYPES = Set.of("acoustic_survey", "excavation_repair", "pressure_survey", "meter_audit");
    private static final Pattern DMA_ID = Pattern.compile("^DMA-[A-Z]{3}-[0-9]{3}$");

    private static final JsonMapper JSON = JsonMapper.builder().build();

    /** Thrown inside a row mapper; becomes a reject. */
    public static final class RowError extends RuntimeException {
        public final String code;

        public RowError(String code, String detail) {
            super(detail, null, false, false);
            this.code = code;
        }
    }

    private static final Set<String> ID_COLUMNS = Set.of("dma_id", "report_id", "wo_id", "event_id", "site_id",
            "crew_id", "landmark_id", "sensor_id");

    @FunctionalInterface
    interface RowMapper<T> {
        T map(CsvParser.Row row);
    }

    public record FeedStatusFile(String globalIngestStatus, List<SensorFeed> sensors, List<FlagOverlay> overlays,
                                 List<IngestReject> rejects) {
    }

    public record WorkOrderUpdate(String woId, String status, Instant closedAt, String resolutionCode, String notes) {
    }

    // ---------------------------------------------------------------- CSV files

    public IngestResult<Dma> dmaMaster(String file, InputStream in) {
        return read(file, in, r -> {
            String id = req(r, "dma_id");
            if (!DMA_ID.matcher(id).matches()) {
                throw new RowError(RejectReason.SCHEMA_PATTERN, "dma_id does not match DMA-XXX-000");
            }
            return new Dma(id, req(r, "name"), req(r, "zone_code"), reqNum(r, "centroid_lat"), reqNum(r, "centroid_lon"),
                    optInt(r, "population_est"), optNonNegative(r, "pipe_km_est"), opt(r, "parent_dma_id"));
        });
    }

    public IngestResult<StoredMetric> metrics(String file, InputStream in, Set<String> knownDmas, String source) {
        return read(file, in, r -> {
            String dma = knownDma(r, knownDmas);
            Instant ts = reqTs(r, "ts");
            Double c = reqNonNegative(r, "metered_consumption_kl");
            Double nf = reqNonNegative(r, "night_flow_kl_h");
            Double inflow = optNonNegative(r, "inflow_kl");
            List<String> flags = flags(r);
            if (inflow != null && nf >= inflow / 24.0) {
                throw new RowError(RejectReason.NIGHT_FLOW_ABOVE_AVG_INFLOW,
                        "night_flow_kl_h " + nf + " is not below inflow_kl/24 = " + Math.round(inflow / 24.0 * 100) / 100.0);
            }
            return new StoredMetric(new MetricRow(dma, ts, c, nf, inflow, flags, false, source), opt(r, "ground_truth_tag"));
        });
    }

    /** Holdout injection: night flow only. */
    public IngestResult<StoredMetric> holdout(String file, InputStream in, Set<String> knownDmas) {
        return read(file, in, r -> new StoredMetric(new MetricRow(knownDma(r, knownDmas), reqTs(r, "ts"), null,
                reqNonNegative(r, "night_flow_kl_h"), null, List.of("ok"), false, "holdout"), opt(r, "ground_truth_tag")));
    }

    public IngestResult<CitizenReport> reports(String file, InputStream in) {
        return read(file, in, r -> {
            String text = req(r, "text");
            if (text.length() > 2000) {
                throw new RowError(RejectReason.SCHEMA_MAX_LENGTH, "text longer than 2000 characters");
            }
            return new CitizenReport(req(r, "report_id"), reqTs(r, "ts"), oneOf(r, "channel", CHANNELS, true), text,
                    oneOf(r, "language", LANGUAGES, true), opt(r, "landmark"), opt(r, "dma_id_hint"),
                    optNum(r, "lat"), optNum(r, "lon"), opt(r, "duplicate_of"));
        });
    }

    public IngestResult<WorkOrder> workOrders(String file, InputStream in, Set<String> knownDmas) {
        return read(file, in, r -> new WorkOrder(req(r, "wo_id"), knownDma(r, knownDmas), reqTs(r, "opened_at"),
                oneOf(r, "type", WO_TYPES, true), oneOf(r, "status", WO_STATUSES, true),
                oneOf(r, "priority_hint", SEVERITIES, false), optNum(r, "sla_hours_remaining"), opt(r, "assignee_role"),
                optTs(r, "closed_at"), opt(r, "resolution_code"), opt(r, "notes")));
    }

    public IngestResult<PressureEvent> pressureEvents(String file, InputStream in, Set<String> knownDmas) {
        return read(file, in, r -> {
            Instant start = reqTs(r, "ts_start");
            Instant end = optTs(r, "ts_end");
            if (end != null && end.isBefore(start)) {
                throw new RowError(RejectReason.SCHEMA_FORMAT, "ts_end before ts_start");
            }
            return new PressureEvent(req(r, "event_id"), knownDma(r, knownDmas), start, end,
                    oneOf(r, "severity", SEVERITIES, true), reqNum(r, "pressure_kpa"), opt(r, "sensor_id"),
                    oneOf(r, "feed_status", FEEDS, false));
        });
    }

    public IngestResult<CriticalSite> sites(String file, InputStream in, Set<String> knownDmas) {
        return read(file, in, r -> new CriticalSite(req(r, "site_id"), req(r, "name"), oneOf(r, "site_type", SITE_TYPES, true),
                knownDma(r, knownDmas), reqNum(r, "lat"), reqNum(r, "lon")));
    }

    public IngestResult<Crew> crews(String file, InputStream in) {
        return read(file, in, r -> {
            Integer max = optInt(r, "max_jobs_per_shift");
            return new Crew(req(r, "crew_id"), req(r, "crew_name"), oneOf(r, "crew_type", CREW_TYPES, true),
                    opt(r, "assignee_role"), oneOf(r, "shift", Set.of("day", "night"), true), reqTs(r, "shift_start"),
                    reqTs(r, "shift_end"), oneOf(r, "status", Set.of("available", "busy", "off_shift"), true),
                    opt(r, "base_zone_code"), max == null ? 1 : Math.max(1, max));
        });
    }

    public IngestResult<Landmark> landmarks(String file, InputStream in, Set<String> knownDmas) {
        return read(file, in, r -> new Landmark(req(r, "landmark_id"), req(r, "landmark"),
                Arrays.stream(req(r, "aliases").split("\\|")).map(String::trim).filter(s -> !s.isEmpty()).toList(),
                knownDma(r, knownDmas), reqNum(r, "lat"), reqNum(r, "lon")));
    }

    // ---------------------------------------------------------------- JSON files

    public FeedStatusFile feedStatus(String file, InputStream in, Set<String> knownDmas) {
        JsonNode root = readJson(in);
        List<SensorFeed> sensors = new ArrayList<>();
        List<FlagOverlay> overlays = new ArrayList<>();
        List<IngestReject> rejects = new ArrayList<>();
        String global = root.path("global_ingest_status").asString("");
        if (!Set.of("ok", "degraded", "down").contains(global)) {
            rejects.add(new IngestReject(file, 0, RejectReason.SCHEMA_ENUM, "global_ingest_status has value '" + global + "'", ""));
            global = null;
        }
        int i = 0;
        for (JsonNode s : root.path("sensors")) {
            i++;
            try {
                String dma = jsonReq(s, "dma_id");
                if (!knownDmas.contains(dma)) {
                    throw new RowError(RejectReason.UNKNOWN_DMA, "unknown dma_id " + dma);
                }
                String status = jsonReq(s, "feed_status");
                if (!FEEDS.contains(status)) {
                    throw new RowError(RejectReason.SCHEMA_ENUM, "feed_status has value '" + status + "'");
                }
                sensors.add(new SensorFeed(jsonReq(s, "sensor_id"), dma, status, jsonTs(s, "last_live_at")));
            } catch (RowError e) {
                rejects.add(new IngestReject(file, i, e.code, "sensors[" + (i - 1) + "]: " + e.getMessage(), s.toString()));
            }
        }
        i = 0;
        for (JsonNode o : root.path("dma_metric_overlay")) {
            i++;
            try {
                String dma = jsonReq(o, "dma_id");
                if (!knownDmas.contains(dma)) {
                    throw new RowError(RejectReason.UNKNOWN_DMA, "unknown dma_id " + dma);
                }
                List<String> flags = new ArrayList<>();
                o.path("data_quality_flags").forEach(f -> flags.add(f.asString()));
                for (String f : flags) {
                    if (!FLAGS.contains(f)) {
                        throw new RowError(RejectReason.SCHEMA_ENUM, "data_quality_flags has unknown value '" + f + "'");
                    }
                }
                overlays.add(new FlagOverlay(dma, jsonTs(o, "ts"), flags));
            } catch (RowError e) {
                rejects.add(new IngestReject(file, i, e.code, "dma_metric_overlay[" + (i - 1) + "]: " + e.getMessage(), o.toString()));
            }
        }
        return new FeedStatusFile(global, sensors, overlays, rejects);
    }

    private static String jsonReq(JsonNode n, String field) {
        JsonNode v = n.get(field);
        if (v == null || v.isNull() || v.asString("").isBlank()) {
            throw new RowError(ID_COLUMNS.contains(field) && v != null ? RejectReason.EMPTY_ID : RejectReason.SCHEMA_REQUIRED,
                    "missing " + field);
        }
        return v.asString();
    }

    private static Instant jsonTs(JsonNode n, String field) {
        String v = jsonReq(n, field);
        try {
            return Instant.parse(v);
        } catch (DateTimeParseException e) {
            throw new RowError(RejectReason.SCHEMA_FORMAT, field + " is not a date-time: " + v);
        }
    }

    private static JsonNode readJson(InputStream in) {
        try (in) {
            return JSON.readTree(in);
        } catch (IOException | RuntimeException e) {
            throw new RowError(RejectReason.PARSE_ERROR, "invalid JSON: " + e.getClass().getSimpleName());
        }
    }

    /** Throws {@link RowError} when the update is invalid. */
    public WorkOrderUpdate workOrderUpdate(InputStream in) {
        JsonNode n = readJson(in);
        String status = jsonReq(n, "status");
        if (!WO_STATUSES.contains(status)) {
            throw new RowError(RejectReason.SCHEMA_ENUM, "status has value '" + status + "'");
        }
        Instant closedAt = n.get("closed_at") == null || n.get("closed_at").isNull() ? null : jsonTs(n, "closed_at");
        return new WorkOrderUpdate(jsonReq(n, "wo_id"), status, closedAt, text(n.get("resolution_code")), text(n.get("notes")));
    }

    private static String text(JsonNode n) {
        return n == null || n.isNull() ? null : n.asString();
    }

    // ---------------------------------------------------------------- helpers

    public static InputStream open(Path p) {
        try {
            return Files.newInputStream(p);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private <T> IngestResult<T> read(String file, InputStream in, RowMapper<T> mapper) {
        CsvParser.Table table;
        try (in) {
            table = CsvParser.parse(in);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        List<T> rows = new ArrayList<>();
        List<IngestReject> rejects = new ArrayList<>();
        for (CsvParser.Row row : table.rows()) {
            try {
                if (row.fieldCount() != table.header().size()) {
                    throw new RowError(RejectReason.PARSE_ERROR, "expected " + table.header().size()
                            + " columns, found " + row.fieldCount());
                }
                rows.add(mapper.map(row));
            } catch (RowError e) {
                rejects.add(new IngestReject(file, row.lineNumber() - 1, e.code, e.getMessage(), row.raw()));
            }
        }
        return new IngestResult<>(rows, rejects);
    }

    /** Trimmed value; "" and "null" become null. */
    static String opt(CsvParser.Row r, String col) {
        String v = r.get(col);
        if (v == null) {
            return null;
        }
        v = v.trim();
        return v.isEmpty() || v.equalsIgnoreCase("null") ? null : v;
    }

    static String req(CsvParser.Row r, String col) {
        String v = opt(r, col);
        if (v == null) {
            boolean present = r.get(col) != null;
            throw new RowError(present && ID_COLUMNS.contains(col) ? RejectReason.EMPTY_ID : RejectReason.SCHEMA_REQUIRED,
                    (present && ID_COLUMNS.contains(col) ? "empty " : "missing ") + col);
        }
        return v;
    }

    private static String knownDma(CsvParser.Row r, Set<String> known) {
        String d = req(r, "dma_id");
        if (!known.contains(d)) {
            throw new RowError(RejectReason.UNKNOWN_DMA, "unknown dma_id " + d);
        }
        return d;
    }

    private static Instant reqTs(CsvParser.Row r, String col) {
        Instant t = optTs(r, col);
        if (t == null) {
            throw new RowError(RejectReason.SCHEMA_REQUIRED, "missing " + col);
        }
        return t;
    }

    private static Instant optTs(CsvParser.Row r, String col) {
        String v = opt(r, col);
        if (v == null) {
            return null;
        }
        try {
            return Instant.parse(v);
        } catch (DateTimeParseException e) {
            throw new RowError(RejectReason.SCHEMA_FORMAT, col + " is not a date-time: " + v);
        }
    }

    private static Double optNum(CsvParser.Row r, String col) {
        String v = opt(r, col);
        if (v == null) {
            return null;
        }
        try {
            double d = Double.parseDouble(v);
            if (Double.isNaN(d) || Double.isInfinite(d)) {
                throw new NumberFormatException();
            }
            return d;
        } catch (NumberFormatException e) {
            throw new RowError(RejectReason.SCHEMA_TYPE, col + " is not a number: " + v);
        }
    }

    private static double reqNum(CsvParser.Row r, String col) {
        Double d = optNum(r, col);
        if (d == null) {
            throw new RowError(RejectReason.SCHEMA_REQUIRED, "missing " + col);
        }
        return d;
    }

    private static Double optNonNegative(CsvParser.Row r, String col) {
        Double d = optNum(r, col);
        if (d != null && d < 0) {
            throw new RowError(RejectReason.SCHEMA_MINIMUM, col + " is below minimum 0: " + d);
        }
        return d;
    }

    private static Double reqNonNegative(CsvParser.Row r, String col) {
        Double d = optNonNegative(r, col);
        if (d == null) {
            throw new RowError(RejectReason.SCHEMA_REQUIRED, "missing " + col);
        }
        return d;
    }

    private static Integer optInt(CsvParser.Row r, String col) {
        Double d = optNum(r, col);
        if (d == null) {
            return null;
        }
        if (d != Math.rint(d) || d < 0) {
            throw new RowError(RejectReason.SCHEMA_TYPE, col + " is not a non-negative integer");
        }
        return d.intValue();
    }

    private static String oneOf(CsvParser.Row r, String col, Set<String> allowed, boolean required) {
        String v = required ? req(r, col) : opt(r, col);
        if (v != null && !allowed.contains(v)) {
            throw new RowError(RejectReason.SCHEMA_ENUM, col + " has value '" + v + "' not in " + new TreeSet<>(allowed));
        }
        return v;
    }

    private static List<String> flags(CsvParser.Row r) {
        String v = req(r, "data_quality_flags");
        List<String> flags = Arrays.stream(v.split("\\|")).map(String::trim).filter(s -> !s.isEmpty()).toList();
        for (String f : flags) {
            if (!FLAGS.contains(f)) {
                throw new RowError(RejectReason.SCHEMA_ENUM, "data_quality_flags has unknown value '" + f + "'");
            }
        }
        return flags;
    }
}
