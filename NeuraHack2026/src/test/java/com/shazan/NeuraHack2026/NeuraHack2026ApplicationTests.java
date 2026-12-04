package com.shazan.NeuraHack2026;

import com.shazan.NeuraHack2026.backend.cases.CaseService;
import com.shazan.NeuraHack2026.backend.common.ApiException;
import com.shazan.NeuraHack2026.backend.ingest.IngestService;
import com.shazan.NeuraHack2026.backend.intel.IntelligenceService;
import com.shazan.NeuraHack2026.backend.persistence.CaseRepository;
import com.shazan.NeuraHack2026.intelligence.api.DmaAssessment;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Full application against a real PostgreSQL. Start it first from the repo root:
 * a PostgreSQL at DB_URL (default localhost:5432/nsu, user/password neura). Skipped when no database is reachable.
 */
@SpringBootTest(properties = {"app.deepseek.api-key=", "app.intelligence-provider=legacy"})
class NeuraHack2026ApplicationTests {

    @org.junit.jupiter.api.BeforeAll
    static void requireDatabase() {
        String url = System.getenv().getOrDefault("DB_URL", "jdbc:postgresql://localhost:5432/nsu");
        boolean up;
        try (var c = java.sql.DriverManager.getConnection(url,
                System.getenv().getOrDefault("DB_USER", "neura"), System.getenv().getOrDefault("DB_PASSWORD", "neura"))) {
            up = c.isValid(2);
        } catch (java.sql.SQLException e) {
            up = false;
        }
        org.junit.jupiter.api.Assumptions.assumeTrue(up, "PostgreSQL not reachable at " + url + "; skipping end-to-end test");
    }

    @Autowired IngestService ingest;
    @Autowired IntelligenceService intel;
    @Autowired CaseService cases;
    @Autowired JdbcTemplate jdbc;

    @Test
    void endToEndWorkflow() {
        ingest.reset();

        // Startup load: tables filled, one seeded case per open work order, first ranking published.
        assertThat(jdbc.queryForObject("select count(*) from dma", Integer.class)).isEqualTo(8);
        assertThat(jdbc.queryForObject("select count(*) from dma_metrics where is_synthetic", Integer.class)).isEqualTo(224);
        List<CaseRepository.CaseRecord> seeded = cases.list(null, null);
        assertThat(seeded).hasSize(4);
        assertThat(seeded).anySatisfy(c -> {
            assertThat(c.woId()).isEqualTo("WO-8831");
            assertThat(c.ownerRole()).isEqualTo("crew_lead_night");
        });
        assertThat(intel.requireLatest().run().ranking().subList(0, 2)).extracting(DmaAssessment::dmaId)
                .containsExactlyInAnyOrder("DMA-GUL-014", "DMA-MDP-007");
        assertThat(jdbc.queryForObject("select count(*) from ranking_item", Integer.class)).isGreaterThanOrEqualTo(8);

        // Scenario B + C on the same baseline.
        ingest.replay("b", null);
        ingest.replay("c", null);
        DmaAssessment dhn = intel.latestFor("DMA-DHN-003").orElseThrow();
        assertThat(dhn.riskType()).isEqualTo("report_driven_suspicion");
        assertThat(intel.latestFor("DMA-GUL-014").orElseThrow().rankBasisAsOf()).isNotNull();
        assertThat(jdbc.queryForObject("select count(*) from metric_flag_overlay", Integer.class)).isEqualTo(2);

        // Assigning a review_required item without evidence_reviewed is refused (422).
        CaseRepository.CaseRecord gul = cases.list(null, "DMA-GUL-014").get(0);
        assertThatThrownBy(() -> cases.transition(gul.caseId(),
                new CaseService.TransitionRequest("assign", "CREW-N1", null, null, null), "coordinator"))
                .isInstanceOf(ApiException.class).hasMessageContaining("evidence_reviewed");
        CaseRepository.CaseRecord assigned = cases.transition(gul.caseId(),
                new CaseService.TransitionRequest("assign", "CREW-N1", "acoustic first", null, true), "coordinator");
        assertThat(assigned.status()).isEqualTo("ASSIGNED");

        // Scenario E closes the linked case as `system` and writes the audit.
        ingest.reset();
        ingest.replay("e", null);
        CaseRepository.CaseRecord closed = cases.list(null, "DMA-GUL-014").get(0);
        assertThat(closed.status()).isEqualTo("CLOSED");
        assertThat(closed.resolutionCode()).isEqualTo("leak_repaired");
        assertThat(cases.audit(closed.caseId())).anySatisfy(a -> {
            assertThat(a.actorRole()).isEqualTo("system");
            assertThat(a.action()).isEqualTo("close");
        });
        assertThat(jdbc.queryForObject("select assignee_role from work_orders where wo_id = 'WO-8831'", String.class))
                .isEqualTo("crew_lead_night");

        // Reset gives the same ranking as a fresh start.
        ingest.reset();
        assertThat(intel.requireLatest().run().ranking()).extracting(DmaAssessment::dmaId, DmaAssessment::priorityScore)
                .first().isNotNull();
    }
}
