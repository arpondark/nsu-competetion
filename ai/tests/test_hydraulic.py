"""Independent hydraulic fixtures and validation against the supplied replays."""

import json
import unittest
from dataclasses import replace
from datetime import datetime, timedelta
from itertools import permutations

from ai.generate_history import PACK_DIR
from ai.models.hydraulic import (
    HydraulicConfig,
    PressureEvent,
    SensorFeedState,
    WorkOrder,
    assess_hydraulic,
)
from ai.tests.test_phase2 import files_digest, read_csv

DMA = "DMA-TST-001"
REPLAY = datetime.fromisoformat("2025-12-01T18:00:00Z")
HOUR = timedelta(hours=1)
SCENARIOS = PACK_DIR / "scenarios"


def event(event_id="PE-TEST", *, age_hours=4, duration_hours=2, severity="medium", **changes):
    start = REPLAY - age_hours * HOUR
    end = None if duration_hours is None else start + duration_hours * HOUR
    return replace(PressureEvent(event_id, DMA, start, severity, 141, end, "S1", "live"), **changes)


def assess(events=(), *, replay_at=REPLAY, updates=(), orders=(), previous=None, config=HydraulicConfig()):
    return assess_hydraulic(
        DMA, replay_at=replay_at, pressure_events=events, sensor_updates=updates,
        work_orders=orders, previous_assessment=previous, config=config,
    )


def pressure_view(result, event_id):
    return next(item for item in result["pressure_events"] if item["event_id"] == event_id)


class HydraulicFixtureTests(unittest.TestCase):
    def test_severity_maps_to_ordered_components_without_kpa_thresholds(self):
        results = [assess([event(severity=level)]) for level in ("low", "medium", "high")]
        self.assertEqual([r["component_scores"]["severity"] for r in results], [25, 60, 100])
        self.assertLess(results[0]["risk_score"], results[1]["risk_score"])
        self.assertLess(results[1]["risk_score"], results[2]["risk_score"])
        self.assertEqual(results[1]["risk_score"], assess([event(pressure_kpa=200)])["risk_score"])
        self.assertEqual(results[1]["pressure_events"][0]["pressure_kpa"], 141)

    def test_weights_and_decay_match_formula(self):
        result = assess([event(age_hours=14, duration_hours=2)])
        self.assertEqual(result["component_scores"], {"severity": 60, "duration": 25, "recency": 50})
        self.assertEqual(result["risk_score"], 50)
        severity_only = HydraulicConfig(severity_weight=1, duration_weight=0, recency_weight=0)
        self.assertEqual(assess([event()], config=severity_only)["risk_score"], 60)

    def test_recency_decay_and_measurement_age_cutoff(self):
        recent = assess([event(age_hours=3, duration_hours=2)])
        old = assess([event(age_hours=28, duration_hours=2)])
        expired = assess([event(age_hours=50, duration_hours=2)])
        self.assertGreater(recent["risk_score"], old["risk_score"])
        self.assertEqual(old["observation_age_seconds"], 28 * 3600)
        self.assertEqual(expired["data_status"], "historical")
        self.assertIsNone(expired["risk_score"])
        self.assertEqual(expired["pressure_events"][0]["severity_score"], 60)

    def test_duration_is_bounded_and_independent_of_recency_formula(self):
        short = assess([event(age_hours=3, duration_hours=1)])
        long = assess([event(age_hours=12, duration_hours=10)])
        self.assertEqual(short["component_scores"]["recency"], long["component_scores"]["recency"])
        self.assertEqual(short["component_scores"]["duration"], 12.5)
        self.assertEqual(long["component_scores"]["duration"], 100)
        self.assertGreater(long["risk_score"], short["risk_score"])

    def test_open_event_elapsed_duration_is_capped_and_does_not_refresh_recency(self):
        ongoing = event(age_hours=6, duration_hours=None)
        initial = assess([ongoing])
        later = assess([ongoing], replay_at=REPLAY + HOUR)
        record = initial["pressure_events"][0]
        self.assertEqual(record["event_state"], "ongoing")
        self.assertIsNone(record["ts_end"])
        self.assertEqual(record["duration_basis"], "elapsed_since_start")
        self.assertEqual(record["duration_seconds"], 6 * 3600)
        self.assertEqual(initial["component_scores"]["duration"], 25)
        self.assertEqual(later["component_scores"]["duration"], 25)
        self.assertLess(later["risk_score"], initial["risk_score"])
        self.assertTrue(initial["review_required"])

    def test_ended_event_close_timestamp_is_not_a_new_observation(self):
        row = event(age_hours=9, duration_hours=8)
        result = assess([row])
        record = result["pressure_events"][0]
        self.assertEqual(record["event_state"], "ended")
        self.assertEqual(record["duration_basis"], "recorded_interval")
        self.assertEqual(record["recency_seconds"], 3600)
        self.assertEqual(record["observation_age_seconds"], 9 * 3600)
        self.assertEqual(record["recency_reference_at"], record["ts_end"])
        self.assertEqual(record["observed_at"], record["ts_start"])
        self.assertEqual(record["measurement_time_source"], "event_start_proxy")

    def test_distinct_measurement_time_is_preserved(self):
        measured = REPLAY - HOUR
        result = assess([event(measured_at=measured)])
        record = result["pressure_events"][0]
        self.assertEqual(record["measurement_time_source"], "measured_at")
        self.assertEqual(result["observed_at"], "2025-12-01T17:00:00Z")
        self.assertEqual(result["observation_age_seconds"], 3600)
        self.assertEqual(result["reliability"], "moderate")

    def test_no_measurements_keeps_even_live_sensor_unknown_for_pressure(self):
        live = SensorFeedState(DMA, "S1", "live", REPLAY, REPLAY)
        result = assess(updates=[live])
        self.assertEqual(result["sensor_status"][0]["feed_status"], "live")
        self.assertEqual(result["last_live_age_seconds"], 0)
        self.assertEqual(result["data_status"], "unavailable")
        self.assertEqual(result["evidence_availability"], "missing")
        self.assertIsNone(result["risk_score"])
        self.assertIsNone(result["observed_at"])
        self.assertTrue(result["review_required"])
        self.assertIsNone(assess()["last_live_at"])

    def test_unknown_status_and_missing_optional_sensor_have_no_current_score(self):
        variants = (event(feed_status="unknown"), event(sensor_id=None))
        for row in variants:
            result = assess([row])
            self.assertEqual(result["data_status"], "unknown")
            self.assertEqual(result["reliability"], "low")
            self.assertIsNone(result["risk_score"])
            self.assertEqual(result["pressure_events"][0]["severity_score"], 60)
            self.assertIsNone(result["last_live_at"])

    def test_stale_and_offline_retain_last_valid_record(self):
        row = event()
        prior = assess([row], replay_at=REPLAY - timedelta(seconds=1))
        for feed, reliability in (("stale", "low"), ("offline", "unavailable")):
            with self.subTest(feed=feed):
                health = SensorFeedState(DMA, "S1", feed, REPLAY, REPLAY - 2 * HOUR)
                result = assess([row], updates=[health], previous=prior)
                self.assertEqual(result["data_status"], feed)
                self.assertEqual(result["reliability"], reliability)
                self.assertEqual(result["last_live_age_seconds"], 2 * 3600)
                self.assertIsNone(result["risk_score"])
                self.assertEqual(result["pressure_events"][0]["pressure_kpa"], row.pressure_kpa)
                self.assertEqual(result["observed_at"], prior["observed_at"])
                self.assertEqual(result["last_known_assessment"]["risk_score"], prior["risk_score"])
                self.assertEqual(result["last_known_assessment"]["pressure_events"], prior["pressure_events"])
                self.assertTrue(result["review_required"])

    def test_missing_current_events_can_retain_previous_assessment(self):
        prior = assess([event()])
        current = assess(replay_at=REPLAY + HOUR, previous=prior)
        self.assertIsNone(current["risk_score"])
        self.assertIsNone(current["observed_at"])
        self.assertEqual(current["last_known_assessment"]["selected_event_id"], "PE-TEST")
        with self.assertRaisesRegex(ValueError, "later replay"):
            assess(replay_at=REPLAY - HOUR, previous=prior)
        with self.assertRaisesRegex(ValueError, "different DMA"):
            assess_hydraulic("DMA-OTH-002", replay_at=REPLAY, previous_assessment=prior)

    def test_future_events_measurements_receipts_and_health_are_excluded(self):
        baseline = assess([event()])
        rows = [
            event("OTHER-DMA", dma_id="DMA-OTH-001"),
            event("FUTURE-START", age_hours=-2),
            event("FUTURE-MEASUREMENT", measured_at=REPLAY + HOUR),
            event("LATE-ARRIVAL", available_at=REPLAY + HOUR),
        ]
        future = SensorFeedState(DMA, "S1", "offline", REPLAY + HOUR, REPLAY)
        self.assertEqual(assess([event(), *rows], updates=[future]), baseline)

    def test_future_close_information_is_hidden_at_replay(self):
        actual = event(duration_hours=5)
        open_now = assess([replace(actual, ts_end=None)])
        self.assertEqual(assess([actual]), open_now)
        self.assertEqual(assess([actual], replay_at=REPLAY + HOUR)["pressure_events"][0]["event_state"], "ended")

    def test_overlap_duplicates_and_sensors_do_not_sum(self):
        high = event("A", severity="high")
        overlap = event("B", age_hours=3, duration_hours=1)
        another_sensor = event("C", sensor_id="S2", severity="low")
        only = assess([high])
        mixed = assess([high, high, overlap, another_sensor])
        self.assertEqual(mixed["risk_score"], only["risk_score"])
        self.assertEqual(mixed["selected_event_id"], "A")
        self.assertEqual(len(mixed["pressure_events"]), 3)
        self.assertEqual(len(mixed["sensor_status"]), 2)
        with self.assertRaisesRegex(ValueError, "Conflicting"):
            assess([high, replace(high, pressure_kpa=140)])

    def test_multi_sensor_partial_coverage_preserves_healthy_signal(self):
        stale = event("STALE", severity="high")
        independent = event("LIVE", sensor_id="S2", measured_at=REPLAY - 3 * HOUR)
        update = SensorFeedState(DMA, "S1", "offline", REPLAY)
        result = assess([stale, independent], updates=[update])
        self.assertEqual(result["risk_score"], assess([independent])["risk_score"])
        self.assertEqual(result["selected_event_id"], "LIVE")
        self.assertEqual(result["data_status"], "partial")
        self.assertEqual(result["reliability"], "limited")
        self.assertEqual(pressure_view(result, "STALE")["evidence_status"], "offline")
        self.assertTrue(result["review_required"])

    def test_updates_are_order_independent_and_missing_last_live_stays_null(self):
        stale = SensorFeedState(DMA, "S1", "stale", REPLAY - HOUR)
        live = SensorFeedState(DMA, "S1", "live", REPLAY)
        result = assess([event()], updates=[stale, live])
        self.assertEqual(result, assess([event()], updates=[live, stale, live]))
        self.assertEqual(result["sensor_status"][0]["effective_at"], "2025-12-01T18:00:00Z")
        self.assertIsNone(result["last_live_at"])
        with self.assertRaisesRegex(ValueError, "Conflicting sensor status"):
            assess([event()], updates=[live, replace(live, feed_status="offline")])

    def test_work_orders_remain_separate_and_sla_uses_supplied_snapshot(self):
        active = WorkOrder("WO-A", DMA, REPLAY - 12 * HOUR, "pressure_survey", "assigned", 3, "survey_role")
        closed = replace(active, wo_id="WO-C", status="closed", closed_at=REPLAY, sla_hours_remaining=1)
        future = replace(active, wo_id="WO-F", opened_at=REPLAY + HOUR)
        no_sla = replace(active, wo_id="WO-B", sla_hours_remaining=None, assignee_role=None)
        overdue = replace(active, wo_id="WO-D", sla_hours_remaining=-2)
        only = assess([event()])
        result = assess([event()], orders=[active, closed, future, no_sla, overdue, active])
        self.assertEqual(result["risk_score"], only["risk_score"])
        self.assertEqual(only["operational_context"]["active_count"], 0)
        context = result["operational_context"]
        self.assertEqual(context["active_count"], 3)
        self.assertEqual(context["minimum_supplied_sla_hours_remaining"], -2)
        first = context["active_work_orders"][0]
        self.assertEqual((first["age_hours"], first["sla_hours_remaining"], first["assignee_role"]), (12, 3, "survey_role"))
        self.assertEqual(first["status"], "assigned")
        self.assertEqual(first["type"], "pressure_survey")
        self.assertEqual(first["dma_id"], DMA)
        sla = next(item for item in result["evidence"] if item["source_id"] == "WO-A" and item["measurement"] == "sla_hours_remaining")
        self.assertIsNone(sla["observed_at"])
        self.assertEqual(sla["unit"], "h")
        self.assertIsNone(assess(orders=[active])["risk_score"])

    def test_bounded_scores_deterministic_and_strict_json(self):
        for age in range(49):
            with self.subTest(age=age):
                group = [event("P1", severity="high", age_hours=age, duration_hours=min(age, 12)),
                         event("P2", severity="medium", sensor_id="S2")]
                result = assess(group)
                self.assertEqual(result, assess(reversed(group)))
                self.assertEqual(result, json.loads(json.dumps(result, allow_nan=False)))
                self.assertLessEqual(result["risk_score"], 100)
                self.assertGreaterEqual(result["risk_score"], 0)
                self.assertTrue(all(0 <= value <= 100 for value in result["component_scores"].values()))
        self.assertEqual(assess([event(severity="high", age_hours=8, duration_hours=8)])["risk_score"], 100)


class HydraulicReplayTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.original_hashes = files_digest(PACK_DIR)
        samples = PACK_DIR / "samples"
        cls.dma_ids = sorted(row["dma_id"] for row in read_csv(samples / "dma_master.csv"))
        cls.pressure = [
            PressureEvent(
                event_id=row["event_id"], dma_id=row["dma_id"], ts_start=datetime.fromisoformat(row["ts_start"]),
                ts_end=datetime.fromisoformat(row["ts_end"]) if row["ts_end"] else None,
                severity=row["severity"], pressure_kpa=float(row["pressure_kpa"]),
                sensor_id=row["sensor_id"] or None, feed_status=row["feed_status"] or "unknown",
            )
            for row in read_csv(samples / "pressure_events.csv")
        ]
        cls.orders = [
            WorkOrder(
                wo_id=row["wo_id"], dma_id=row["dma_id"], opened_at=datetime.fromisoformat(row["opened_at"]),
                type=row["type"], status=row["status"], sla_hours_remaining=float(row["sla_hours_remaining"]),
                assignee_role=None if row["assignee_role"] in ("", "null") else row["assignee_role"],
            )
            for row in read_csv(samples / "work_orders.csv")
        ]
        cls.scenario_c = json.loads(
            (SCENARIOS / "scenario_c_stale_pressure" / "pressure_feed_status.json").read_text(encoding="utf-8")
        )
        times_by_dma = {
            row["dma_id"]: datetime.fromisoformat(row["ts"]) for row in cls.scenario_c["dma_metric_overlay"]
        }
        batch_time = max(times_by_dma.values())
        cls.c_updates = [
            SensorFeedState(
                dma_id=row["dma_id"], sensor_id=row["sensor_id"], feed_status=row["feed_status"],
                effective_at=times_by_dma.get(row["dma_id"], batch_time),
                last_live_at=datetime.fromisoformat(row["last_live_at"]),
            )
            for row in cls.scenario_c["sensors"]
        ]

    @classmethod
    def tearDownClass(cls):
        if files_digest(PACK_DIR) != cls.original_hashes:
            raise AssertionError("A supplied Data_Pack file changed during hydraulic validation.")

    def result(self, dma_id, *, updates=(), previous=None, replay_at=REPLAY, orders=None):
        return assess_hydraulic(
            dma_id, replay_at=replay_at, pressure_events=self.pressure, sensor_updates=updates,
            work_orders=self.orders if orders is None else orders, previous_assessment=previous,
        )

    def test_baseline_all_eight_dmas_and_jatrabari_operational_context(self):
        results = {dma: self.result(dma) for dma in self.dma_ids}
        self.assertEqual(len(results), 8)
        self.assertEqual(sum(r["risk_score"] is not None for r in results.values()), 3)
        self.assertEqual(results["DMA-GUL-014"]["selected_event_id"], "PE-4401")
        self.assertEqual(results["DMA-MDP-007"]["selected_event_id"], "PE-4402")
        self.assertEqual(results["DMA-DHN-003"]["selected_event_id"], "PE-4403")
        self.assertGreater(results["DMA-MDP-007"]["risk_score"], results["DMA-GUL-014"]["risk_score"])
        jatrabari = results["DMA-JTR-002"]
        self.assertIsNone(jatrabari["risk_score"])
        self.assertEqual(jatrabari["operational_context"]["minimum_supplied_sla_hours_remaining"], 48)
        self.assertEqual(jatrabari["operational_context"]["active_work_orders"][0]["age_hours"], 36)
        for r in results.values():
            if not r["pressure_events"]:
                self.assertEqual(r["sensor_status"], [])
                self.assertEqual(r["evidence_availability"], "missing")

    def test_scenario_c_per_dma_status_and_unchanged_observation_times(self):
        before_time = REPLAY - timedelta(seconds=1)
        scores = {dma: self.result(dma, replay_at=before_time) for dma in self.dma_ids}
        expected = {
            "DMA-GUL-014": ("stale", 142, "medium", 12480, "2025-12-01T14:00:00Z", "low"),
            "DMA-MDP-007": ("offline", 128, "high", 28500, "2025-11-30T18:00:00Z", "unavailable"),
        }
        for dma, (status, value, severity, age, stamp, reliability) in expected.items():
            with self.subTest(dma=dma):
                result = self.result(dma, updates=self.c_updates, previous=scores[dma])
                self.assertEqual(result["data_status"], status)
                self.assertEqual(result["observed_at"], stamp)
                self.assertEqual(result["sensor_status"][0]["effective_at"], "2025-12-01T18:00:00Z")
                self.assertEqual(result["last_live_age_seconds"], age)
                self.assertEqual(result["pressure_events"][0]["pressure_kpa"], value)
                self.assertEqual(result["pressure_events"][0]["severity"], severity)
                self.assertEqual(result["reliability"], reliability)
                self.assertIsNone(result["risk_score"])
                self.assertEqual(result["last_known_assessment"]["risk_score"], scores[dma]["risk_score"])
                self.assertTrue(result["review_required"])
        for dma in set(self.dma_ids) - {*expected, "DMA-DHN-003"}:
            self.assertEqual(self.result(dma, updates=self.c_updates), self.result(dma))

    def test_scenario_c_live_health_does_not_refresh_dhanmondi_measurement(self):
        baseline = self.result("DMA-DHN-003")
        current = self.result("DMA-DHN-003", updates=self.c_updates)
        self.assertEqual(current["risk_score"], baseline["risk_score"])
        self.assertEqual(current["reliability"], baseline["reliability"])
        self.assertEqual(current["last_live_at"], "2025-12-01T18:00:00Z")
        self.assertEqual(current["observed_at"], "2025-11-30T08:00:00Z")
        self.assertEqual(current["observation_age_seconds"], 34 * 3600)
        self.assertEqual(current["pressure_events"], baseline["pressure_events"])

    def test_combined_b_c_in_both_replay_orders_adds_no_pressure_measurements(self):
        b = SCENARIOS / "scenario_b_report_flood"
        burst = read_csv(b / "citizen_reports_burst.csv")
        metrics = read_csv(b / "dma_metrics_overlay.csv")
        self.assertEqual((len(burst), len(metrics)), (10, 1))
        self.assertEqual(datetime.fromisoformat(metrics[0]["ts"]), REPLAY)
        branches = []
        prior = {dma: self.result(dma, replay_at=REPLAY - timedelta(seconds=1)) for dma in self.dma_ids}
        for order in permutations(("B", "C")):
            imported = {}
            for scenario in order:
                if scenario == "B":
                    imported["reports"], imported["metrics"] = burst, metrics
                else:
                    imported["sensor_updates"] = self.c_updates
            self.assertEqual(len(imported["reports"]), 10)
            branches.append({
                dma: self.result(dma, updates=imported["sensor_updates"], previous=prior[dma])
                for dma in self.dma_ids
            })
        self.assertEqual(branches[0], branches[1])
        self.assertEqual(len(branches[0]["DMA-DHN-003"]["pressure_events"]), 1)
        self.assertEqual(branches[0]["DMA-DHN-003"]["risk_score"], self.result("DMA-DHN-003")["risk_score"])
        self.assertIsNone(branches[0]["DMA-GUL-014"]["risk_score"])
        self.assertIsNone(branches[0]["DMA-MDP-007"]["risk_score"])

    def test_work_order_closure_does_not_change_pressure_evidence(self):
        path = SCENARIOS / "scenario_e_case_closure" / "work_order_update.json"
        patch = json.loads(path.read_text(encoding="utf-8"))
        closed_at = datetime.fromisoformat(patch["closed_at"])
        original = self.result("DMA-GUL-014", replay_at=closed_at)
        closed = [
            replace(order, status=patch["status"], closed_at=closed_at) if order.wo_id == patch["wo_id"] else order
            for order in self.orders
        ]
        updated = self.result("DMA-GUL-014", replay_at=closed_at, orders=closed)
        self.assertEqual(updated["operational_context"]["active_count"], 0)
        self.assertEqual(updated["pressure_events"], original["pressure_events"])
        self.assertEqual(updated["risk_score"], original["risk_score"])
