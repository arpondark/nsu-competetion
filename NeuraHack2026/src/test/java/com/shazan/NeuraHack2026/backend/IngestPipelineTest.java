package com.shazan.NeuraHack2026.backend;

import com.shazan.NeuraHack2026.backend.ingest.FileIngestor;
import com.shazan.NeuraHack2026.backend.ingest.FileIngestor.FileResult;
import com.shazan.NeuraHack2026.backend.ingest.IngestReject;
import com.shazan.NeuraHack2026.intelligence.TestData;
import com.shazan.NeuraHack2026.intelligence.data.Records.WorkOrder;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** BACKEND.md section 20, ingest checklist. */
class IngestPipelineTest {

    @Test
    void invalidIngestGivesExactlyTheSixReasonCodes() throws Exception {
        TestData td = new TestData();
        int before = td.store.metricRows(false).size();
        byte[] bytes = Files.readAllBytes(TestData.dataPack().resolve("samples/invalid_ingest.csv"));
        FileResult r = new FileIngestor().ingest("invalid_ingest.csv",
                FileIngestor.detectEntity("invalid_ingest.csv", bytes), bytes, "upload", td.store);
        assertThat(r.accepted()).isZero();
        assertThat(r.rejects()).extracting(IngestReject::reasonCode).containsExactly(
                "SCHEMA_MINIMUM", "SCHEMA_FORMAT", "UNKNOWN_DMA", "SCHEMA_ENUM", "SCHEMA_TYPE", "EMPTY_ID");
        assertThat(r.rejects()).extracting(IngestReject::rowNumber).containsExactly(1, 2, 3, 4, 5, 6);
        assertThat(td.store.metricRows(false)).hasSize(before);
    }

    @Test
    void samplesLoadWithoutRejectsAndFormatIsCleaned() {
        TestData td = new TestData();
        assertThat(td.store.counts()).containsEntry("dmas", 8).containsEntry("metric_rows", 17)
                .containsEntry("synthetic_rows", 224).containsEntry("reports", 5);
        WorkOrder wo = td.store.workOrder("WO-9100").orElseThrow();
        assertThat(wo.assigneeRole()).isNull(); // "null" string cleaned
        assertThat(td.store.reports()).anyMatch(r -> r.text().contains("বেড়িবাধে")); // Bangla intact
        assertThat(td.store.boundaries()).containsKeys("DMA-GUL-014", "DMA-MDP-007");
    }

    @Test
    void replayingTwiceChangesNothing() {
        TestData once = new TestData().replay("b", "d");
        TestData twice = new TestData().replay("b", "d", "b", "d");
        assertThat(twice.store.counts()).isEqualTo(once.store.counts());
        assertThat(twice.store.raw()).isEqualTo(once.store.raw());
    }

    @Test
    void scenarioCWritesOverlaysAndFeedsButNoMetricRows() {
        TestData td = new TestData();
        int rows = td.store.metricRows(false).size();
        td.replay("c");
        assertThat(td.store.metricRows(false)).hasSize(rows);
        assertThat(td.store.flagOverlays()).hasSize(2);
        assertThat(td.store.sensorFeeds()).hasSize(3);
        assertThat(td.store.systemFlags()).containsEntry("global_ingest_status", "degraded");
    }

    @Test
    void scenarioEKeepsAssigneeRole() {
        TestData td = new TestData();
        List<FileResult> r = td.replayer.replay(com.shazan.NeuraHack2026.backend.store.ScenarioReplayer.Scenario.E,
                TestData.dataPack(), td.store);
        WorkOrder wo = td.store.workOrder("WO-8831").orElseThrow();
        assertThat(wo.status()).isEqualTo("closed");
        assertThat(wo.assigneeRole()).isEqualTo("crew_lead_night");
        assertThat(wo.resolutionCode()).isEqualTo("leak_repaired");
        assertThat(r.get(0).workOrderChanges()).singleElement()
                .satisfies(c -> assertThat(c.fromStatus()).isEqualTo("open"));
    }

    @Test
    void unknownFilesAreRejected() {
        TestData td = new TestData();
        FileResult r = new FileIngestor().ingest("notes.txt", FileIngestor.detectEntity("notes.txt", new byte[0]),
                new byte[0], "upload", td.store);
        assertThat(r.rejects()).extracting(IngestReject::reasonCode).containsExactly("UNKNOWN_ENTITY");
    }
}
