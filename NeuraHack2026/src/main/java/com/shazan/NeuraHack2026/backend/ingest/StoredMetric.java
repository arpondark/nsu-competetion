package com.shazan.NeuraHack2026.backend.ingest;

import com.shazan.NeuraHack2026.intelligence.data.Records.MetricRow;

/**
 * A metric row as stored by the backend. The ground-truth tag is kept for team validation only and
 * is stripped before data reaches the intelligence engine.
 */
public record StoredMetric(MetricRow row, String groundTruthTag) {
}
