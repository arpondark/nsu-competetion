package com.shazan.NeuraHack2026.intelligence.role.temporal;

import java.util.Arrays;
import java.util.List;

/** Median / MAD helpers with the scale floor from the spec. */
public final class RobustStats {

    private RobustStats() {
    }

    public static double median(List<Double> values) {
        if (values.isEmpty()) {
            return Double.NaN;
        }
        double[] a = values.stream().mapToDouble(Double::doubleValue).toArray();
        Arrays.sort(a);
        int n = a.length;
        return n % 2 == 1 ? a[n / 2] : (a[n / 2 - 1] + a[n / 2]) / 2.0;
    }

    public static double mad(List<Double> values, double median) {
        return median(values.stream().map(v -> Math.abs(v - median)).toList());
    }

    /** s = max(madScale x MAD, relFloor x |median|, absFloor) */
    public static double scale(List<Double> values, double median, double madScale, double relFloor, double absFloor) {
        return Math.max(Math.max(madScale * mad(values, median), relFloor * Math.abs(median)), absFloor);
    }
}
