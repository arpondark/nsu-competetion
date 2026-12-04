package com.shazan.NeuraHack2026.intelligence.explain;

import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.Locale;

/** Number and time formatting shared by evidence and explanation text, so both always match. */
public final class Fmt {

    private static final DateTimeFormatter HHMM = DateTimeFormatter.ofPattern("HH:mm'Z'").withZone(ZoneOffset.UTC);
    private static final DateTimeFormatter DAY_HHMM = DateTimeFormatter.ofPattern("d MMM HH:mm'Z'", Locale.ENGLISH)
            .withZone(ZoneOffset.UTC);

    private Fmt() {
    }

    /** One decimal place, trailing ".0" removed. */
    public static String num(double v) {
        double r = round1(v);
        if (r == Math.rint(r)) {
            return String.valueOf((long) r);
        }
        return String.format(Locale.ROOT, "%.1f", r);
    }

    public static String signedPct(double pct) {
        long p = Math.round(pct);
        return (p >= 0 ? "+" : "") + p + "%";
    }

    public static double round1(double v) {
        return Math.round(v * 10.0) / 10.0;
    }

    public static double round2(double v) {
        return Math.round(v * 100.0) / 100.0;
    }

    public static String hhmm(Instant t) {
        return HHMM.format(t);
    }

    public static String dayTime(Instant t) {
        return DAY_HHMM.format(t);
    }
}
