package com.shazan.NeuraHack2026.backend.persistence;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.PropertyNamingStrategies;
import tools.jackson.databind.annotation.JsonNaming;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** cases + case_audit. */
@Repository
public class CaseRepository {

    @JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
    public record CaseRecord(String caseId, String dmaId, String woId, String status, String ownerRole,
                             String assignedCrewId, String sentTo, String nextStep, UUID openedFromRun,
                             Instant createdAt, Instant updatedAt, Instant closedAt, String resolutionCode) {
    }

    @JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
    public record AuditEntry(long id, String caseId, String woId, String actorRole, String action, String fromStatus,
                             String toStatus, String note, Instant simTime, Instant wallTime) {
    }

    private static final RowMapper<CaseRecord> CASE = (rs, i) -> new CaseRecord(rs.getString("case_id"),
            rs.getString("dma_id"), rs.getString("wo_id"), rs.getString("status"), rs.getString("owner_role"),
            rs.getString("assigned_crew_id"), rs.getString("sent_to"), rs.getString("next_step"),
            rs.getObject("opened_from_run", UUID.class), ts(rs, "created_at"), ts(rs, "updated_at"),
            ts(rs, "closed_at"), rs.getString("resolution_code"));

    private static final RowMapper<AuditEntry> AUDIT = (rs, i) -> new AuditEntry(rs.getLong("id"), rs.getString("case_id"),
            rs.getString("wo_id"), rs.getString("actor_role"), rs.getString("action"), rs.getString("from_status"),
            rs.getString("to_status"), rs.getString("note"), ts(rs, "sim_time"), ts(rs, "wall_time"));

    private final JdbcTemplate jdbc;

    public CaseRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    private static Instant ts(ResultSet rs, String col) throws SQLException {
        Timestamp t = rs.getTimestamp(col);
        return t == null ? null : t.toInstant();
    }

    private static Timestamp t(Instant i) {
        return i == null ? null : Timestamp.from(i);
    }

    public synchronized String nextCaseId() {
        Integer max = jdbc.queryForObject("select coalesce(max(cast(substring(case_id from 6) as int)), 0) from cases",
                Integer.class);
        return String.format("CASE-%04d", (max == null ? 0 : max) + 1);
    }

    public void insert(CaseRecord c) {
        jdbc.update("insert into cases (case_id, dma_id, wo_id, status, owner_role, assigned_crew_id, sent_to, next_step, "
                        + "opened_from_run, created_at, updated_at, closed_at, resolution_code) values (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                c.caseId(), c.dmaId(), c.woId(), c.status(), c.ownerRole(), c.assignedCrewId(), c.sentTo(), c.nextStep(),
                c.openedFromRun(), t(c.createdAt()), t(c.updatedAt()), t(c.closedAt()), c.resolutionCode());
    }

    public void update(CaseRecord c) {
        jdbc.update("update cases set status = ?, owner_role = ?, assigned_crew_id = ?, sent_to = ?, next_step = ?, "
                        + "updated_at = ?, closed_at = ?, resolution_code = ? where case_id = ?",
                c.status(), c.ownerRole(), c.assignedCrewId(), c.sentTo(), c.nextStep(), t(c.updatedAt()),
                t(c.closedAt()), c.resolutionCode(), c.caseId());
    }

    public Optional<CaseRecord> find(String caseId) {
        return jdbc.query("select * from cases where case_id = ?", CASE, caseId).stream().findFirst();
    }

    public List<CaseRecord> list(String status, String dmaId) {
        StringBuilder sql = new StringBuilder("select * from cases where 1=1");
        List<Object> args = new ArrayList<>();
        if (status != null) {
            sql.append(" and status = ?");
            args.add(status.toUpperCase());
        }
        if (dmaId != null) {
            sql.append(" and dma_id = ?");
            args.add(dmaId);
        }
        sql.append(" order by case_id");
        return jdbc.query(sql.toString(), CASE, args.toArray());
    }

    /** Unclosed cases that hold a crew: the crew's current load. */
    public List<CaseRecord> activeWithCrew() {
        return jdbc.query("select * from cases where status <> 'CLOSED' and assigned_crew_id is not null order by case_id",
                CASE);
    }

    public Optional<CaseRecord> openCaseForDma(String dmaId) {
        return jdbc.query("select * from cases where dma_id = ? and status <> 'CLOSED' order by case_id", CASE, dmaId)
                .stream().findFirst();
    }

    public Optional<CaseRecord> openCaseForWorkOrder(String woId) {
        return jdbc.query("select * from cases where wo_id = ? and status <> 'CLOSED' order by case_id", CASE, woId)
                .stream().findFirst();
    }

    public void audit(String caseId, String woId, String actorRole, String action, String from, String to, String note,
                      Instant simTime) {
        jdbc.update("insert into case_audit (case_id, wo_id, actor_role, action, from_status, to_status, note, sim_time) "
                + "values (?,?,?,?,?,?,?,?)", caseId, woId, actorRole, action, from, to, note, t(simTime));
    }

    public List<AuditEntry> audit(String caseId) {
        return jdbc.query("select * from case_audit where case_id = ? order by id", AUDIT, caseId);
    }

    public List<AuditEntry> allAudit() {
        return jdbc.query("select * from case_audit order by id", AUDIT);
    }
}
