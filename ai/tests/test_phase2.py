import csv
import hashlib
import json
import math
import shutil
import subprocess
import sys
import tempfile
import unittest
from collections import Counter
from dataclasses import replace
from datetime import datetime, timedelta
from pathlib import Path

from ai.features import FeatureConfig, MetricObservation, calculate_features
from ai.generate_history import DAYS, DEFAULT_OUTPUT, PACK_DIR, ROOT, build_history

SAMPLES = PACK_DIR / "samples"
REPLAY_AT = datetime.fromisoformat("2025-12-01T18:00:00Z")


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def metric(row, *, source="starter", anchor_cutoff_at=None):
    """Test-side adapter for the normalized Python contract."""
    flags = row["data_quality_flags"]
    inflow = row.get("inflow_kl")
    return MetricObservation(
        dma_id=row["dma_id"],
        ts=datetime.fromisoformat(row["ts"]),
        metered_consumption_kl=float(row["metered_consumption_kl"]),
        night_flow_kl_h=float(row["night_flow_kl_h"]),
        data_quality_flags=tuple(flags.split("|") if isinstance(flags, str) else flags),
        inflow_kl=float(inflow) if inflow not in (None, "") else None,
        source=source,
        anchor_cutoff_at=anchor_cutoff_at,
    )


def files_digest(directory):
    return {
        path.relative_to(directory): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in directory.rglob("*")
        if path.is_file()
    }


class HistoryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.bundle = build_history()
        cls.records = cls.bundle["observations"]
        cls.starter = read_csv(SAMPLES / "dma_metrics.csv")

    def test_count_coverage_dates_and_unique_keys(self):
        dma_ids = {row["dma_id"] for row in read_csv(SAMPLES / "dma_master.csv")}
        self.assertEqual(len(self.starter), 17)
        self.assertEqual(len(dma_ids), 8)
        self.assertEqual(len(self.records), 224)
        self.assertEqual(Counter(row["dma_id"] for row in self.records), dict.fromkeys(dma_ids, DAYS))
        self.assertEqual(len({(row["dma_id"], row["ts"]) for row in self.starter + self.records}), 241)
        for dma_id in dma_ids:
            first = min(datetime.fromisoformat(row["ts"]) for row in self.starter if row["dma_id"] == dma_id)
            actual = [datetime.fromisoformat(row["ts"]) for row in self.records if row["dma_id"] == dma_id]
            self.assertEqual(actual, [first - timedelta(days=offset) for offset in range(DAYS, 0, -1)])

    def test_schema_and_physical_measurements(self):
        schema_path = PACK_DIR / "schemas" / "dma_metrics.schema.json"
        schema = json.loads(schema_path.read_text(encoding="utf-8"))
        for row in self.records:
            with self.subTest(dma=row["dma_id"], timestamp=row["ts"]):
                self.assertTrue(set(schema["required"]) <= row.keys() <= schema["properties"].keys())
                self.assertNotIn("ground_truth_tag", row)
                for name, value in row.items():
                    spec = schema["properties"][name]
                    if spec["type"] == "string":
                        self.assertIsInstance(value, str)
                    if spec.get("format") == "date-time":
                        stamp = datetime.fromisoformat(value)
                        self.assertEqual(stamp.utcoffset(), timedelta(0))
                        self.assertRegex(value, r"^\d{4}-\d{2}-\d{2}T00:00:00Z$")
                    if spec["type"] == "number":
                        self.assertIn(type(value), (float, int))
                        self.assertTrue(math.isfinite(value))
                        self.assertGreaterEqual(value, spec["minimum"])
                    if spec["type"] == "array":
                        self.assertIsInstance(value, list)
                        self.assertTrue(set(value) <= set(spec["items"]["enum"]))
                self.assertEqual(row["data_quality_flags"], ["estimated"])
                self.assertLess(row["night_flow_kl_h"], row["inflow_kl"] / 24)
                self.assertLessEqual(row["metered_consumption_kl"], row["inflow_kl"])

    def test_reproducibility_and_original_file_preservation(self):
        before = files_digest(PACK_DIR)
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "history.json"
            command = [sys.executable, "-B", "-m", "ai.generate_history", "--output", str(output)]
            subprocess.run(command, cwd=ROOT, check=True, capture_output=True)
            first_run = output.read_bytes()
            subprocess.run(command, cwd=ROOT, check=True, capture_output=True)
            self.assertEqual(output.read_bytes(), first_run)
            self.assertEqual(json.loads(first_run), self.bundle)
            # Git may check out the source CSVs with CRLF on Windows. Verify
            # both sets of hashes and compare the bundle with only those hashes restored.
            original = DEFAULT_OUTPUT.read_bytes().replace(b"\r\n", b"\n")
            original_hashes = json.loads(original)["provenance"]["input_sha256"]
            regenerated_hashes = self.bundle["provenance"]["input_sha256"]
            self.assertEqual(regenerated_hashes.keys(), original_hashes.keys())
            for name, digest in original_hashes.items():
                source = (PACK_DIR / name).read_bytes()
                self.assertEqual(regenerated_hashes[name], hashlib.sha256(source).hexdigest())
                self.assertEqual(digest, hashlib.sha256(source.replace(b"\r\n", b"\n")).hexdigest())
                first_run = first_run.replace(regenerated_hashes[name].encode(), digest.encode(), 1)
            self.assertEqual(original, first_run)
        self.assertEqual(files_digest(PACK_DIR), before)

    def test_generator_protects_original_folder(self):
        schema = PACK_DIR / "schemas" / "dma_metrics.schema.json"
        before = schema.read_bytes()
        result = subprocess.run(
            [sys.executable, "-B", "-m", "ai.generate_history", "--output", str(schema)],
            cwd=ROOT,
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.returncode, 2)
        self.assertIn("outside the original Data_Pack", result.stderr)
        self.assertEqual(schema.read_bytes(), before)

    def test_anchors_ignore_labels_and_do_not_read_other_fixtures(self):
        with tempfile.TemporaryDirectory() as directory:
            alternate = Path(directory)
            (alternate / "samples").mkdir()
            shutil.copyfile(SAMPLES / "dma_master.csv", alternate / "samples" / "dma_master.csv")
            rows = [dict(row, ground_truth_tag=f"arbitrary-{i}") for i, row in enumerate(self.starter)]
            with (alternate / "samples" / "dma_metrics.csv").open("w", encoding="utf-8", newline="") as stream:
                writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
                writer.writeheader()
                writer.writerows(rows)
            changed = build_history(alternate)
        self.assertEqual(changed["observations"], self.records)
        self.assertEqual(changed["provenance"]["per_dma"], self.bundle["provenance"]["per_dma"])
        anchors = self.bundle["provenance"]["per_dma"]
        self.assertEqual(anchors["DMA-GUL-014"]["anchor_timestamps"], ["2025-11-28T00:00:00Z"])
        self.assertEqual(anchors["DMA-MDP-007"]["anchor_timestamps"], ["2025-11-28T00:00:00Z"])
        self.assertEqual(
            anchors["DMA-DHN-003"]["anchor_timestamps"],
            ["2025-11-28T00:00:00Z", "2025-11-29T00:00:00Z"],
        )


class FeatureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.starter_rows = read_csv(SAMPLES / "dma_metrics.csv")
        cls.starter = [metric(row) for row in cls.starter_rows]
        bundle = build_history()
        by_dma = bundle["provenance"]["per_dma"]
        cls.generated = [
            metric(
                row,
                source="generated",
                anchor_cutoff_at=datetime.fromisoformat(by_dma[row["dma_id"]]["anchor_cutoff_at"]),
            )
            for row in bundle["observations"]
        ]
        cls.history = cls.starter + cls.generated

    def observation(self, dma, day):
        return next(row for row in self.starter if row.dma_id == dma and row.ts.date().isoformat() == day)

    def evaluate(self, row, history=None, config=FeatureConfig(), replay_at=REPLAY_AT):
        return calculate_features(row, self.history if history is None else history, replay_at=replay_at, config=config)

    def test_latest_examples_and_apparent_loss_calculation(self):
        gul = self.evaluate(self.observation("DMA-GUL-014", "2025-12-01"))
        mdp = self.evaluate(self.observation("DMA-MDP-007", "2025-12-01"))
        dhn = self.evaluate(self.observation("DMA-DHN-003", "2025-12-01"))
        self.assertEqual(gul.apparent_loss_kl, 72)
        self.assertAlmostEqual(gul.apparent_loss_pct, 100 * 72 / 778)
        self.assertEqual(gul.observation_age_seconds, 18 * 3600)
        self.assertEqual(gul.consecutive_rising_night_flow_steps, 3)
        self.assertEqual(mdp.apparent_loss_kl, 160)
        self.assertEqual(mdp.consecutive_elevated_night_flow_days, 2)
        self.assertEqual(dhn.apparent_loss_kl, 9.5)
        self.assertEqual(gul.night_flow_baseline.count, 28)
        self.assertEqual(gul.night_flow_baseline.generated_count, 25)
        self.assertIsNone(dhn.night_flow_day_over_day_pct)

    def test_billing_preserves_signed_values_and_excludes_them_from_baseline(self):
        current = self.observation("DMA-DHN-003", "2025-11-30")
        billing = self.evaluate(current)
        self.assertTrue(billing.billing_artifact)
        self.assertAlmostEqual(billing.apparent_loss_kl, -129.3)
        self.assertLess(billing.apparent_loss_pct, 0)
        self.assertIsNone(billing.night_flow_robust_z)
        self.assertIsNone(billing.apparent_loss_robust_z)
        self.assertIsNone(billing.demand_like_increase)
        after = self.observation("DMA-DHN-003", "2025-12-01")
        self.assertEqual(self.evaluate(after), self.evaluate(after, [row for row in self.history if row != current]))

    def test_future_daily_intraday_unavailable_and_scenario_rows_do_not_calibrate(self):
        current = self.observation("DMA-GUL-014", "2025-12-01")
        before = self.observation("DMA-GUL-014", "2025-11-29")
        extra = [
            replace(current, ts=current.ts + timedelta(hours=12), night_flow_kl_h=999),
            replace(current, ts=current.ts + timedelta(days=1), night_flow_kl_h=999),
            replace(current, ts=current.ts - timedelta(hours=12), night_flow_kl_h=999),
        ]
        self.assertEqual(self.evaluate(current), self.evaluate(current, self.history + extra))
        self.assertIsNone(self.evaluate(extra[1]))
        later_replay = current.ts + timedelta(days=2)
        self.assertEqual(
            self.evaluate(current, replay_at=later_replay),
            self.evaluate(current, self.history + extra, replay_at=later_replay),
        )
        late = replace(before, available_at=current.ts + timedelta(hours=1))
        alternative = [late if row == before else row for row in self.history]
        self.assertEqual(self.evaluate(current, alternative).night_flow_baseline.count, 27)
        scenario = replace(before, source="scenario")
        alternative = [scenario if row == before else row for row in self.history]
        self.assertEqual(self.evaluate(current, alternative).night_flow_baseline.count, 27)
        self.assertIsNone(self.evaluate(replace(current, available_at=REPLAY_AT + timedelta(hours=1))))

    def test_backfill_anchor_cannot_leak_into_earlier_or_own_day_baseline(self):
        dhn_early = self.observation("DMA-DHN-003", "2025-11-29")
        sparse_first = self.observation("DMA-UTT-011", "2025-12-01")
        self.assertEqual(self.evaluate(dhn_early).night_flow_baseline.generated_count, 0)
        self.assertEqual(self.evaluate(sparse_first).night_flow_baseline.count, 0)
        self.assertIsNone(self.evaluate(sparse_first).night_flow_robust_z)
        next_day = replace(sparse_first, ts=sparse_first.ts + timedelta(days=1))
        next_features = self.evaluate(next_day, replay_at=next_day.ts)
        self.assertEqual(next_features.night_flow_baseline.generated_count, 27)

    def test_missing_inflow_zero_division_zero_mad_and_short_history(self):
        current = self.observation("DMA-GUL-014", "2025-12-01")
        config = FeatureConfig(min_history=2)
        prior = [
            replace(current, ts=current.ts - timedelta(days=offset), night_flow_kl_h=0, inflow_kl=800)
            for offset in (1, 2)
        ]
        missing = self.evaluate(replace(current, inflow_kl=None), prior, config)
        self.assertIsNone(missing.apparent_loss_kl)
        self.assertIsNone(missing.apparent_loss_pct)
        self.assertIsNone(missing.apparent_loss_robust_z)
        self.assertIsNone(missing.demand_like_increase)
        self.assertIsNone(missing.night_flow_vs_median_pct)
        self.assertIsNone(missing.night_flow_day_over_day_pct)
        self.assertEqual(missing.night_flow_baseline.mad, 0)
        self.assertEqual(missing.night_flow_baseline.robust_scale, config.night_flow_scale_floor)
        self.assertTrue(math.isfinite(missing.night_flow_robust_z))
        self.assertIsNone(self.evaluate(replace(current, inflow_kl=0), prior, config).apparent_loss_pct)
        zero_previous = [replace(row, inflow_kl=0) for row in prior]
        self.assertIsNone(self.evaluate(current, zero_previous, config).demand_like_increase)
        self.assertIsNone(self.evaluate(current, prior[:1], config).night_flow_baseline.median)

    def test_intraday_is_a_check_without_daily_trends(self):
        path = PACK_DIR / "scenarios" / "scenario_b_report_flood" / "dma_metrics_overlay.csv"
        current = metric(read_csv(path)[0], source="scenario")
        check = self.evaluate(current)
        morning = self.evaluate(self.observation(current.dma_id, "2025-12-01"))
        self.assertFalse(check.is_daily)
        self.assertEqual(check.apparent_loss_kl, morning.apparent_loss_kl)
        self.assertEqual(check.night_flow_baseline, morning.night_flow_baseline)
        self.assertEqual(check.observation_age_seconds, 0)
        self.assertIsNone(check.night_flow_day_over_day_pct)
        self.assertIsNone(check.consecutive_rising_night_flow_steps)
        self.assertIsNone(check.consecutive_elevated_night_flow_days)
        self.assertIsNone(check.demand_like_increase)

    def test_demand_feature_distinguishes_demand_from_loss_and_handles_gap(self):
        mdp_heat = self.observation("DMA-MDP-007", "2025-11-29")
        mdp_leak = self.observation("DMA-MDP-007", "2025-11-30")
        self.assertTrue(self.evaluate(mdp_heat).demand_like_increase)
        self.assertFalse(self.evaluate(mdp_leak).demand_like_increase)
        no_previous = [row for row in self.history if row != mdp_heat]
        self.assertIsNone(self.evaluate(mdp_leak, no_previous).demand_like_increase)
        self.assertIsNone(self.evaluate(mdp_leak, no_previous).consecutive_rising_night_flow_steps)

    def test_stale_observation_preserves_timestamp_and_raw_evidence(self):
        current = self.observation("DMA-GUL-014", "2025-12-01")
        stale = self.evaluate(replace(current, data_quality_flags=("stale", "estimated")))
        self.assertEqual(stale.observed_at, current.ts)
        self.assertEqual(stale.observation_age_seconds, 64800)
        self.assertEqual(stale.apparent_loss_kl, 72)
        self.assertIsNone(stale.night_flow_robust_z)
        self.assertIsNone(stale.consecutive_elevated_night_flow_days)

    def test_replay_billing_and_combined_stress_remain_distinguishable(self):
        scenarios = PACK_DIR / "scenarios"
        billing_path = scenarios / "scenario_a_billing_spike" / "dma_metrics_overlay.csv"
        billing = metric(read_csv(billing_path)[0], source="scenario")
        billed_features = self.evaluate(billing, replay_at=billing.ts)
        self.assertTrue(billed_features.billing_artifact)
        self.assertEqual(billed_features.apparent_loss_kl, -150)

        stress_path = scenarios / "scenario_d_combined_stress" / "dma_metrics_overlay.csv"
        prior, current = [metric(row, source="scenario") for row in read_csv(stress_path)]
        features = self.evaluate(current, self.history + [prior], replay_at=current.ts)
        self.assertTrue(features.demand_like_increase)
        self.assertEqual(features.apparent_loss_kl, 167)
        self.assertGreater(features.consecutive_elevated_night_flow_days, 1)
        self.assertEqual(features.night_flow_baseline, self.evaluate(current, replay_at=current.ts).night_flow_baseline)

    def test_offline_labels_do_not_affect_live_features(self):
        relabeled = [metric(dict(row, ground_truth_tag=f"arbitrary-{i}")) for i, row in enumerate(self.starter_rows)]
        compared_history = relabeled + self.generated
        for original, changed in zip(self.starter, relabeled):
            with self.subTest(dma=original.dma_id, ts=original.ts):
                self.assertEqual(self.evaluate(original), self.evaluate(changed, compared_history))
