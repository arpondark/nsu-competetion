package com.shazan.NeuraHack2026.backend.intel;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;

@Repository
public class PythonCheckpointRepository {
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    public PythonCheckpointRepository(JdbcTemplate jdbc, ObjectMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    public UUID timeline() {
        jdbc.update("insert into system_flags (key, value) values ('python_timeline_id', ?) on conflict do nothing",
                UUID.randomUUID().toString());
        return UUID.fromString(jdbc.queryForObject(
                "select value from system_flags where key = 'python_timeline_id'", String.class));
    }

    public long reserveRevision() {
        return jdbc.queryForObject("select nextval('python_checkpoint_revision')", Long.class);
    }

    public JsonNode atOrBefore(UUID timeline, Instant now) {
        return jdbc.query("""
                select assessments::text from python_checkpoint
                where timeline_id = ? and replay_at <= ?
                order by replay_at desc limit 1
                """, (rs, n) -> json.readTree(rs.getString(1)), timeline, Timestamp.from(now))
                .stream().findFirst().orElse(null);
    }

    public boolean save(UUID timeline, Instant now, long revision, JsonNode assessments) {
        return jdbc.update("""
                insert into python_checkpoint (timeline_id, replay_at, revision, assessments)
                select ?, ?, ?, ?::jsonb from system_flags where key = 'python_timeline_id' and value = ?
                on conflict (timeline_id, replay_at) do update
                set revision = excluded.revision, assessments = excluded.assessments
                where python_checkpoint.revision < excluded.revision
                """, timeline, Timestamp.from(now), revision, json.writeValueAsString(assessments), timeline.toString()) == 1;
    }
}
