package com.shazan.NeuraHack2026.intelligence;

import com.shazan.NeuraHack2026.intelligence.data.Records.Landmark;
import com.shazan.NeuraHack2026.intelligence.role.EvalContext;
import com.shazan.NeuraHack2026.intelligence.role.RoleResult;
import com.shazan.NeuraHack2026.intelligence.role.reports.AnalyzedReport;
import com.shazan.NeuraHack2026.intelligence.role.reports.ReportsAnalyzer;
import com.shazan.NeuraHack2026.intelligence.role.reports.ReportsRole;
import com.shazan.NeuraHack2026.intelligence.role.reports.TextNormalizer;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;

/** Section 10: reports module results from the prototype. */
class ReportsRoleTest {

    private final TestData td = new TestData().replay("b");
    private final ReportsRole role = new ReportsRole(td.props.getReports());
    private final EvalContext ctx = td.ctx("2025-12-01T18:00:00Z");

    private Map<String, AnalyzedReport> analysed() {
        return role.analysis(ctx.data()).reports().stream()
                .collect(Collectors.toMap(AnalyzedReport::reportId, Function.identity()));
    }

    @Test
    void scenarioBGivesTwoDistinctThemes() {
        List<ReportsAnalyzer.Theme> dhn = role.analysis(ctx.data()).themes().stream()
                .filter(t -> "DMA-DHN-003".equals(t.dmaId()) && t.lastTs().isAfter(Instant.parse("2025-12-01T00:00:00Z")))
                .toList();
        assertThat(dhn).hasSize(2);
        assertThat(dhn).anySatisfy(t -> {
            assertThat(t.label()).isEqualTo("no water");
            assertThat(t.members()).hasSize(8);
        });
        assertThat(dhn).anySatisfy(t -> {
            assertThat(t.label()).isEqualTo("low pressure");
            assertThat(t.members()).extracting(AnalyzedReport::reportId).containsExactlyInAnyOrder("RPT-B-0004", "RPT-B-0007");
        });

        Map<String, AnalyzedReport> a = analysed();
        long given = a.values().stream().filter(r -> r.reportId().startsWith("RPT-B") && "given".equals(r.linkMethod())).count();
        long similar = a.values().stream().filter(r -> r.reportId().startsWith("RPT-B") && "similarity".equals(r.linkMethod())).count();
        assertThat(given).isEqualTo(4);
        assertThat(similar).isEqualTo(4);
        // English <-> Bangla pair linked by similarity
        assertThat(a.get("RPT-B-0009").rootId()).isEqualTo("RPT-B-0001");
        assertThat(a.get("RPT-B-0009").linkMethod()).isEqualTo("similarity");
    }

    @Test
    void reportsWithoutHintResolveThroughGazetteer() {
        Map<String, AnalyzedReport> a = analysed();
        for (String id : List.of("RPT-B-0005", "RPT-B-0007", "RPT-B-0009")) {
            assertThat(a.get(id).dmaId()).as(id).isEqualTo("DMA-DHN-003");
            assertThat(a.get(id).resolutionMethod()).isEqualTo("landmark");
        }
    }

    @Test
    void languageLabelsAreFixed() {
        Map<String, AnalyzedReport> a = analysed();
        assertThat(a.get("RPT-1010").languageDetected()).isEqualTo("banglish");
        assertThat(a.get("RPT-1020").languageDetected()).isEqualTo("banglish");
        assertThat(a.get("RPT-1003").languageDetected()).isEqualTo("bn");
        assertThat(a.get("RPT-1003").languageOriginal()).isEqualTo("mixed");
        assertThat(a.get("RPT-1002").languageDetected()).isEqualTo("en");
    }

    @Test
    void englishReportLinksToBanglaOriginal() {
        AnalyzedReport r = analysed().get("RPT-1002");
        assertThat(r.rootId()).isEqualTo("RPT-1001");
        assertThat(r.linkMethod()).isEqualTo("similarity");
        assertThat(r.similarity()).isGreaterThanOrEqualTo(0.6); // prototype: 0.63
    }

    @Test
    void scenarioBScoreIsHighButSocialBurstIsWeightedDown() {
        RoleResult dhn = role.evaluate("DMA-DHN-003", ctx);
        assertThat(dhn.detail("distinct_themes")).isEqualTo(2);
        assertThat(dhn.detail("total_reports")).isEqualTo(10);
        assertThat(dhn.detail("viral_burst")).isEqualTo(true);
        assertThat(dhn.score()).isBetween(50.0, 60.0); // (1.2 + 1.1) x 25 = 57.5

        RoleResult gul = role.evaluate("DMA-GUL-014", ctx);
        assertThat(gul.detail("distinct_themes")).isEqualTo(1);
        assertThat(gul.detail("total_reports")).isEqualTo(3);
        assertThat(gul.score()).isEqualTo(30.0);
    }

    @Test
    void bareMirpurIsNeverGuessed() {
        List<Landmark> lms = ctx.data().landmarks();
        TextNormalizer n = new TextNormalizer(lms);
        TextNormalizer.Normalized text = n.normalize("Mirpur e pani nai");
        assertThat(text.landmarkIds()).isEmpty();
        assertThat(n.ambiguousCandidates(text)).containsExactlyInAnyOrder("DMA-MDP-007", "DMA-MDP-019");
        assertThat(n.ambiguousCandidates(n.normalize("মিরপুরে পানি নেই"))).containsExactlyInAnyOrder("DMA-MDP-007", "DMA-MDP-019");
        assertThat(n.normalize("মিরপুর ১০ এ পানি নেই").landmarkIds()).containsExactly("LM-003");
    }
}
