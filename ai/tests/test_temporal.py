"""Independent temporal fixtures and replays of the supplied data pack."""

import json
import unittest
from dataclasses import replace
from datetime import datetime, timedelta

from ai.features import MetricObservation, calculate_features
from ai.generate_history import DEFAULT_OUTPUT, PACK_DIR
from ai.models.temporal import ROLE, TemporalConfig, assess_temporal
from ai.tests.test_phase2 import files_digest, metric, read_csv

SCENARIOS = PACK_DIR / "scenarios"
DAY = timedelta(days=1)
START = datetime.fromisoformat("2025-11-01T00:00:00Z")
BASELINE_REPLAY = datetime.fromisoformat("2025-12-01T18:00:00Z")


def codes(result):
    return [pattern["code"] for pattern in result["risk_patterns"]]


def evidence(result):
    return {item["measurement"]: item for item in result["evidence"]}


def observation(offset, night=10, loss=20, metered=480, flags=("ok",)):
    return MetricObservation(
        dma_id="DMA-TST-001",
        ts=START + offset * DAY,
        metered_consumption_kl=metered,
        inflow_kl=metered + loss,
        night_flow_kl_h=night,
        data_quality_flags=flags,
    )


def evaluate(row, history, *, replay_at=None, previous=None, config=TemporalConfig()):
    replay_at = replay_at or row.ts
    features = calculate_features(row, history, replay_at=replay_at)
    return assess_temporal(
        features, dma_id=row.dma_id, replay_at=replay_at, previous_assessment=previous, config=config,
    )


class TemporalFixtureTests(unittest.TestCase):
    def setUp(self):
        self.history = [observation(day) for day in range(14)]

    def evaluate(self, row, extra=(), **kwargs):
        return evaluate(row, [*self.history, *extra], **kwargs)

    def test_normal_and_zero_variance(self):
        result = self.evaluate(observation(14))
        self.assertEqual(result["risk_score"], 0)
        self.assertEqual(codes(result), ["normal"])
        self.assertEqual(result["reliability"], "moderate")
        self.assertFalse(result["review_required"])
        shown = evidence(result)
        self.assertEqual(shown["night_flow_mad"]["value"], 0)
        self.assertEqual(shown["apparent_loss_mad"]["value"], 0)

    def test_score_uses_configured_weights_and_positive_deviations(self):
        current = observation(14, night=12.75, loss=34)
        result = self.evaluate(current)
        self.assertEqual(result["component_scores"], {
            "night_flow_anomaly": 50.0, "apparent_loss_anomaly": 27.78, "persistence": 0.0,
        })
        self.assertEqual(result["risk_score"], 32.22)
        night_heavy = TemporalConfig(night_flow_weight=0.8, apparent_loss_weight=0.1, persistence_weight=0.1)
        self.assertEqual(self.evaluate(current, config=night_heavy)["risk_score"], 42.78)
        lower = self.evaluate(observation(14, night=8, loss=12))
        self.assertEqual(lower["risk_score"], 0.0)
        self.assertNotIn("normal", codes(lower))
        self.assertTrue(lower["review_required"])

    def test_sudden_anomaly_onset_then_persistence(self):
        onset = observation(14, night=15, loss=70)
        first = self.evaluate(onset)
        persistent = self.evaluate(observation(15, night=15, loss=70), [onset])
        self.assertEqual(codes(first), ["suspected_physical_loss"])
        self.assertEqual(first["component_scores"]["persistence"], 0.0)
        self.assertGreater(persistent["risk_score"], first["risk_score"])
        self.assertGreater(persistent["component_scores"]["persistence"], 0.0)

    def test_gradual_anomaly_development(self):
        days = [
            observation(14, night=10.5, loss=22),
            observation(15, night=11, loss=27),
            observation(16, night=11.6, loss=33),
        ]
        gradual = self.evaluate(days[-1], days[:-1])
        self.assertEqual(codes(gradual), ["suspected_physical_loss", "gradual_loss_increase"])
        self.assertEqual(evidence(gradual)["consecutive_rising_night_flow_steps"]["value"], 3)
        self.assertEqual(evidence(gradual)["consecutive_elevated_night_flow_days"]["value"], 2)

    def test_temporary_spike_clears_and_isolated_deviation_is_reviewable(self):
        spike = observation(14, night=15, loss=60)
        self.assertIn("suspected_physical_loss", codes(self.evaluate(spike)))
        reverted = self.evaluate(observation(15), [spike])
        self.assertEqual(reverted["risk_score"], 0)
        self.assertEqual(codes(reverted), ["normal"])
        channel_only = self.evaluate(observation(14, night=15))
        self.assertGreater(channel_only["risk_score"], 0)
        self.assertEqual(codes(channel_only), [])
        self.assertTrue(channel_only["review_required"])

    def test_billing_flag_overrides_even_a_large_deviation(self):
        row = observation(14, night=15, loss=-120, metered=620, flags=("billing_batch",))
        features = calculate_features(row, self.history, replay_at=row.ts)
        result = assess_temporal(replace(features, night_flow_robust_z=60, apparent_loss_robust_z=90))
        self.assertEqual(codes(result), ["billing_artifact"])
        self.assertEqual(result["data_status"], "billing_artifact")
        self.assertEqual(evidence(result)["apparent_loss_kl"]["value"], -120)
        self.assertIsNone(result["risk_score"])
        self.assertTrue(all(score is None for score in result["component_scores"].values()))
        self.assertIn("billing", result["recommended_action"])

    def test_demand_signature_with_and_without_a_baseline(self):
        row = observation(14, metered=520)
        result = self.evaluate(row)
        self.assertEqual(codes(result), ["demand_like_increase"])
        self.assertEqual(result["risk_score"], 0)
        short = evaluate(row, self.history[-1:])
        self.assertEqual(codes(short), ["insufficient_history", "demand_like_increase"])
        self.assertIsNone(short["risk_score"])

    def test_combined_stress_does_not_subtract_from_loss_score(self):
        start = observation(14, night=15, loss=60)
        row = observation(15, night=15.1, loss=62, metered=530)
        features = calculate_features(row, self.history + [start], replay_at=row.ts)
        result = assess_temporal(features)
        self.assertEqual(codes(result), ["suspected_physical_loss", "demand_like_increase", "combined_stress"])
        self.assertEqual(result["risk_score"], assess_temporal(replace(features, demand_like_increase=False))["risk_score"])

    def test_missing_inflow_and_insufficient_baseline_are_distinct(self):
        missing = self.evaluate(replace(observation(14), inflow_kl=None))
        self.assertEqual(missing["data_status"], "partial")
        self.assertEqual(codes(missing), ["degraded_data"])
        self.assertIsNone(evidence(missing)["inflow_kl"]["value"])
        self.assertIsNone(missing["risk_score"])
        short = evaluate(observation(14), self.history[-3:])
        self.assertEqual(codes(short), ["insufficient_history"])
        self.assertIsNone(short["risk_score"])
        self.assertEqual(short["baseline_sample_count"], 3)
        self.assertEqual(short["synthetic_baseline_count"], 0)
        self.assertTrue(short["review_required"])

    def test_extreme_z_is_bounded_and_original_value_survives_json(self):
        row = observation(14, night=25, loss=100)
        features = calculate_features(row, self.history, replay_at=row.ts)
        features = replace(features, night_flow_robust_z=1e308, apparent_loss_robust_z=1e308)
        result = assess_temporal(features)
        self.assertEqual(result["component_scores"]["night_flow_anomaly"], 100)
        self.assertEqual(result["component_scores"]["apparent_loss_anomaly"], 100)
        self.assertEqual(result["risk_score"], 80)
        self.assertEqual(evidence(result)["night_flow_robust_z"]["value"], 1e308)
        self.assertEqual(result, json.loads(json.dumps(result, allow_nan=False)))
        ceiling = assess_temporal(replace(features, consecutive_elevated_night_flow_days=5))
        self.assertEqual(ceiling["risk_score"], 100)
        self.assertTrue(ceiling["review_required"])
        self.assertIsNone(assess_temporal(replace(features, apparent_loss_robust_z=float("inf")))["risk_score"])

    def test_deterministic_scores_are_bounded_monotone_and_explainable(self):
        for step in range(60):
            with self.subTest(step=step):
                row = observation(14, night=10 + step / 5, loss=20 + step)
                result = self.evaluate(row)
                self.assertEqual(result, self.evaluate(row))
                self.assertEqual(result["role"], ROLE)
                self.assertTrue(0 <= result["risk_score"] <= 100)
                if step:
                    self.assertGreaterEqual(result["risk_score"], previous_score)
                previous_score = result["risk_score"]
                for score in result["component_scores"].values():
                    self.assertTrue(0 <= score <= 100)
                for pattern in result["risk_patterns"]:
                    for reference in pattern["evidence_measurements"]:
                        shown = evidence(result)[reference]
                        self.assertTrue(shown["unit"] and shown["description"])
                        self.assertEqual(shown["observed_at"], result["observed_at"])

    def test_stale_and_unavailable_keep_original_snapshot(self):
        row = observation(14, night=15, loss=60)
        before = self.evaluate(row)
        later = row.ts + timedelta(hours=40)
        stale = self.evaluate(row, replay_at=later, previous=before)
        unavailable = assess_temporal(None, dma_id=row.dma_id, replay_at=later, previous_assessment=before)
        for result in (stale, unavailable):
            self.assertIsNone(result["risk_score"])
            self.assertTrue(result["review_required"])
            self.assertEqual(codes(result), ["degraded_data"])
            saved = result["last_known_assessment"]
            self.assertEqual(saved["observed_at"], before["observed_at"])
            self.assertEqual(saved["replay_at"], before["replay_at"])
            self.assertEqual(saved["risk_score"], before["risk_score"])
            self.assertEqual(saved["evidence"], before["evidence"])
            self.assertEqual(saved["risk_patterns"], before["risk_patterns"])
            self.assertEqual(result, json.loads(json.dumps(result, allow_nan=False)))
        self.assertEqual(stale["data_status"], "stale")
        self.assertEqual(stale["reliability"], "low")
        self.assertEqual(stale["observed_at"], before["observed_at"])
        self.assertEqual(evidence(stale)["observation_age_seconds"]["value"], 144000)
        self.assertEqual(unavailable["data_status"], "unavailable")
        self.assertIsNone(unavailable["observed_at"])
        self.assertIsNone(unavailable["baseline_sample_count"])
        self.assertIsNone(self.evaluate(row, replay_at=later)["last_known_assessment"])

    def test_future_observation_and_previous_snapshot_are_not_used(self):
        row = observation(14, night=15, loss=60)
        replay = row.ts - timedelta(seconds=1)
        future = self.evaluate(row, replay_at=replay)
        self.assertEqual(future["data_status"], "unavailable")
        self.assertIsNone(future["observed_at"])
        previous = self.evaluate(row)
        with self.assertRaisesRegex(ValueError, "later replay"):
            assess_temporal(None, dma_id=row.dma_id, replay_at=replay, previous_assessment=previous)
        with self.assertRaisesRegex(ValueError, "different DMA"):
            assess_temporal(None, dma_id="DMA-OTH-001", replay_at=row.ts, previous_assessment=previous)
        with self.assertRaisesRegex(ValueError, "later observation"):
            self.evaluate(observation(13, flags=("stale",)), replay_at=row.ts, previous=previous)
        self.assertEqual(self.evaluate(row), self.evaluate(row, [observation(15, night=20, loss=90)]))

    def test_intraday_cannot_add_persistence(self):
        daily = observation(14, night=15, loss=60)
        intraday = replace(daily, ts=daily.ts + timedelta(hours=18))
        result = self.evaluate(intraday, [daily])
        self.assertIsNone(result["component_scores"]["persistence"])
        self.assertIsNone(evidence(result)["consecutive_rising_night_flow_steps"]["value"])
        self.assertNotIn("gradual_loss_increase", codes(result))


class TemporalReplayTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.original_hashes = files_digest(PACK_DIR)
        cls.starter_rows = read_csv(PACK_DIR / "samples" / "dma_metrics.csv")
        cls.starter = [metric(row) for row in cls.starter_rows]
        bundle = json.loads(DEFAULT_OUTPUT.read_text(encoding="utf-8"))
        per_dma = bundle["provenance"]["per_dma"]
        cls.generated = [
            metric(row, source="generated", anchor_cutoff_at=datetime.fromisoformat(per_dma[row["dma_id"]]["anchor_cutoff_at"]))
            for row in bundle["observations"]
        ]
        cls.history = cls.starter + cls.generated
        cls.latest = {row.dma_id: row for row in sorted(cls.starter, key=lambda item: item.ts)}

    @classmethod
    def tearDownClass(cls):
        if files_digest(PACK_DIR) != cls.original_hashes:
            raise AssertionError("A supplied Data_Pack file changed during replay validation.")

    def baseline(self, dma_id, replay_at=BASELINE_REPLAY):
        return evaluate(self.latest[dma_id], self.history, replay_at=replay_at)

    def replay_metrics(self, directory, file="dma_metrics_overlay.csv"):
        return [metric(row, source="scenario") for row in read_csv(SCENARIOS / directory / file)]

    def test_all_eight_baseline_dmas(self):
        self.assertEqual(len(self.latest), 8)
        gul = self.baseline("DMA-GUL-014")
        mdp = self.baseline("DMA-MDP-007")
        dhn = self.baseline("DMA-DHN-003")
        self.assertEqual(codes(gul), ["suspected_physical_loss", "gradual_loss_increase"])
        self.assertEqual(codes(mdp), ["suspected_physical_loss"])
        self.assertGreater(mdp["risk_score"], gul["risk_score"])
        self.assertEqual(dhn["risk_score"], 0)
        self.assertEqual(codes(dhn), ["normal"])
        for assessed in (gul, mdp, dhn):
            self.assertEqual(assessed["reliability"], "limited")
        sparse = set(self.latest) - {gul["dma_id"], mdp["dma_id"], dhn["dma_id"]}
        self.assertEqual(len(sparse), 5)
        for dma_id in sparse:
            with self.subTest(dma_id=dma_id):
                assessed = self.baseline(dma_id)
                self.assertEqual(codes(assessed), ["insufficient_history"])
                self.assertEqual(assessed["baseline_sample_count"], 0)
                self.assertIsNone(assessed["risk_score"])

    def test_scenario_a_negative_balance_is_billing_review(self):
        spike, = self.replay_metrics("scenario_a_billing_spike")
        self.assertEqual(codes(self.baseline(spike.dma_id)), ["insufficient_history"])
        result = evaluate(spike, self.history)
        self.assertEqual(codes(result), ["billing_artifact"])
        self.assertIsNone(result["risk_score"])
        self.assertEqual(evidence(result)["apparent_loss_kl"]["value"], -150)
        self.assertIn("meter", result["recommended_action"])

    def test_scenario_b_report_flood_has_no_temporal_leak_alert(self):
        directory = "scenario_b_report_flood"
        check, = self.replay_metrics(directory)
        burst = read_csv(SCENARIOS / directory / "citizen_reports_burst.csv")
        self.assertEqual(len(burst), 10)
        before = self.baseline(check.dma_id)
        after = evaluate(check, self.history, replay_at=BASELINE_REPLAY)
        self.assertEqual(codes(before), codes(after))
        self.assertEqual(after["risk_score"], 0)
        self.assertEqual(evidence(before)["apparent_loss_kl"]["value"], evidence(after)["apparent_loss_kl"]["value"])
        self.assertIsNone(after["component_scores"]["persistence"])
        self.assertEqual(after["observed_at"], "2025-12-01T18:00:00Z")

    def test_scenario_c_only_affected_dmas_drop_to_low_reliability(self):
        path = SCENARIOS / "scenario_c_stale_pressure" / "pressure_feed_status.json"
        status = json.loads(path.read_text(encoding="utf-8"))
        overlays = {row["dma_id"]: row for row in status["dma_metric_overlay"]}
        earlier = BASELINE_REPLAY - timedelta(seconds=1)
        for sensor in status["sensors"]:
            dma_id = sensor["dma_id"]
            before = self.baseline(dma_id, replay_at=earlier)
            if sensor["feed_status"] == "live":
                current = self.baseline(dma_id)
                self.assertEqual(current["reliability"], before["reliability"])
                self.assertEqual(current["risk_score"], before["risk_score"])
                continue
            overlay = overlays[dma_id]
            reading = replace(self.latest[dma_id], data_quality_flags=tuple(overlay["data_quality_flags"]))
            after = evaluate(reading, self.history, replay_at=datetime.fromisoformat(overlay["ts"]), previous=before)
            self.assertEqual(after["observed_at"], before["observed_at"])
            self.assertEqual(after["data_status"], "stale")
            self.assertEqual(after["reliability"], "low")
            self.assertIsNone(after["risk_score"])
            self.assertEqual(after["last_known_assessment"]["risk_score"], before["risk_score"])
            self.assertEqual(after["last_known_assessment"]["evidence"], before["evidence"])
            self.assertEqual(after["last_known_assessment"]["risk_patterns"], before["risk_patterns"])
            self.assertTrue(after["review_required"])

    def test_scenario_d_recognizes_demand_alongside_persistent_loss(self):
        day_two, day_three = self.replay_metrics("scenario_d_combined_stress")
        baseline = self.baseline(day_two.dma_id)
        second = evaluate(day_two, self.history)
        third = evaluate(day_three, self.history + [day_two])
        self.assertIn("suspected_physical_loss", codes(second))
        self.assertEqual(codes(third), ["suspected_physical_loss", "demand_like_increase", "combined_stress"])
        self.assertGreaterEqual(third["risk_score"], baseline["risk_score"])
        self.assertEqual(evidence(third)["apparent_loss_kl"]["value"], 167)

    def test_combined_b_c_keep_independent_dma_effects_in_both_orders(self):
        b_check, = self.replay_metrics("scenario_b_report_flood")
        path = SCENARIOS / "scenario_c_stale_pressure" / "pressure_feed_status.json"
        flags_by_dma = {
            row["dma_id"]: tuple(row["data_quality_flags"])
            for row in json.loads(path.read_text(encoding="utf-8"))["dma_metric_overlay"]
        }
        c_readings = {
            dma_id: replace(self.latest[dma_id], data_quality_flags=flags)
            for dma_id, flags in flags_by_dma.items()
        }
        b_readings = {b_check.dma_id: b_check}
        before = {dma_id: self.baseline(dma_id) for dma_id in c_readings}

        def snapshot(selected):
            return {
                dma_id: evaluate(row, self.history, replay_at=BASELINE_REPLAY, previous=before.get(dma_id))
                for dma_id, row in selected.items()
            }

        combined = snapshot(b_readings | c_readings)
        self.assertEqual(combined, snapshot(c_readings | b_readings))
        self.assertEqual(combined[b_check.dma_id]["risk_score"], 0)
        for dma_id in c_readings:
            self.assertIsNone(combined[dma_id]["risk_score"])
            self.assertEqual(combined[dma_id]["last_known_assessment"]["risk_score"], before[dma_id]["risk_score"])

    def test_scenario_e_new_measurement_lowers_risk_after_closure(self):
        directory = "scenario_e_case_closure"
        normalized, = self.replay_metrics(directory, "dma_metrics_normalize.csv")
        update = json.loads((SCENARIOS / directory / "work_order_update.json").read_text(encoding="utf-8"))
        baseline = self.baseline(normalized.dma_id)
        closure_time = datetime.fromisoformat(update["closed_at"])
        at_closure = self.baseline(normalized.dma_id, replay_at=closure_time)
        after = evaluate(normalized, self.history)
        self.assertEqual(at_closure["risk_score"], baseline["risk_score"])
        self.assertLess(after["risk_score"], at_closure["risk_score"])
        self.assertEqual(evidence(after)["apparent_loss_kl"]["value"], 38)
        self.assertIn("operational issues separately", after["recommended_action"])

    def test_offline_labels_and_future_rows_cannot_change_inference(self):
        relabeled = [
            metric(dict(row, ground_truth_tag=f"changed-{index}"))
            for index, row in enumerate(self.starter_rows)
        ]
        current = self.latest["DMA-MDP-007"]
        changed_current = next(row for row in relabeled if (row.dma_id, row.ts) == (current.dma_id, current.ts))
        future = self.replay_metrics("scenario_d_combined_stress")
        cutoff = future[-1].ts + DAY
        config = TemporalConfig(max_observation_age_hours=200)
        original = evaluate(current, self.history, replay_at=cutoff, config=config)
        changed = evaluate(changed_current, relabeled + self.generated + future, replay_at=cutoff, config=config)
        self.assertIsNotNone(original["risk_score"])
        self.assertEqual(original, changed)
        self.assertEqual(
            self.baseline(current.dma_id),
            evaluate(changed_current, relabeled + self.generated + future, replay_at=BASELINE_REPLAY),
        )
