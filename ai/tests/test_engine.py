"""Unified engine contracts, checkpoint safety and stage isolation."""

import json
import logging
import unittest
from copy import deepcopy
from dataclasses import replace
from datetime import datetime, timedelta
from unittest.mock import patch

from ai import engine
from ai.engine import MetricQualityUpdate, run_intelligence
from ai.features import MetricObservation
from ai.ranking import DmaRecord
from examples.run_ai_engine import BASE_REPLAY, load_demo_snapshot

GUL = "DMA-GUL-014"
MDP = "DMA-MDP-007"
DHN = "DMA-DHN-003"
SECOND = timedelta(seconds=1)


def keyed(result):
    return {row["dma_id"]: row for row in result["ranked_queue"]}


def semantic(result):
    return {key: value for key, value in result.items() if key not in {"processing_time_ms", "stage_timings_ms"}}


class EngineContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.baseline = load_demo_snapshot()
        cls.before = run_intelligence(cls.baseline, BASE_REPLAY - SECOND)["next_assessments"]

    def test_strict_json_response_preserves_role_rank_and_crew_evidence(self):
        result = run_intelligence(self.baseline, BASE_REPLAY)
        self.assertEqual(result, json.loads(json.dumps(result, allow_nan=False)))
        self.assertEqual(result["engine_status"], "ok")
        self.assertEqual(result["dataset_counts"]["generated_metric_records"], 224)
        self.assertEqual(result["generated_history_provenance"]["seed"], 2026)
        self.assertEqual(result["source_health"]["ranking"], "available")
        self.assertEqual(set(result["policy_versions"]), {"engine", "features", "temporal", "hydraulic", "citizen", "fusion", "ranking", "crew"})
        self.assertGreater(result["processing_time_ms"], 0)
        self.assertTrue(all(value > 0 for value in result["stage_timings_ms"].values()))
        gul = result["ranked_queue"][0]
        self.assertEqual(gul["dma_id"], GUL)
        self.assertEqual(gul["assignment_status"], "conditional")
        self.assertEqual(gul["suggested_crew_id"], "CREW-N1")
        self.assertEqual(gul["intelligence"]["source_assessments"]["temporal"]["original_score"], 61.91)
        self.assertEqual(gul["physical_loss_score"], 28.9412)
        self.assertIn("intelligence_urgency", gul["priority_components"])
        for row in result["ranked_queue"]:
            self.assertEqual(row["replay_at"], result["replay_at"])

    def test_explicit_clock_and_determinism_with_shuffled_snapshot(self):
        expected = run_intelligence(self.baseline, BASE_REPLAY)
        alternate = replace(
            self.baseline, dma_master=self.baseline.dma_master[::-1], metrics=self.baseline.metrics[::-1],
            citizen_reports=self.baseline.citizen_reports[::-1], crews=self.baseline.crews[::-1],
            pressure_events=self.baseline.pressure_events[::-1], work_orders=self.baseline.work_orders[::-1],
        )
        self.assertEqual(semantic(expected), semantic(run_intelligence(alternate, BASE_REPLAY)))
        with self.assertRaisesRegex(ValueError, "timezone-aware"):
            run_intelligence(self.baseline, datetime(2025, 12, 1, 18))

    def test_future_and_late_current_metrics_cannot_replace_visible_row(self):
        b = load_demo_snapshot(("B",))
        records = list(b.metrics)
        original = next(row for row in records if row.dma_id == DHN and row.ts == BASE_REPLAY)
        late = replace(original, available_at=BASE_REPLAY + SECOND)
        future = replace(original, ts=BASE_REPLAY + SECOND)
        modified = replace(b, metrics=tuple(row for row in records if row != original) + (late, future))
        row = keyed(run_intelligence(modified, BASE_REPLAY))[DHN]
        self.assertEqual(row["intelligence"]["source_assessments"]["temporal"]["observed_at"], "2025-12-01T00:00:00Z")

    def test_flags_only_overlay_keeps_original_key_and_does_not_stale_a_new_day(self):
        c = load_demo_snapshot(("C",))
        current = run_intelligence(c, BASE_REPLAY, self.before)
        old = keyed(current)[GUL]
        self.assertEqual(old["intelligence"]["source_assessments"]["temporal"]["observed_at"], "2025-12-01T00:00:00Z")
        self.assertEqual(current["dataset_counts"]["input_metric_records"], 17)
        later = datetime.fromisoformat("2025-12-02T00:00:00Z")
        fresh_metric = MetricObservation(GUL, later, 707, 18.9, ("ok",), inflow_kl=745, source="scenario")
        advanced = run_intelligence(replace(c, metrics=(*c.metrics, fresh_metric)), later, current["next_assessments"])
        item = keyed(advanced)[GUL]
        self.assertEqual(item["intelligence"]["source_assessments"]["temporal"]["observed_at"], "2025-12-02T00:00:00Z")
        self.assertNotEqual(item["intelligence"]["source_assessments"]["temporal"]["state"], "stale")
        self.assertEqual(item["intelligence"]["source_assessments"]["hydraulic"]["state"], "stale")

    def test_quality_update_without_target_warns_without_fabricating_a_reading(self):
        isolated = replace(self.baseline, dma_master=(DmaRecord(GUL, "Test", "GUL"),), metrics=(),
                           metric_quality_updates=(MetricQualityUpdate(GUL, BASE_REPLAY, ("stale",)),))
        result = run_intelligence(isolated, BASE_REPLAY)
        self.assertTrue(any(warning["code"] == "metric_quality_target_missing" for warning in result["warnings"]))
        self.assertIsNone(result["source_health"]["by_dma"][GUL]["temporal"]["observed_at"])

    def test_state_round_trip_preserves_last_usable_and_same_clock_checkpoint(self):
        c = load_demo_snapshot(("C",))
        first = run_intelligence(c, BASE_REPLAY, json.loads(json.dumps(self.before)))
        repeated = run_intelligence(c, BASE_REPLAY, first["next_assessments"])
        self.assertEqual(semantic(first), semantic(repeated))
        for dma in (GUL, MDP):
            self.assertEqual(first["next_assessments"]["by_dma"][dma], self.before["by_dma"][dma])
            self.assertEqual(first["next_assessments"]["prior_by_dma"][dma], self.before["by_dma"][dma])
            self.assertTrue(keyed(first)[dma]["historical_evidence"])

    def test_cross_timeline_future_and_foreign_dma_state_is_ignored(self):
        c = load_demo_snapshot(("C",))
        forked = run_intelligence(replace(c, timeline_id="new-branch"), BASE_REPLAY, self.before)
        self.assertTrue(any(item["code"] == "previous_timeline_mismatch" for item in forked["warnings"]))
        self.assertNotIn(GUL, forked["next_assessments"]["by_dma"])
        future = dict(self.before, replay_at=(BASE_REPLAY + SECOND).isoformat())
        rejected = run_intelligence(c, BASE_REPLAY, future)
        self.assertTrue(any(item["code"] == "previous_state_after_replay" for item in rejected["warnings"]))
        wrong_dma = deepcopy(self.before)
        wrong_dma["by_dma"][GUL]["temporal"] = deepcopy(wrong_dma["by_dma"][MDP]["temporal"])
        rejected = run_intelligence(c, BASE_REPLAY, wrong_dma)
        self.assertTrue(any(item["code"] == "previous_assessment_invalid" and item["dma_id"] == GUL for item in rejected["warnings"]))
        self.assertNotIn("temporal", rejected["next_assessments"]["by_dma"][GUL])

    def test_known_shift_commitment_changes_feasibility_without_changing_rank(self):
        from ai.crew_assignment import CrewCommitment
        crew = next(row for row in self.baseline.crews if row.crew_id == "CREW-N1")
        commitment = CrewCommitment(crew.crew_id, crew.shift_start, BASE_REPLAY, 2, False)
        result = run_intelligence(replace(self.baseline, commitments=(commitment,)), BASE_REPLAY)
        gul = keyed(result)[GUL]
        self.assertEqual(gul["priority_score"], 73.4594)
        self.assertIsNone(gul["suggested_crew_id"])
        self.assertEqual(gul["assignment_status"], "no_suitable_crew")


class EngineFailureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.snapshot = load_demo_snapshot()
        cls.baseline = run_intelligence(cls.snapshot, BASE_REPLAY)
        cls.pre_c = run_intelligence(cls.snapshot, BASE_REPLAY - SECOND)["next_assessments"]

    def test_individual_temporal_and_hydraulic_failures_are_per_dma(self):
        for role, name in (("temporal", "assess_temporal"), ("hydraulic", "assess_hydraulic")):
            original = getattr(engine, name)

            def fail_one(*args, **kwargs):
                if (kwargs.get("dma_id") or args[0]) == GUL:
                    raise RuntimeError("unlogged test secret")
                return original(*args, **kwargs)

            with self.subTest(role=role), patch(f"ai.engine.{name}", side_effect=fail_one), self.assertLogs("ai.engine", "INFO") as logs:
                output = run_intelligence(self.snapshot, BASE_REPLAY, self.pre_c)
                row = keyed(output)[GUL]
                self.assertEqual(output["engine_status"], "degraded")
                self.assertEqual(len(output["ranked_queue"]), 8)
                self.assertEqual(output["failed_roles"][0]["role"], role)
                self.assertEqual(output["failed_roles"][0]["dma_id"], GUL)
                self.assertLess(row["evidence_coverage"]["usable_weight"], 1.0)
                self.assertEqual(row["confidence"]["physical_loss"], "low")
                self.assertTrue(row["review_required"])
                self.assertEqual(keyed(output)[MDP]["priority_score"], keyed(self.baseline)[MDP]["priority_score"])
                self.assertEqual(output["next_assessments"]["by_dma"][GUL][role], self.pre_c["by_dma"][GUL][role])
                saved = row["intelligence"]["retained_after_role_failure"][role]
                self.assertEqual(saved["evidence_scope"], "historical")
                self.assertEqual(saved["original_score"], self.pre_c["by_dma"][GUL][role]["risk_score"])
                self.assertNotIn("unlogged test secret", str([record.engine_event for record in logs.records]))

    def test_bad_feature_input_affects_only_one_dma(self):
        metric = next(row for row in self.snapshot.metrics if row.dma_id == GUL)
        alternate = replace(metric, night_flow_kl_h=metric.night_flow_kl_h + 3)
        with self.assertLogs("ai.engine", "WARNING"):
            result = run_intelligence(replace(self.snapshot, metrics=(*self.snapshot.metrics, alternate)), BASE_REPLAY)
        self.assertEqual(result["failed_roles"][0]["code"], "features_execution_failed")
        self.assertEqual(result["failed_roles"][0]["dma_id"], GUL)
        self.assertEqual(len(result["ranked_queue"]), 8)

    def test_citizen_batch_failure_disables_only_that_role(self):
        with patch("ai.engine.assess_complaints", side_effect=RuntimeError("private complaint")), self.assertLogs("ai.engine", "INFO") as logs:
            result = run_intelligence(self.snapshot, BASE_REPLAY)
        self.assertEqual(len(result["ranked_queue"]), 8)
        self.assertEqual(result["failed_roles"][0]["role"], "citizen")
        self.assertIsNone(result["failed_roles"][0]["dma_id"])
        gul = keyed(result)[GUL]
        self.assertIsNone(gul["service_concern_score"])
        self.assertIsNotNone(gul["physical_loss_score"])
        self.assertTrue(gul["review_required"])
        serialized = json.dumps([record.engine_event for record in logs.records], ensure_ascii=False)
        self.assertNotIn("private complaint", serialized)
        self.assertNotIn(self.snapshot.citizen_reports[0].text, serialized)
        events = {record.engine_event["event"] for record in logs.records}
        self.assertTrue({"ai_engine_start", "ai_stage_complete", "ai_stage_failure", "ai_fusion_decision",
                         "ai_ranking_complete", "ai_engine_complete", "ai_crew_limit", "ai_degraded_data"} <= events)

    def test_missing_report_feed_is_data_degradation_without_a_role_exception(self):
        result = run_intelligence(replace(self.snapshot, citizen_reports=None), BASE_REPLAY)
        self.assertEqual(result["engine_status"], "degraded")
        self.assertFalse(result["source_health"]["complaint_feed_available"])
        self.assertFalse(result["failed_roles"])
        self.assertIsNone(keyed(result)[GUL]["service_concern_score"])

    def test_raised_fusion_failure_keeps_operational_rank_fallback(self):
        original = engine.fuse_evidence

        def fail_one(dma_id, **kwargs):
            if dma_id == GUL:
                raise RuntimeError("fusion failure")
            return original(dma_id, **kwargs)

        with patch("ai.engine.fuse_evidence", side_effect=fail_one), self.assertLogs("ai.engine", "WARNING"):
            result = run_intelligence(self.snapshot, BASE_REPLAY)
        gul = keyed(result)[GUL]
        self.assertEqual(result["failed_roles"][0]["role"], "fusion")
        self.assertEqual(gul["ranking_mode"], "operational_fallback")
        self.assertIsNone(gul["physical_loss_score"])
        self.assertEqual(gul["work_order_context"]["lead_active_wo_id"], "WO-8831")
        self.assertGreater(gul["priority_score"], 0)
        self.assertTrue(gul["review_required"])
        self.assertEqual(keyed(result)[MDP]["priority_score"], keyed(self.baseline)[MDP]["priority_score"])

    def test_returned_fusion_failure_is_observed_and_ranked_with_fallback(self):
        with patch("ai.fusion._assemble", side_effect=ArithmeticError("injected fallback")), self.assertLogs("ai.engine", "WARNING"):
            result = run_intelligence(self.snapshot, BASE_REPLAY)
        self.assertEqual(len(result["ranked_queue"]), 8)
        self.assertTrue(all(item["ranking_mode"] == "operational_fallback" for item in result["ranked_queue"]))
        self.assertTrue(all(item["code"] == "fusion_evaluation_failed" for item in result["failed_roles"]))

    def test_ranking_exception_returns_empty_degraded_queue_and_skips_crew(self):
        with patch("ai.engine.rank_investigations", side_effect=RuntimeError("injected")), \
                patch("ai.engine.attach_crew_recommendations") as allocator, self.assertLogs("ai.engine", "WARNING"):
            result = run_intelligence(self.snapshot, BASE_REPLAY)
        allocator.assert_not_called()
        self.assertEqual(result["engine_status"], "degraded")
        self.assertEqual(result["ranked_queue"], [])
        self.assertEqual(result["source_health"]["ranking"], "unavailable")
        self.assertIn(GUL, result["next_assessments"]["by_dma"])

    def test_crew_exception_preserves_priority_order_and_marks_feasibility_unavailable(self):
        with patch("ai.engine.attach_crew_recommendations", side_effect=RuntimeError("injected")), self.assertLogs("ai.engine", "WARNING"):
            result = run_intelligence(self.snapshot, BASE_REPLAY)
        self.assertEqual(result["engine_status"], "degraded")
        self.assertEqual(result["failed_roles"][0]["role"], "crew")
        self.assertEqual(
            [(row["rank"], row["dma_id"], row["priority_score"]) for row in result["ranked_queue"]],
            [(row["rank"], row["dma_id"], row["priority_score"]) for row in self.baseline["ranked_queue"]],
        )
        for item in result["ranked_queue"]:
            self.assertEqual(item["assignment_status"], "feasibility_unavailable")
            self.assertIsNone(item["suggested_crew_id"])
            self.assertTrue(item["review_required"])
