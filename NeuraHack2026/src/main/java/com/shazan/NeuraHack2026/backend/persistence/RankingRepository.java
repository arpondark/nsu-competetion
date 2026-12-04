package com.shazan.NeuraHack2026.backend.persistence;

import com.shazan.NeuraHack2026.intelligence.api.DmaAssessment;
import com.shazan.NeuraHack2026.intelligence.orchestrator.RunResult;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** ranking_run + ranking_item: every published ranking snapshot, with the full assessment as jsonb. */
@Repository
public class RankingRepository {

    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    public RankingRepository(JdbcTemplate jdbc, ObjectMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    @Transactional
    public void save(RunResult run, Instant computedAt, String trigger, boolean fallbackUsed) {
        UUID id = UUID.fromString(run.runId());
        jdbc.update("insert into ranking_run (run_id, sim_now, computed_at, policy_version, trigger, fallback_used, duration_ms) "
                        + "values (?,?,?,?,?,?,?)", id, Timestamp.from(run.asOf()), Timestamp.from(computedAt),
                run.policyVersion(), trigger, fallbackUsed, (int) run.durationMs());
        List<DmaAssessment> items = run.ranking();
        jdbc.batchUpdate("insert into ranking_item (run_id, dma_id, rank, priority_score, confidence, risk_type, "
                + "review_required, assessment) values (?,?,?,?,?,?,?,?::jsonb)", items, 50, (ps, a) -> {
            ps.setObject(1, id);
            ps.setString(2, a.dmaId());
            ps.setInt(3, a.rank());
            ps.setDouble(4, a.priorityScore());
            ps.setObject(5, a.confidence(), java.sql.Types.DOUBLE);
            ps.setString(6, a.riskType());
            ps.setBoolean(7, a.reviewRequired());
            ps.setString(8, json.writeValueAsString(a));
        });
    }

    public List<Map<String, Object>> recentRuns(int limit) {
        return jdbc.queryForList("select run_id, sim_now, computed_at, policy_version, trigger, fallback_used, duration_ms "
                + "from ranking_run order by computed_at desc limit ?", limit);
    }
}
