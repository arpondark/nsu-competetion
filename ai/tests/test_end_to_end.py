"""Full pipeline validation on the supplied baseline and replay inputs."""

import json
import tempfile
import unittest
from dataclasses import replace
from datetime import datetime, timedelta
from pathlib import Path

from ai.engine import run_intelligence
from ai.generate_history import PACK_DIR
from ai.tests.test_engine import DHN, GUL, MDP, keyed, semantic
from ai.tests.test_phase2 import files_digest
from examples.run_ai_engine import BASE_REPLAY, DEFAULT_TIMES, load_demo_snapshot, prepare_demo

JTR = "DMA-JTR-002"
BEFORE_C = BASE_REPLAY - timedelta(seconds=1)


def pattern_codes(row):
    return {pattern["code"] for pattern in row["risk_patterns"]}


class EndToEndTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.hashes = files_digest(PACK_DIR)
        cls.snapshot = load_demo_snapshot()
        cls.baseline = run_intelligence(cls.snapshot, BASE_REPLAY)
        cls.pre_c = run_intelligence(cls.snapshot, BEFORE_C)["next_assessments"]

    @classmethod
    def tearDownClass(cls):
        if files_digest(PACK_DIR) != cls.hashes:
            raise AssertionError("An engine replay changed the supplied Data Pack.")

    def test_all_eight_baseline_priorities_match_phase_7(self):
        expected = [
            ("DMA-GUL-014", 73.4594), ("DMA-MDP-007", 71.4042), ("DMA-JTR-002", 27.2024),
            ("DMA-DHN-003", 12.3071), ("DMA-MDP-019", 5.0), ("DMA-UTT-011", 3.1667),
            ("DMA-BRD-005", 2.4167), ("DMA-MOT-012", 1.0),
        ]
        self.assertEqual([(item["dma_id"], item["priority_score"]) for item in self.baseline["ranked_queue"]], expected)

    def test_a_billing_artifact_preserves_active_case(self):
        now = DEFAULT_TIMES["A"]
        snapshot = load_demo_snapshot(("A",), replay_at=now)
        result = run_intelligence(snapshot, now)
        row = keyed(result)[JTR]
        self.assertEqual(len(result["ranked_queue"]), 8)
        self.assertEqual(row["priority_score"], 52.0417)
        self.assertEqual(row["recommended_action"]["code"], "meter_billing_review")
        self.assertIsNone(row["physical_loss_score"])
        self.assertEqual(row["potential_impact"]["observed_apparent_imbalance"]["signed_value"], -150)
        self.assertEqual(row["work_order_context"]["lead_active_wo_id"], "WO-9155")
        self.assertNotIn("excavation", str(row["recommended_action"]))

    def test_b_verification_first_preserves_raw_and_deduplicated_counts(self):
        result = run_intelligence(load_demo_snapshot(("B",)), BASE_REPLAY)
        row = keyed(result)[DHN]
        self.assertEqual(len(result["ranked_queue"]), 8)
        self.assertEqual(row["priority_score"], 54.523)
        self.assertEqual(row["rank"], 3)
        self.assertEqual(row["physical_loss_score"], 0)
        self.assertEqual(row["service_concern_score"], 71.9324)
        self.assertEqual(row["confidence"]["physical_loss"], "low")
        self.assertEqual(row["recommended_action"]["code"], "verify_reported_service")
        self.assertTrue(row["recommended_action"]["verification_first"])
        sources = row["intelligence"]["source_assessments"]
        self.assertEqual(sources["citizen"]["details"]["raw_report_count"], 10)
        self.assertEqual(sources["citizen"]["details"]["effective_report_count"], 6)
        self.assertEqual(sources["hydraulic"]["observed_at"], "2025-11-30T08:00:00Z")
        self.assertEqual(sources["temporal"]["observed_at"], "2025-12-01T18:00:00Z")

    def test_c_historical_state_per_dma_and_no_global_confidence_penalty(self):
        c = run_intelligence(load_demo_snapshot(("C",)), BASE_REPLAY, self.pre_c)
        self.assertEqual(len(c["ranked_queue"]), 8)
        self.assertEqual(c["engine_status"], "degraded")
        self.assertEqual(c["failed_roles"], [])
        for dma, sensor_status, time, priority in (
            (GUL, "stale", "2025-12-01T14:00:00Z", 67.8619),
            (MDP, "offline", "2025-11-30T18:00:00Z", 64.2876),
        ):
            row = keyed(c)[dma]
            archived = {record["source"]: record for record in row["historical_evidence"]}
            self.assertEqual(archived["hydraulic"]["observed_at"], time)
            self.assertEqual(row["intelligence"]["source_assessments"]["hydraulic"]["state"], sensor_status)
            self.assertIsNone(row["physical_loss_score"])
            self.assertEqual(row["confidence"]["physical_loss"], "low")
            self.assertEqual(row["priority_score"], priority)
            self.assertTrue(row["review_required"])
        quiet = keyed(c)[DHN]
        self.assertEqual(quiet["priority_score"], keyed(self.baseline)[DHN]["priority_score"])
        self.assertEqual(quiet["confidence"], keyed(self.baseline)[DHN]["confidence"])
        sensor = c["source_health"]["by_dma"][DHN]["pressure_sensors"][0]
        self.assertEqual(sensor["last_live_at"], "2025-12-01T18:00:00Z")
        self.assertEqual(c["source_health"]["by_dma"][DHN]["hydraulic"]["observed_at"], "2025-11-30T08:00:00Z")

    def test_b_then_c_and_c_then_b_match_even_with_intermediate_state(self):
        intermediate_b = run_intelligence(load_demo_snapshot(("B",)), BASE_REPLAY, self.pre_c)
        intermediate_c = run_intelligence(load_demo_snapshot(("C",)), BASE_REPLAY, self.pre_c)
        b_c = run_intelligence(load_demo_snapshot(("B", "C")), BASE_REPLAY, intermediate_b["next_assessments"])
        c_b = run_intelligence(load_demo_snapshot(("C", "B")), BASE_REPLAY, intermediate_c["next_assessments"])
        self.assertEqual(semantic(b_c), semantic(c_b))
        repeated = run_intelligence(load_demo_snapshot(("B", "C", "B", "C")), BASE_REPLAY, b_c["next_assessments"])
        self.assertEqual(semantic(b_c), semantic(repeated))
        self.assertEqual(keyed(repeated)[DHN]["service_concern_score"], 71.9324)
        self.assertIsNone(keyed(repeated)[GUL]["physical_loss_score"])

    def test_d_combined_pattern_and_expired_roster(self):
        now = DEFAULT_TIMES["D"]
        d = run_intelligence(load_demo_snapshot(("D",), replay_at=now), now)
        self.assertEqual(len(d["ranked_queue"]), 8)
        item = d["ranked_queue"][0]
        self.assertEqual(item["dma_id"], MDP)
        self.assertEqual(item["priority_score"], 79.9166)
        self.assertEqual(item["physical_loss_score"], 30)
        self.assertTrue({"suspected_physical_loss", "demand_like_increase", "combined_stress"} <= pattern_codes(item))
        self.assertEqual(item["recommended_action"]["code"], "combined_demand_loss_investigation")
        self.assertEqual(item["assignment_status"], "no_shift_coverage")

    def test_e_case_closure_and_later_measurement_are_separate(self):
        closure_at = datetime.fromisoformat("2025-12-01T20:15:00Z")
        before = run_intelligence(load_demo_snapshot(replay_at=closure_at), closure_at)
        closed = run_intelligence(load_demo_snapshot(("E",), replay_at=closure_at), closure_at)
        later = DEFAULT_TIMES["E"]
        normalized = run_intelligence(load_demo_snapshot(("E",), replay_at=later), later, closed["next_assessments"])
        active_row, closed_row, latest = (keyed(result)[GUL] for result in (before, closed, normalized))
        self.assertEqual(active_row["physical_loss_score"], closed_row["physical_loss_score"])
        self.assertEqual(closed_row["priority_score"], 55.1677)
        self.assertEqual(latest["priority_score"], 44.7051)
        self.assertEqual(latest["physical_loss_score"], 7.0757)
        self.assertIn("improving_measurements", pattern_codes(latest))
        self.assertIn("hydraulic_concern", pattern_codes(latest))
        caserecord = closed_row["work_order_context"]["closed_work_orders"][0]
        self.assertEqual(caserecord["resolution_code"], "leak_repaired")
        self.assertEqual(caserecord["assignee_role"], active_row["existing_owner"])
        self.assertEqual(len(normalized["ranked_queue"]), 8)

    def test_demo_prepare_reconstructs_previous_state_for_c_and_e(self):
        for name, dma, expected in (("C", GUL, 67.8619), ("E", GUL, 44.7051)):
            now = DEFAULT_TIMES[name]
            snapshot, state = prepare_demo((name,), now, "fixture-branch")
            item = keyed(run_intelligence(snapshot, now, state))[dma]
            self.assertEqual(state["timeline_id"], "fixture-branch")
            self.assertEqual(item["priority_score"], expected)

    def test_all_three_source_inputs_change_final_queue_outcomes(self):
        base_gul = keyed(self.baseline)[GUL]
        no_temporal = replace(self.snapshot, metrics=tuple(row for row in self.snapshot.metrics if row.dma_id != GUL))
        without_t = keyed(run_intelligence(no_temporal, BASE_REPLAY))[GUL]
        self.assertLess(without_t["priority_score"], base_gul["priority_score"])
        self.assertNotEqual(without_t["rank"], base_gul["rank"])

        now = DEFAULT_TIMES["E"]
        e, state = prepare_demo(("E",), now, self.snapshot.timeline_id)
        with_h = keyed(run_intelligence(e, now, state))[GUL]
        no_pressure = replace(e, pressure_events=tuple(event for event in e.pressure_events if event.dma_id != GUL))
        without_h = keyed(run_intelligence(no_pressure, now, state))[GUL]
        self.assertLess(without_h["priority_score"], with_h["priority_score"])
        self.assertNotEqual(without_h["recommended_action"]["code"], with_h["recommended_action"]["code"])

        b = load_demo_snapshot(("B",))
        with_c = keyed(run_intelligence(b, BASE_REPLAY))[DHN]
        without_c = keyed(run_intelligence(replace(b, citizen_reports=self.snapshot.citizen_reports), BASE_REPLAY))[DHN]
        self.assertEqual(with_c["physical_loss_score"], without_c["physical_loss_score"])
        self.assertLess(without_c["priority_score"], with_c["priority_score"])
        self.assertEqual((without_c["rank"], with_c["rank"]), (4, 3))

    def test_operational_snapshot_discards_offline_labels(self):
        # A disposable copy alters labels in both the daily sample and the B overlay.
        import shutil
        with tempfile.TemporaryDirectory() as directory:
            copy = Path(directory) / "pack"
            shutil.copytree(PACK_DIR, copy)
            for name in ("samples/dma_metrics.csv", "scenarios/scenario_b_report_flood/dma_metrics_overlay.csv"):
                path = copy / name
                rows = path.read_text(encoding="utf-8").splitlines()
                path.write_text("\n".join([rows[0], *(f"{row.rsplit(',', 1)[0]},offline_changed" for row in rows[1:])]) + "\n", encoding="utf-8")
            modified = load_demo_snapshot(("B",), pack_dir=copy)
            original = load_demo_snapshot(("B",))
            self.assertEqual(semantic(run_intelligence(modified, BASE_REPLAY)), semantic(run_intelligence(original, BASE_REPLAY)))
