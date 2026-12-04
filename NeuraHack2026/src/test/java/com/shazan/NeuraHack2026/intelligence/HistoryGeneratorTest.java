package com.shazan.NeuraHack2026.intelligence;

import com.shazan.NeuraHack2026.intelligence.data.Records.MetricRow;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;

class HistoryGeneratorTest {

    @Test
    void generates28SyntheticRowsPerDmaBeforeTheFirstRealRow() {
        TestData td = new TestData();
        List<MetricRow> rows = td.store.raw().metrics().stream().filter(MetricRow::synthetic).toList();
        Map<String, List<MetricRow>> byDma = rows.stream().collect(Collectors.groupingBy(MetricRow::dmaId));
        assertThat(byDma).hasSize(8);
        byDma.values().forEach(l -> assertThat(l).hasSize(28));

        List<MetricRow> gul = byDma.get("DMA-GUL-014");
        assertThat(gul.stream().map(MetricRow::ts).min(Instant::compareTo)).contains(Instant.parse("2025-10-31T00:00:00Z"));
        assertThat(gul.stream().map(MetricRow::ts).max(Instant::compareTo)).contains(Instant.parse("2025-11-27T00:00:00Z"));
        List<MetricRow> utt = byDma.get("DMA-UTT-011");
        assertThat(utt.stream().map(MetricRow::ts).min(Instant::compareTo)).contains(Instant.parse("2025-11-03T00:00:00Z"));

        for (MetricRow r : rows) {
            assertThat(r.nightFlowKlH()).isLessThan(r.inflowKl() / 24.0);
            assertThat(r.dataQualityFlags()).containsExactly("ok");
            assertThat(r.source()).isEqualTo("generated");
        }
    }

    @Test
    void sameSeedGivesIdenticalRowsAndOriginalsAreUntouched() {
        TestData a = new TestData();
        TestData b = new TestData();
        assertThat(a.store.metricRows(true)).isEqualTo(b.store.metricRows(true));
        List<MetricRow> real = a.store.metricRows(false);
        assertThat(real).hasSize(17).noneMatch(MetricRow::synthetic);
        assertThat(real.stream().filter(r -> r.dmaId().equals("DMA-GUL-014") && r.ts().equals(Instant.parse("2025-12-01T00:00:00Z"))))
                .singleElement().satisfies(r -> {
                    assertThat(r.nightFlowKlH()).isEqualTo(21.5);
                    assertThat(r.inflowKl()).isEqualTo(778.0);
                });
    }
}
