package com.shazan.NeuraHack2026.intelligence;

import com.shazan.NeuraHack2026.intelligence.api.DmaAssessment;
import com.shazan.NeuraHack2026.intelligence.explain.ExplanationTemplates;
import com.shazan.NeuraHack2026.intelligence.fusion.FusionEngine;
import com.shazan.NeuraHack2026.intelligence.orchestrator.IntelligenceOrchestrator;
import com.shazan.NeuraHack2026.intelligence.orchestrator.RoleToggles;
import com.shazan.NeuraHack2026.intelligence.orchestrator.RunResult;
import com.shazan.NeuraHack2026.intelligence.role.Evidence;
import com.shazan.NeuraHack2026.intelligence.role.Role;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/** Section 10, "to verify once fusion and ranking are built". */
class FusionRankingTest {

    private static final String BASE_NOW = "2025-12-01T18:00:00Z";

    private static DmaAssessment dma(RunResult r, String id) {
        return r.forDma(id).orElseThrow();
    }

    @Test
    void baselineTopTwoAreGulAndMdpAndNightCrewUsedAtMostTwice() {
        RunResult r = new TestData().run(BASE_NOW);
        assertThat(r.ranking()).hasSize(8);
        assertThat(r.ranking().subList(0, 2)).extracting(DmaAssessment::dmaId)
                .containsExactlyInAnyOrder("DMA-GUL-014", "DMA-MDP-007");
        long n1 = r.ranking().stream().filter(a -> a.crewSuggestion() != null && "CREW-N1".equals(a.crewSuggestion().crewId())).count();
        assertThat(n1).isBetween(1L, 2L);
        assertThat(dma(r, "DMA-GUL-014").riskType()).isEqualTo("suspected_leak");
        assertThat(dma(r, "DMA-GUL-014").confidenceLevel()).isEqualTo("high");
        assertThat(r.ranking()).extracting(DmaAssessment::rank).containsExactly(1, 2, 3, 4, 5, 6, 7, 8);
    }

    @Test
    void scenarioB_reportDrivenSuspicionForDhn() {
        RunResult r = new TestData().replay("b").run(BASE_NOW);
        DmaAssessment dhn = dma(r, "DMA-DHN-003");
        assertThat(dhn.riskType()).isEqualTo("report_driven_suspicion");
        assertThat(dhn.reviewRequired()).isTrue();
        assertThat(dhn.confidence()).isLessThanOrEqualTo(0.6);
        assertThat(dhn.recommendedAction()).containsIgnoringCase("verification").containsIgnoringCase("no excavation");
    }

    @Test
    void scenarioC_confidenceDropsForStaleAndOfflineFeeds() {
        RunResult base = new TestData().run(BASE_NOW);
        RunResult c = new TestData().replay("c").run(BASE_NOW);
        for (String id : List.of("DMA-GUL-014", "DMA-MDP-007")) {
            assertThat(dma(c, id).confidence()).as(id).isLessThan(dma(base, id).confidence());
            assertThat(dma(c, id).rankBasisAsOf()).as(id).isNotNull();
            assertThat(dma(c, id).reviewRequired()).isTrue();
        }
        assertThat(dma(c, "DMA-GUL-014").roles().get(Role.HYDRAULIC).get("status")).isEqualTo("DEGRADED");
        assertThat(dma(c, "DMA-MDP-007").roles().get(Role.HYDRAULIC).get("status")).isEqualTo("UNAVAILABLE");
        assertThat(dma(c, "DMA-DHN-003").roles().get(Role.HYDRAULIC).get("status")).isEqualTo("OK");
        assertThat(dma(c, "DMA-DHN-003").confidence()).isEqualTo(dma(base, "DMA-DHN-003").confidence());
        assertThat(dma(c, "DMA-GUL-014").rankBasisAsOf()).hasToString("2025-12-01T14:32:00Z");
        assertThat(dma(c, "DMA-GUL-014").dataFreshness().get("metrics_observed_at")).hasToString("2025-12-01T00:00:00Z");
    }

    @Test
    void scenarioA_billingIsDataArtifactWithLowPriority() {
        RunResult r = new TestData().replay("a").run("2025-12-02T06:00:00Z");
        DmaAssessment jtr = dma(r, "DMA-JTR-002");
        assertThat(jtr.riskType()).isEqualTo("data_artifact");
        assertThat(jtr.recommendedAction()).startsWith("Meter and billing data review");
        assertThat(jtr.scores().get("water_anomaly")).isZero();
        assertThat(jtr.rank()).isGreaterThan(2);
        assertThat(jtr.crewTypeNeeded()).isEqualTo("meter_audit");
    }

    @Test
    void scenarioD_leakWithDemandHasBothCausesInEvidence() {
        RunResult r = new TestData().replay("d").run("2025-12-03T06:00:00Z");
        DmaAssessment mdp = dma(r, "DMA-MDP-007");
        assertThat(mdp.riskType()).isEqualTo("suspected_leak_with_demand");
        assertThat(mdp.evidence()).extracting(Evidence::code).contains("NIGHT_FLOW_UP", "DEMAND_SURGE");
    }

    @Test
    void scenarioE_afterClosureGulDropsInRank() {
        RunResult base = new TestData().run(BASE_NOW);
        RunResult e = new TestData().replay("e").run("2025-12-02T00:00:00Z");
        DmaAssessment gul = dma(e, "DMA-GUL-014");
        assertThat(gul.roles().get(Role.TEMPORAL).get("pattern")).isIn("normal", "unusual_pattern");
        // GUL vs MDP order on the baseline is a near tie (open team decision), so check the drop in priority.
        assertThat(gul.rank()).isGreaterThanOrEqualTo(dma(base, "DMA-GUL-014").rank());
        assertThat(gul.priorityScore()).isLessThan(dma(base, "DMA-GUL-014").priorityScore() - 15);
        assertThat(gul.riskType()).isNotIn("suspected_leak", "suspected_leak_with_demand");
        assertThat(gul.scores().get("urgency")).isZero();
    }

    @ParameterizedTest
    @ValueSource(strings = {Role.TEMPORAL, Role.HYDRAULIC, Role.REPORTS})
    void disabledRoleStillRanksWithCaveatAndLowerConfidence(String role) {
        RunResult base = new TestData().run(BASE_NOW);
        RoleToggles toggles = new RoleToggles();
        toggles.set(role, false);
        RunResult r = new TestData().run(BASE_NOW, toggles);
        assertThat(r.ranking()).hasSize(8);
        for (DmaAssessment a : r.ranking()) {
            assertThat(a.caveats()).anyMatch(c -> c.startsWith("gap: " + role));
            assertThat(a.reviewRequired()).isTrue();
            assertThat(a.confidence()).isLessThanOrEqualTo(dma(base, a.dmaId()).confidence());
            if (role.equals(Role.TEMPORAL)) {
                assertThat(a.riskType()).doesNotContain("suspected_leak");
            }
        }
    }

    @Test
    void fusionFailureUsesFallbackForEveryDma() {
        TestData td = new TestData();
        FusionEngine broken = new FusionEngine(td.props) {
            @Override
            public DmaAssessment fuse(String dmaId, com.shazan.NeuraHack2026.intelligence.role.EvalContext ctx,
                                      Map<String, com.shazan.NeuraHack2026.intelligence.role.RoleResult> roles,
                                      com.shazan.NeuraHack2026.intelligence.score.ScoreResult impact,
                                      com.shazan.NeuraHack2026.intelligence.score.ScoreResult urgency) {
                throw new IllegalStateException("forced");
            }
        };
        RunResult r = IntelligenceOrchestrator.create(td.props, new RoleToggles(), broken).run(td.snapshot(BASE_NOW));
        assertThat(r.ranking()).hasSize(8).allSatisfy(a -> {
            assertThat(a.fallbackUsed()).isTrue();
            assertThat(a.reviewRequired()).isTrue();
            assertThat(a.riskType()).isEqualTo("unclassified");
        });
    }

    @Test
    void scenariosBAndCTogetherKeepBothBehaviours() {
        RunResult base = new TestData().run(BASE_NOW);
        RunResult bc = new TestData().replay("b", "c").run(BASE_NOW);
        assertThat(dma(bc, "DMA-DHN-003").riskType()).isEqualTo("report_driven_suspicion");
        assertThat(dma(bc, "DMA-GUL-014").confidence()).isLessThan(dma(base, "DMA-GUL-014").confidence());
        assertThat(dma(bc, "DMA-MDP-007").roles().get(Role.HYDRAULIC).get("status")).isEqualTo("UNAVAILABLE");
    }

    @Test
    void explanationNumbersAllComeFromEvidenceAndWordingIsSoft() {
        Pattern digits = Pattern.compile("\\d+");
        for (String[] sc : new String[][]{{}, {"b"}, {"c"}, {"a"}, {"d"}, {"e"}, {"b", "c"}}) {
            RunResult r = new TestData().replay(sc).run(sc.length == 1 && sc[0].equals("d") ? "2025-12-03T06:00:00Z" : BASE_NOW);
            for (DmaAssessment a : r.ranking()) {
                Set<String> evidenceNumbers = new HashSet<>();
                a.evidence().forEach(e -> {
                    Matcher m = digits.matcher(e.text());
                    while (m.find()) {
                        evidenceNumbers.add(m.group());
                    }
                });
                for (String lang : List.of("en", "bn")) {
                    String text = a.explanation().get(lang);
                    Matcher m = digits.matcher(text);
                    while (m.find()) {
                        assertThat(evidenceNumbers).as(a.dmaId() + " " + lang + ": " + text).contains(m.group());
                    }
                    for (String banned : ExplanationTemplates.BANNED_WORDS) {
                        assertThat(text.toLowerCase()).doesNotContain(banned);
                    }
                }
                a.evidence().forEach(e -> ExplanationTemplates.BANNED_WORDS
                        .forEach(b -> assertThat(e.text().toLowerCase()).doesNotContain(b)));
            }
        }
    }
}
