package com.shazan.NeuraHack2026.intelligence;

import com.shazan.NeuraHack2026.intelligence.role.EvalContext;
import com.shazan.NeuraHack2026.intelligence.role.RoleResult;
import com.shazan.NeuraHack2026.intelligence.role.RoleStatus;
import com.shazan.NeuraHack2026.intelligence.role.temporal.TemporalRole;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** Section 10, first table: the temporal cases that passed in the Python prototype. */
class TemporalRoleTest {

    private final TestData td = new TestData().replay("a", "d", "holdout");
    private final TemporalRole role = new TemporalRole(td.props.getTemporal());

    private RoleResult at(String dma, String day) {
        // Evaluate at the end of that day so the day's row is the current one.
        return role.evaluate(dma, td.ctx(day + "T23:00:00Z"));
    }

    @ParameterizedTest(name = "{0} {1} -> {2}")
    @CsvSource({
            "DMA-GUL-014, 2025-12-01, suspected_leak",
            "DMA-GUL-014, 2025-11-29, unusual_pattern",
            "DMA-GUL-014, 2025-11-30, unusual_pattern",
            "DMA-MDP-007, 2025-11-30, suspected_leak",
            "DMA-MDP-007, 2025-12-01, suspected_leak",
            "DMA-MDP-007, 2025-12-02, suspected_leak",
            "DMA-MDP-007, 2025-11-29, demand_surge",
            "DMA-MDP-007, 2025-12-03, suspected_leak+demand_surge",
            "DMA-DHN-003, 2025-11-30, billing_artifact",
            "DMA-JTR-002, 2025-12-02, billing_artifact",
            "DMA-BRD-005, 2025-12-02, suspected_leak_nf_only",
            "DMA-UTT-011, 2025-12-02, normal",
    })
    void prototypeCases(String dma, String day, String expected) {
        assertThat(at(dma, day).pattern()).isEqualTo(expected);
    }

    @Test
    void leakOnsetNumbersMatchPrototype() {
        RoleResult r = at("DMA-GUL-014", "2025-12-01");
        assertThat((double) r.detail("nf_change_pct")).isBetween(16.0, 18.5);
        // Prototype z 6.3 (numpy RNG); Java's seeded RNG yields a slightly different synthetic median.
        assertThat((double) r.detail("nf_z")).isBetween(5.0, 7.5);
        assertThat(r.evidence()).anyMatch(e -> e.code().equals("NIGHT_FLOW_UP"));

        RoleResult mdp = at("DMA-MDP-007", "2025-12-01");
        assertThat((double) mdp.detail("nf_change_pct")).isBetween(50.0, 60.0);

        RoleResult billing = at("DMA-DHN-003", "2025-11-30");
        assertThat((double) billing.detail("apparent_loss_kl")).isEqualTo(-129.3);
        assertThat(billing.score()).isZero();
        assertThat((double) at("DMA-JTR-002", "2025-12-02").detail("apparent_loss_kl")).isEqualTo(-150.0);

        assertThat((double) at("DMA-BRD-005", "2025-12-02").detail("nf_change_pct")).isBetween(60.0, 75.0);
    }

    @Test
    void allOtherRealDmaDaysAreNormal() {
        List<String[]> others = List.of(
                new String[]{"DMA-GUL-014", "2025-11-28"}, new String[]{"DMA-DHN-003", "2025-11-28"},
                new String[]{"DMA-DHN-003", "2025-11-29"}, new String[]{"DMA-DHN-003", "2025-12-01"},
                new String[]{"DMA-MDP-007", "2025-11-28"}, new String[]{"DMA-JTR-002", "2025-12-01"},
                new String[]{"DMA-UTT-011", "2025-12-01"}, new String[]{"DMA-BRD-005", "2025-12-01"},
                new String[]{"DMA-MOT-012", "2025-12-01"}, new String[]{"DMA-MDP-019", "2025-12-01"});
        for (String[] o : others) {
            assertThat(at(o[0], o[1]).pattern()).as(o[0] + " " + o[1]).isEqualTo("normal");
        }
    }

    @Test
    void scenarioCFlagsMakeTheRoleDegradedButKeepValuesAndTimestamps() {
        TestData c = new TestData().replay("c");
        EvalContext ctx = c.ctx("2025-12-01T18:00:00Z");
        RoleResult gul = role.evaluate("DMA-GUL-014", ctx);
        assertThat(gul.status()).isEqualTo(RoleStatus.DEGRADED);
        assertThat(gul.pattern()).isEqualTo("suspected_leak");
        assertThat(gul.evidence()).anyMatch(e -> e.observedAt() != null && e.observedAt().toString().equals("2025-12-01T00:00:00Z"));
        assertThat(role.evaluate("DMA-DHN-003", ctx).status()).isEqualTo(RoleStatus.OK);
    }

    @Test
    void unavailableWithTooLittleBaseline() {
        TestData empty = new TestData();
        RoleResult r = role.evaluate("DMA-GUL-014", empty.ctx("2025-11-02T00:00:00Z"));
        assertThat(r.status()).isEqualTo(RoleStatus.UNAVAILABLE);
    }
}
