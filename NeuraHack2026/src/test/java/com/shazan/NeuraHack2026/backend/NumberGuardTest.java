package com.shazan.NeuraHack2026.backend;

import com.shazan.NeuraHack2026.backend.explain.NumberGuard;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class NumberGuardTest {

    private final List<String> evidence = List.of("Night flow 21.5 kL/h, +17% vs 28-day median 18.4 (z 5.5)",
            "Apparent loss 72 kL/day vs baseline about 35");

    @Test
    void acceptsTextThatOnlyReusesEvidenceNumbers() {
        assertThat(NumberGuard.check("Night flow is 21.5 kL/h, 17% above the median of 18.4; loss 72 vs 35.", evidence).ok())
                .isTrue();
        assertThat(NumberGuard.check("রাতের প্রবাহ ২১.৫ kL/h, মধ্যমা ১৮.৪", evidence).ok()).isTrue();
    }

    @Test
    void rejectsInventedNumbersIncludingBanglaDigits() {
        assertThat(NumberGuard.check("Night flow rose by 25%.", evidence).ok()).isFalse();
        assertThat(NumberGuard.check("ক্ষতি ৯৯ kL", evidence).ok()).isFalse();
    }

    @Test
    void rejectsBannedWording() {
        assertThat(NumberGuard.check("This is a confirmed leak.", evidence).ok()).isFalse();
        assertThat(NumberGuard.check("Possible theft near 72.", evidence).ok()).isFalse();
    }
}
