package com.shazan.NeuraHack2026.backend.persistence;

import com.shazan.NeuraHack2026.backend.ingest.IngestReject;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** ingest_batch + ingest_rejects: the evidence log of what was loaded and what was refused. */
@Repository
public class IngestLogRepository {

    private final JdbcTemplate jdbc;

    public IngestLogRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Transactional
    public void saveBatch(UUID batchId, String fileName, String entity, String source, Instant startedAt,
                          int accepted, List<IngestReject> rejects) {
        jdbc.update("insert into ingest_batch (batch_id, file_name, entity, source, started_at, accepted, rejected) "
                + "values (?,?,?,?,?,?,?)", batchId, fileName, entity, source, Timestamp.from(startedAt), accepted, rejects.size());
        jdbc.batchUpdate("insert into ingest_rejects (batch_id, file_name, row_number, reason_code, reason_detail, raw_row) "
                + "values (?,?,?,?,?,?)", rejects, 100, (ps, r) -> {
            ps.setObject(1, batchId);
            ps.setString(2, r.fileName());
            ps.setInt(3, r.rowNumber());
            ps.setString(4, r.reasonCode());
            ps.setString(5, r.reasonDetail());
            ps.setString(6, r.rawRow() == null ? "" : r.rawRow());
        });
    }

    public List<Map<String, Object>> rejects(UUID batchId) {
        String sql = "select batch_id, file_name, row_number, reason_code, reason_detail, raw_row, rejected_at "
                + "from ingest_rejects " + (batchId == null ? "" : "where batch_id = ? ") + "order by id";
        return batchId == null ? jdbc.queryForList(sql) : jdbc.queryForList(sql, batchId);
    }

    public List<Map<String, Object>> batches() {
        return jdbc.queryForList("select batch_id, file_name, entity, source, started_at, accepted, rejected "
                + "from ingest_batch order by started_at desc limit 200");
    }
}
