package com.shazan.NeuraHack2026.backend;

import com.shazan.NeuraHack2026.backend.api.AdminController;
import com.shazan.NeuraHack2026.backend.cases.CaseService;
import com.shazan.NeuraHack2026.backend.explain.ExplanationService;
import com.shazan.NeuraHack2026.backend.intel.PythonCheckpointRepository;
import com.shazan.NeuraHack2026.backend.ingest.IngestService;
import com.shazan.NeuraHack2026.backend.intel.IntelligenceService;
import com.shazan.NeuraHack2026.backend.persistence.CaseRepository;
import com.shazan.NeuraHack2026.intelligence.api.DmaAssessment;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import tools.jackson.databind.JsonNode;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

@EnabledIfEnvironmentVariable(named = "PYTHON_INTEGRATION_TEST", matches = "1")
@SpringBootTest(properties = {"app.intelligence-provider=python", "app.deepseek.api-key="})
class PythonIntegrationTest {
    private static final String GUL = "DMA-GUL-014";
    private static final String MDP = "DMA-MDP-007";
    private static final String DHN = "DMA-DHN-003";

    @Autowired IngestService ingest;
    @Autowired IntelligenceService intel;
    @Autowired AdminController admin;
    @Autowired ExplanationService explanations;
    @Autowired CaseRepository cases;
    @Autowired JdbcTemplate jdbc;
    @Autowired CaseService caseWorkflow;
    @Autowired PythonCheckpointRepository checkpoints;

    @Test
    void baselineCombinedBothOrdersAndCheckpointRestore() {
        ingest.reset();
        String firstTimeline = timeline();
        List<DmaAssessment> base = intel.requireLatest().run().ranking();
        assertThat(base).hasSize(8);
        assertThat(base.subList(0, 2)).extracting(DmaAssessment::dmaId).containsExactly(GUL, MDP);
        assertThat(base.get(0).priorityScore()).isCloseTo(73.46, within(0.01));
        assertThat(base.get(1).priorityScore()).isCloseTo(71.40, within(0.01));
        assertThat(base.get(0).confidence()).isNull();
        assertThat(base.get(0).pythonAssessment().path("priority_components")
                .path("intelligence_urgency").path("weight").asDouble()).isEqualTo(0.55);
        assertThat(explanations.status().get("enabled")).isEqualTo(false);
        assertThat(explanations.explain(GUL, "en").get("kind")).isEqualTo("template");

        ingest.replay("b", null);
        assertThat(assessment(DHN).rank()).isEqualTo(3);
        assertThat(action(DHN)).isEqualTo("verify_reported_service");
        ingest.replay("c", null);
        List<JsonNode> combined = queue();
        assertThat(assessment(GUL).priorityScore()).isCloseTo(67.86, within(0.01));
        assertThat(assessment(MDP).priorityScore()).isCloseTo(64.29, within(0.01));
        assertThat(assessment(DHN).priorityScore()).isCloseTo(54.52, within(0.01));
        assertThat(row(DHN).path("service_concern_score").asDouble()).isCloseTo(71.93, within(0.01));
        assertThat(row(DHN).path("physical_loss_score").asDouble()).isZero();
        assertHistory();
        assertThat(jdbc.queryForObject("""
                select count(*) from python_checkpoint where timeline_id = ?::uuid
                and replay_at = '2025-12-01T17:59:59Z'
                and assessments->'by_dma'->'DMA-GUL-014'->'temporal' is not null
                """, Integer.class, firstTimeline)).isEqualTo(1);
        ingest.onStartup(); // Reconstruct the in-memory state from PostgreSQL after discarding its current contents.
        assertThat(timeline()).isEqualTo(firstTimeline);
        assertThat(queue()).isEqualTo(combined);
        var id = UUID.fromString(firstTimeline);
        var now = Instant.parse("2025-12-01T18:00:00Z");
        JsonNode previous = checkpoints.atOrBefore(id, now);
        long staleRevision = checkpoints.reserveRevision();
        assertThat(checkpoints.save(id, now, checkpoints.reserveRevision(), previous)).isTrue();
        assertThat(checkpoints.save(id, now, staleRevision, previous)).isFalse();

        ingest.reset();
        assertThat(timeline()).isNotEqualTo(firstTimeline);
        ingest.replay("c", null);
        assertHistory();
        ingest.replay("b", null);
        assertThat(queue()).isEqualTo(combined);
        ingest.replay("b", null);
        ingest.replay("c", null);
        assertThat(queue()).isEqualTo(combined);
        assertThat(jdbc.queryForObject("select count(*) from metric_flag_overlay", Integer.class)).isEqualTo(2);
    }

    @Test
    void billingCombinedStressClosureAndUploadedMeasurements() {
        ingest.reset();
        ingest.replay("a", null);
        assertThat(action("DMA-JTR-002")).isEqualTo("meter_billing_review");

        ingest.reset();
        ingest.replay("d", null);
        assertThat(action(MDP)).isEqualTo("combined_demand_loss_investigation");

        ingest.reset();
        var original = cases.list(null, GUL).getFirst();
        caseWorkflow.transition(original.caseId(),
                new CaseService.TransitionRequest("assign", "CREW-N1", null, null, true), "coordinator");
        JsonNode candidates = row(GUL).path("crew_eligibility").path("candidates");
        assertThat(candidates.valueStream().filter(candidate -> "CREW-N1".equals(candidate.path("crew_id").asString()))
                .findFirst().orElseThrow().path("known_committed_jobs").asInt()).isEqualTo(1);
        ingest.replay("e", null);
        var closed = cases.list(null, GUL).getFirst();
        assertThat(closed.status()).isEqualTo("CLOSED");
        assertThat(closed.ownerRole()).isEqualTo(original.ownerRole());
        assertThat(jdbc.queryForObject("select assignee_role from work_orders where wo_id='WO-8831'", String.class))
                .isEqualTo("crew_lead_night");
        assertThat(intel.requireLatest().pythonResult().path("source_health").path("by_dma").path(GUL)
                .path("temporal").path("observed_at").asString()).isEqualTo("2025-12-02T00:00:00Z");
        long audits = cases.audit(closed.caseId()).size();
        ingest.replay("e", null);
        assertThat(cases.audit(closed.caseId())).hasSize((int) audits);

        ingest.reset();
        String csv = """
                dma_id,ts,metered_consumption_kl,night_flow_kl_h,inflow_kl,data_quality_flags,ground_truth_tag
                DMA-DHN-003,2025-12-01T17:00:00Z,681,15,,ok,offline-only
                """;
        ingest.upload(List.of(new MockMultipartFile("files", "dma_metrics_uploaded.csv", "text/csv",
                csv.getBytes(StandardCharsets.UTF_8))));
        assertThat(intel.requireLatest().pythonResult().path("source_health").path("by_dma").path(DHN)
                .path("temporal").path("observed_at").asString()).isEqualTo("2025-12-01T17:00:00Z");
        assertThat(row(DHN).toString()).doesNotContain("offline-only");
    }

    @Test
    void adminControlsUsePythonFailurePaths() {
        ingest.reset();
        admin.toggleRole("reports", "disable");
        try {
            var failed = intel.requireLatest();
            assertThat(failed.pythonResult().path("engine_status").asString()).isEqualTo("degraded");
            assertThat(failed.pythonResult().path("failed_roles").get(0).path("role").asString()).isEqualTo("citizen");
            assertThat(failed.run().ranking()).hasSize(8);
        } finally {
            admin.toggleRole("reports", "enable");
        }
        admin.failNext();
        admin.run();
        assertThat(intel.requireLatest().fallbackUsed()).isTrue();
        assertThat(intel.requireLatest().run().ranking()).allMatch(DmaAssessment::reviewRequired);
        admin.run();
        assertThat(intel.requireLatest().fallbackUsed()).isFalse();
    }

    private void assertHistory() {
        assertThat(row(GUL).path("historical_evidence").size()).isPositive();
        assertThat(row(GUL).path("physical_loss_score").isNull()).isTrue();
        assertThat(assessment(GUL).scores().get("water_anomaly")).isNull();
        assertThat(assessment(MDP).scores().get("hydraulic")).isNull();
        assertThat(assessment(GUL).rankBasisAsOf().toString()).isEqualTo("2025-12-01T00:00:00Z");
    }

    private String timeline() {
        return intel.requireLatest().pythonResult().path("timeline_id").asString();
    }

    private List<JsonNode> queue() {
        return intel.requireLatest().run().ranking().stream().map(DmaAssessment::pythonAssessment).toList();
    }

    private DmaAssessment assessment(String dma) {
        return intel.latestFor(dma).orElseThrow();
    }

    private JsonNode row(String dma) {
        return assessment(dma).pythonAssessment();
    }

    private String action(String dma) {
        return row(dma).path("recommended_action").path("code").asString();
    }
}
