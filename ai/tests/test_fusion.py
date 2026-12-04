"""Independent policy tests and point-in-time replays of the supplied pack."""

import json
import unittest
from copy import deepcopy
from dataclasses import replace
from datetime import datetime, timedelta
from itertools import permutations
from unittest.mock import patch

from ai.features import calculate_features
from ai.fusion import FusionConfig, RoleFailure, fuse_evidence
from ai.generate_history import PACK_DIR
from ai.models.hydraulic import assess_hydraulic
from ai.models.temporal import assess_temporal
from ai.tests import test_complaints, test_hydraulic, test_temporal
from ai.tests.test_phase2 import files_digest, metric, read_csv

DMA = "DMA-TST-001"
REPLAY = datetime.fromisoformat("2025-12-01T18:00:00Z")
SCENARIOS = PACK_DIR / "scenarios"
HOUR = timedelta(hours=1)


def stamp(value):
    return value.isoformat().replace("+00:00", "Z")


def patterns(result):
    return {item["code"] for item in result["risk_patterns"]}


def measured(name, value, unit, when=REPLAY):
    return {"measurement": name, "value": value, "unit": unit, "observed_at": stamp(when)}


def temporal(score=80, *, codes=("suspected_physical_loss",), reliability="moderate", synthetic=0,
             time=REPLAY, night=22, balance=80, status="current"):
    return {
        "dma_id": DMA, "role": "temporal_nrw", "replay_at": stamp(REPLAY), "observed_at": stamp(time),
        "risk_score": score, "data_status": status, "reliability": reliability,
        "risk_patterns": [{"code": code} for code in codes],
        "baseline_sample_count": 28, "synthetic_baseline_count": synthetic,
        "evidence": [measured("night_flow_kl_h", night, "kL/h", time),
                     measured("apparent_loss_kl", balance, "kL/day", time)],
    }


def hydraulic(score=70, *, age=2, status="current", reliability="moderate"):
    time = REPLAY - age * HOUR
    return {
        "dma_id": DMA, "role": "hydraulic_stress", "replay_at": stamp(REPLAY), "observed_at": stamp(time),
        "risk_score": score, "data_status": status, "reliability": reliability, "selected_event_id": "PE-T1",
        "evidence": [
            {**measured("pressure_kpa", 130, "kPa", time), "source_id": "PE-T1", "source_type": "pressure_event"},
        ],
        "sensor_status": [{"sensor_id": "SNS-T1", "feed_status": "live", "last_live_at": stamp(REPLAY)}],
    }


def citizen(score=75, *, symptoms=("low_water_pressure",), codes=("reported_service_concern",),
            status="current", reliability="moderate"):
    evidence = [{
        "report_id": "RPT-T1", "observed_at": stamp(REPLAY), "symptoms": list(symptoms),
        "channel": "app", "in_recent_window": True, "duplicate": {"kind": "none"},
        "location": {"methods": ["dma_hint"]},
    }]
    return {
        "dma_id": DMA, "role": "citizen_complaints", "replay_at": stamp(REPLAY),
        "observed_at": stamp(REPLAY) if status == "current" else None,
        "risk_score": score, "data_status": status, "reliability": reliability,
        "risk_patterns": [{"code": code} for code in codes],
        "symptom_distribution": dict.fromkeys(symptoms, 1), "evidence": evidence if status == "current" else [],
    }


def no_reports():
    return citizen(0, status="no_reports", reliability="unavailable", codes=(), symptoms=())


def no_pressure():
    result = hydraulic(None, status="unavailable", reliability="unavailable")
    return dict(result, observed_at=None, evidence=[], sensor_status=[], selected_event_id=None)


def stable():
    return temporal(0, codes=("normal",), night=12.4, balance=9.5)


def run_fusion(t=None, h=None, c=None, **kwargs):
    return fuse_evidence(DMA, replay_at=REPLAY, temporal=t, hydraulic=h, citizen=c, **kwargs)


class FusionFixtureTests(unittest.TestCase):
    def test_three_role_agreement_uses_fixed_weights_and_references(self):
        result = run_fusion(temporal(), hydraulic(), citizen())
        self.assertEqual(result["source_weights"], {"temporal": .5, "hydraulic": .3, "citizen": .2})
        self.assertEqual(result["physical_loss_score"], 58.9)
        self.assertEqual(result["service_concern_score"], 75)
        self.assertEqual(result["confidence"]["physical_loss"], "high")
        self.assertEqual(result["evidence_coverage"]["usable_weight"], 1)
        self.assertIn("suspected_physical_loss", patterns(result))
        self.assertTrue(result["review_required"])
        self.assertEqual(result["corroborating_evidence"][0]["sources"], ["temporal", "hydraulic", "citizen"])
        evidence = result["corroborating_evidence"][0]["evidence"]
        self.assertTrue(all(item["source_id"] and item["unit"] and item["observed_at"] for item in evidence))
        self.assertIn("RPT-T1", {item["source_id"] for item in evidence})

    def test_two_sources_agree_without_renormalization(self):
        result = run_fusion(temporal(), hydraulic(), no_reports())
        self.assertEqual(result["physical_loss_score"], 53.65)
        self.assertEqual(result["confidence"]["physical_loss"], "moderate")
        self.assertEqual(result["evidence_coverage"]["usable_weight"], 0.8)
        self.assertEqual(result["corroborating_evidence"][0]["sources"], ["temporal", "hydraulic"])
        self.assertIsNone(result["source_contributions"]["citizen"]["adjusted_physical_points"])

    def test_each_role_materially_changes_outcome_while_others_are_fixed(self):
        t, h, c = temporal(), hydraulic(), citizen()
        full = run_fusion(t, h, c)
        for key, result in {
            "temporal": run_fusion(stable(), h, c),
            "hydraulic": run_fusion(t, no_pressure(), c),
            "citizen": run_fusion(t, h, no_reports()),
        }.items():
            with self.subTest(role=key):
                delta = full["physical_loss_score"] - result["physical_loss_score"]
                self.assertGreater(delta, 5)
        self.assertEqual(full["service_concern_score"], 75)
        self.assertEqual(run_fusion(t, h, no_reports())["service_concern_score"], 0)

    def test_report_conflict_and_old_pressure_are_not_equivalent(self):
        result = run_fusion(stable(), hydraulic(age=34), citizen())
        self.assertEqual(result["physical_loss_score"], 0)
        self.assertEqual(result["service_concern_score"], 75)
        self.assertEqual(result["confidence"]["physical_loss"], "low")
        self.assertEqual([x["kind"] for x in result["conflicting_evidence"]], ["report_measurement_mismatch"])
        self.assertEqual(result["source_assessments"]["hydraulic"]["state"], "historical")
        self.assertFalse(result["corroborating_evidence"])
        self.assertIn("verification_first", patterns(result))
        self.assertIn("fresh pressure", result["recommended_action"])

    def test_current_pressure_disagrees_with_stable_balance_on_attribution(self):
        result = run_fusion(stable(), hydraulic(), no_reports())
        self.assertEqual([item["kind"] for item in result["conflicting_evidence"]], ["hydraulic_temporal_disagreement"])
        self.assertIn("hydraulic_concern", patterns(result))
        self.assertNotIn("suspected_physical_loss", patterns(result))

    def test_complaint_only_service_concern_is_not_physical_loss(self):
        result = run_fusion(
            temporal(None, status="insufficient_history", reliability="unavailable", codes=("insufficient_history",)),
            no_pressure(), citizen(symptoms=("suspected_leakage",)),
        )
        self.assertIsNone(result["physical_loss_score"])
        self.assertEqual(result["service_concern_score"], 75)
        self.assertEqual(result["evidence_coverage"]["physical_evidence_roles"], [])
        self.assertFalse(result["conflicting_evidence"])
        self.assertIn("report_driven_service_concern", patterns(result))
        self.assertNotIn("suspected_physical_loss", patterns(result))

    def test_stable_zero_missing_scores_and_quiet_feed_are_distinct(self):
        normal = run_fusion(stable(), no_pressure(), no_reports())
        missing = run_fusion(temporal(None, codes=()), no_pressure(), no_reports())
        self.assertEqual(normal["physical_loss_score"], 0.0)
        self.assertEqual(normal["source_contributions"]["temporal"]["adjusted_physical_points"], 0)
        self.assertEqual(normal["evidence_coverage"]["physical_evidence_weight"], .5)
        self.assertEqual(normal["source_assessments"]["citizen"]["state"], "no_report_activity")
        self.assertEqual(normal["confidence"]["service_concern"], "unavailable")
        self.assertFalse(normal["review_required"])
        self.assertIn("routine_monitoring", patterns(normal))
        self.assertIsNone(missing["physical_loss_score"])
        self.assertIsNone(missing["source_contributions"]["temporal"]["adjusted_physical_points"])
        self.assertTrue(missing["review_required"])

    def test_demand_alone_is_non_supporting_and_combined_preserves_loss(self):
        demand = run_fusion(temporal(60, codes=("demand_like_increase",)), no_pressure(), no_reports())
        self.assertIsNone(demand["physical_loss_score"])
        self.assertEqual(demand["source_assessments"]["temporal"]["original_score"], 60)
        self.assertIn("demand_like_increase", patterns(demand))
        combined = run_fusion(
            temporal(codes=("suspected_physical_loss", "demand_like_increase", "combined_stress")),
            no_pressure(), no_reports(),
        )
        self.assertEqual(combined["physical_loss_score"], 40)
        self.assertTrue({"combined_stress", "suspected_physical_loss"} <= patterns(combined))

    def test_synthetic_majority_caps_confidence_and_reliability(self):
        result = run_fusion(temporal(100, reliability="limited", synthetic=25), hydraulic(100), citizen(100))
        self.assertEqual(result["reliability_factors"]["temporal"]["effective"], .6)
        self.assertEqual(result["confidence"]["physical_loss"], "moderate")
        self.assertIn("predominantly_synthetic_temporal_baseline", result["confidence_reasons"]["physical_loss"])
        only = run_fusion(temporal(100), no_pressure(), no_reports())
        self.assertEqual(only["confidence"]["physical_loss"], "low")
        self.assertEqual(only["physical_loss_score"], 50)

    def test_duplicate_heavy_and_ambiguous_complaints_reduce_reliability(self):
        complaint = citizen(codes=("reported_service_concern", "duplicate_heavy", "ambiguous_complaints"))
        result = run_fusion(temporal(), hydraulic(), complaint)
        self.assertEqual(result["service_concern_score"], 75)
        self.assertEqual(result["confidence"]["service_concern"], "low")
        self.assertEqual(result["reliability_factors"]["citizen"]["effective"], .35)

    def test_old_live_reading_never_becomes_current_pressure_support(self):
        result = run_fusion(temporal(), hydraulic(99, age=24), citizen())
        src = result["source_assessments"]["hydraulic"]
        self.assertEqual(src["original_score"], 99)
        self.assertIsNone(src["current_score"])
        self.assertEqual(src["evidence_scope"], "historical")
        self.assertEqual(src["details"]["sensor_status"][0]["last_live_at"], stamp(REPLAY))
        self.assertEqual(result["historical_evidence"][0]["observed_at"], stamp(REPLAY - 24 * HOUR))
        self.assertFalse(any("hydraulic" in entry["sources"] for entry in result["corroborating_evidence"]))

    def test_current_pressure_does_not_offer_other_historical_events_as_fresh(self):
        result = hydraulic()
        old_time = stamp(REPLAY - 28 * HOUR)
        result["pressure_events"] = [
            {"event_id": "PE-T1", "observed_at": stamp(REPLAY - 2 * HOUR), "evidence_status": "current"},
            {"event_id": "PE-OLD", "observed_at": old_time, "evidence_status": "current"},
        ]
        result["evidence"].append({
            **measured("pressure_kpa", 125, "kPa", REPLAY - 28 * HOUR),
            "source_id": "PE-OLD", "source_type": "pressure_event",
        })
        output = run_fusion(temporal(), result, citizen())
        self.assertNotIn("PE-OLD", {item["source_id"] for item in output["source_assessments"]["hydraulic"]["evidence"]})
        self.assertEqual(output["historical_evidence"][0]["evidence"][0]["source_id"], "PE-OLD")

    def test_failures_each_continue_and_expose_structured_reason(self):
        for key in ("temporal", "hydraulic", "citizen"):
            with self.subTest(role=key):
                result = run_fusion(temporal(), hydraulic(), citizen(), failures={
                    key: RoleFailure("worker_timeout", "The worker did not return by the replay deadline."),
                })
                self.assertEqual(result["unavailable_roles"][0]["source"], key)
                self.assertEqual(result["unavailable_roles"][0]["code"], "worker_timeout")
                self.assertLess(result["evidence_coverage"]["usable_weight"], 1)
                self.assertEqual(result["data_status"], "degraded")
                self.assertTrue(result["review_required"])
                self.assertIsNotNone(result["physical_loss_score"])
                self.assertEqual(result["confidence"]["physical_loss"], "low")

    def test_all_unavailable_and_missing_workers_require_review(self):
        result = run_fusion(failures={key: RoleFailure("down", "Worker is down.") for key in ("temporal", "hydraulic", "citizen")})
        self.assertIsNone(result["physical_loss_score"])
        self.assertIsNone(result["service_concern_score"])
        self.assertEqual(result["evidence_coverage"]["usable_weight"], 0)
        self.assertEqual(result["confidence"]["physical_loss"], "unavailable")
        self.assertEqual(len(result["unavailable_roles"]), 3)
        self.assertTrue(result["review_required"])
        missing = run_fusion(stable(), None, no_reports())
        self.assertEqual(missing["unavailable_roles"][0]["status"], "missing")
        self.assertTrue(missing["review_required"])

    def test_internal_failure_preserves_validated_operational_context(self):
        order = {"wo_id": "WO-TEST", "dma_id": DMA, "opened_at": stamp(REPLAY - HOUR),
                 "type": "pressure_survey", "status": "assigned", "assignee_role": "survey", "sla_hours_remaining": 3}
        with patch("ai.fusion._assemble", side_effect=ArithmeticError("private error details")):
            result = run_fusion(temporal(), hydraulic(), citizen(), operational_context={"active_work_orders": [order]})
        self.assertEqual(result["data_status"], "degraded")
        self.assertEqual(result["operational_context"]["active_work_orders"][0]["wo_id"], "WO-TEST")
        self.assertIsNone(result["physical_loss_score"])
        self.assertIn({"code": "fusion_evaluation_failed", "error_type": "ArithmeticError"}, result["fusion_errors"])
        self.assertNotIn("private error details", json.dumps(result))
        self.assertTrue(result["review_required"])

    def test_future_wrong_dma_and_malformed_inputs_are_rejected_per_role(self):
        future = temporal()
        future["evidence"][0]["observed_at"] = stamp(REPLAY + HOUR)
        hydro = dict(hydraulic(), dma_id="DMA-OTH-001")
        bad = dict(citizen(), risk_score=float("nan"))
        result = run_fusion(future, hydro, bad)
        self.assertEqual({item["source"] for item in result["unavailable_roles"]}, {"temporal", "hydraulic", "citizen"})
        self.assertTrue(all(item["status"] == "invalid" for item in result["unavailable_roles"]))
        self.assertIsNone(result["physical_loss_score"])
        self.assertEqual(result, json.loads(json.dumps(result, allow_nan=False)))

    def test_outdated_role_snapshot_is_historical_not_rescored(self):
        old = temporal()
        old_time = stamp(REPLAY - HOUR)
        old = dict(old, replay_at=old_time, observed_at=old_time, evidence=[
            dict(item, observed_at=old_time) for item in old["evidence"]
        ])
        result = run_fusion(old, no_pressure(), no_reports())
        self.assertEqual(result["source_assessments"]["temporal"]["state"], "outdated_snapshot")
        self.assertIsNone(result["physical_loss_score"])
        self.assertEqual(result["historical_evidence"][0]["risk_score"], 80)
        self.assertTrue(result["review_required"])

    def test_bounded_deterministic_strict_json_and_evidence_order(self):
        for score in (0, 10, 35, 79, 100):
            t, h, c = temporal(score), hydraulic(score), citizen(score)
            initial = run_fusion(t, h, c)
            t = dict(t, evidence=list(reversed(t["evidence"])), risk_patterns=list(reversed(t["risk_patterns"])))
            self.assertEqual(initial, run_fusion(t, h, c))
            self.assertEqual(initial, json.loads(json.dumps(initial, allow_nan=False)))
            for field in ("physical_loss_score", "service_concern_score"):
                if initial[field] is not None:
                    self.assertTrue(0 <= initial[field] <= 100)
        config = FusionConfig(temporal_weight=.7, hydraulic_weight=.2, citizen_weight=.1)
        self.assertEqual(run_fusion(temporal(100), no_pressure(), no_reports(), config=config)["physical_loss_score"], 70)


class FusionReplayTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.original_hashes = files_digest(PACK_DIR)
        cls.tempo = test_temporal.TemporalReplayTests()
        cls.tempo.setUpClass()
        cls.hydro = test_hydraulic.HydraulicReplayTests()
        cls.hydro.setUpClass()
        cls.complaints = test_complaints.ComplaintReplayTests()
        cls.complaints.setUpClass()
        cls.c = cls.hydro.scenario_c
        cls.c_flags = {row["dma_id"]: tuple(row["data_quality_flags"]) for row in cls.c["dma_metric_overlay"]}
        cls.c_time = datetime.fromisoformat(cls.c["dma_metric_overlay"][0]["ts"])
        cls.metrics = {
            scenario: [metric(row, source="scenario") for row in read_csv(SCENARIOS / folder / name)]
            for scenario, folder, name in (
                ("A", "scenario_a_billing_spike", "dma_metrics_overlay.csv"),
                ("B", "scenario_b_report_flood", "dma_metrics_overlay.csv"),
                ("D", "scenario_d_combined_stress", "dma_metrics_overlay.csv"),
                ("E", "scenario_e_case_closure", "dma_metrics_normalize.csv"),
            )
        }
        cls.e_patch = json.loads(
            (SCENARIOS / "scenario_e_case_closure" / "work_order_update.json").read_text(encoding="utf-8")
        )

    @classmethod
    def tearDownClass(cls):
        if files_digest(PACK_DIR) != cls.original_hashes:
            raise AssertionError("A supplied Data_Pack file was altered by fusion replays.")

    def role_results(self, dma, now=REPLAY, scenarios=(), *, label_change=False):
        rows = self.tempo.starter
        if label_change:
            rows = [metric(dict(row, ground_truth_tag="changed-for-test")) for row in self.tempo.starter_rows]
        readings = { (row.dma_id, row.ts): row for row in rows + self.tempo.generated }
        reports = list(self.complaints.starter)
        updates = []
        orders = self.hydro.orders
        for scenario in scenarios:
            for row in self.metrics.get(scenario, []):
                readings[row.dma_id, row.ts] = row
            if scenario == "B":
                reports.extend(self.complaints.burst)
            if scenario == "C":
                updates.extend(self.hydro.c_updates)
            if scenario == "E":
                closed_at = datetime.fromisoformat(self.e_patch["closed_at"])
                if closed_at <= now:
                    orders = [
                        replace(order, status=self.e_patch["status"], closed_at=closed_at)
                        if order.wo_id == self.e_patch["wo_id"] else order for order in orders
                    ]

        history = list(readings.values())
        current = max(
            (row for row in history if row.dma_id == dma and row.ts <= now and row.source != "generated"),
            key=lambda row: row.ts,
        )
        prev_t = prev_h = None
        if "C" in scenarios and dma in self.c_flags and now >= self.c_time:
            before = self.c_time - timedelta(seconds=1)
            prev_t, prev_h, _ = self.role_results(dma, now=before)
            current = replace(current, data_quality_flags=self.c_flags[dma])
        features = calculate_features(current, history, replay_at=now)
        t = assess_temporal(features, previous_assessment=prev_t)
        h = assess_hydraulic(
            dma, replay_at=now, pressure_events=self.hydro.pressure, sensor_updates=updates,
            work_orders=orders, previous_assessment=prev_h,
        )
        c = test_complaints.assess_complaints(
            reports, replay_at=now, dma_master=self.complaints.master,
            landmarks=self.complaints.landmarks, boundaries=self.complaints.boundaries,
        )["by_dma"][dma]
        return t, h, c

    def result(self, dma, now=REPLAY, scenarios=(), previous_temporal=None, label_change=False):
        t, h, c = self.role_results(dma, now, scenarios, label_change=label_change)
        return fuse_evidence(dma, replay_at=now, temporal=t, hydraulic=h, citizen=c, previous_temporal=previous_temporal)

    def test_baseline_all_eight_dmas(self):
        results = {entry.dma_id: self.result(entry.dma_id) for entry in self.complaints.master}
        self.assertEqual(len(results), 8)
        self.assertIn("gradual_loss_increase", patterns(results["DMA-GUL-014"]))
        self.assertIn("suspected_physical_loss", patterns(results["DMA-MDP-007"]))
        self.assertIn("routine_monitoring", patterns(results["DMA-DHN-003"]))
        self.assertIsNone(results["DMA-JTR-002"]["physical_loss_score"])
        self.assertEqual(results["DMA-JTR-002"]["operational_context"]["active_work_orders"][0]["wo_id"], "WO-9155")

    def test_scenario_a_keeps_billing_values_and_existing_case(self):
        dma = "DMA-JTR-002"
        result = self.result(dma, now=self.metrics["A"][0].ts, scenarios=("A",))
        self.assertTrue({"billing_artifact", "verification_first"} <= patterns(result))
        self.assertIsNone(result["physical_loss_score"])
        self.assertEqual(result["operational_context"]["active_work_orders"][0]["wo_id"], "WO-9155")
        event = next(item for item in result["risk_patterns"] if item["code"] == "billing_artifact")
        self.assertTrue(any(item["value"] == -150 and item["unit"] == "kL/day" for item in event["evidence"]))
        self.assertIn("meter totals", result["recommended_action"])

    def test_scenario_b_preserves_service_and_limits_attribution(self):
        result = self.result("DMA-DHN-003", scenarios=("B",))
        self.assertEqual(result["service_concern_score"], 71.9324)
        self.assertEqual(result["physical_loss_score"], 0)
        self.assertEqual(result["confidence"]["physical_loss"], "low")
        self.assertEqual(result["confidence"]["service_concern"], "low")
        self.assertTrue({"report_driven_service_concern", "verification_first"} <= patterns(result))
        self.assertEqual(result["source_assessments"]["citizen"]["details"]["raw_report_count"], 10)
        self.assertEqual(result["source_assessments"]["hydraulic"]["state"], "historical")
        mismatch = result["conflicting_evidence"][0]
        self.assertEqual(mismatch["kind"], "report_measurement_mismatch")
        self.assertTrue(any(item["measurement"] == "night_flow_kl_h" and item["value"] == 12.4 for item in mismatch["evidence"]))
        self.assertTrue(any(item["measurement"] == "apparent_loss_kl" and item["value"] == 9.5 for item in mismatch["evidence"]))

    def test_scenario_c_preserves_two_historical_assessments_per_affected_dma(self):
        expected = {
            "DMA-GUL-014": ("stale", "2025-12-01T14:00:00Z", "2025-12-01T14:32:00Z", 142),
            "DMA-MDP-007": ("offline", "2025-11-30T18:00:00Z", "2025-12-01T10:05:00Z", 128),
        }
        for dma, (state, reading_at, last_live_at, value) in expected.items():
            with self.subTest(dma=dma):
                before = self.result(dma, now=self.c_time - timedelta(seconds=1))
                after = self.result(dma, scenarios=("C",))
                self.assertIsNotNone(before["physical_loss_score"])
                self.assertIsNone(after["physical_loss_score"])
                self.assertEqual(after["confidence"]["physical_loss"], "low")
                self.assertEqual(after["data_status"], "degraded")
                self.assertTrue(after["review_required"])
                self.assertIn("unresolved_historical_concern", patterns(after))
                self.assertEqual(after["source_assessments"]["hydraulic"]["state"], state)
                self.assertEqual(after["source_assessments"]["hydraulic"]["observed_at"], reading_at)
                self.assertEqual(after["source_assessments"]["hydraulic"]["details"]["sensor_status"][0]["last_live_at"], last_live_at)
                saved = {entry["source"]: entry for entry in after["historical_evidence"]}
                self.assertEqual(saved["temporal"]["risk_score"], before["source_assessments"]["temporal"]["original_score"])
                self.assertEqual(saved["hydraulic"]["risk_score"], before["source_assessments"]["hydraulic"]["original_score"])
                self.assertTrue(any(item["value"] == value and item["observed_at"] == reading_at for item in saved["hydraulic"]["evidence"]))
                self.assertFalse(after["corroborating_evidence"])
        dhn = self.result("DMA-DHN-003")
        dhn_c = self.result("DMA-DHN-003", scenarios=("C",))
        for key in ("physical_loss_score", "service_concern_score", "confidence", "data_status"):
            self.assertEqual(dhn[key], dhn_c[key])
        self.assertEqual(dhn_c["source_assessments"]["hydraulic"]["observed_at"], "2025-11-30T08:00:00Z")

    def test_scenario_d_keeps_combined_growth_and_sustained_loss(self):
        dma = "DMA-MDP-007"
        initial = self.result(dma)
        combined = self.result(dma, now=self.metrics["D"][-1].ts, scenarios=("D",))
        self.assertTrue({"suspected_physical_loss", "demand_like_increase", "combined_stress"} <= patterns(combined))
        self.assertGreater(combined["physical_loss_score"], initial["physical_loss_score"])

    def test_scenario_e_closure_and_normalization_are_separate(self):
        dma = "DMA-GUL-014"
        closure = datetime.fromisoformat(self.e_patch["closed_at"])
        before = self.result(dma, now=closure)
        closed = self.result(dma, now=closure, scenarios=("E",))
        self.assertEqual(closed["physical_loss_score"], before["physical_loss_score"])
        self.assertEqual(closed["operational_context"]["active_count"], 0)
        self.assertEqual(before["operational_context"]["active_count"], 1)
        prior_t, _, _ = self.role_results(dma, now=closure)
        normalized = self.result(dma, now=self.metrics["E"][0].ts, scenarios=("E",), previous_temporal=prior_t)
        self.assertLess(normalized["physical_loss_score"], closed["physical_loss_score"])
        self.assertIn("improving_measurements", patterns(normalized))
        self.assertIn("hydraulic_concern", patterns(normalized))
        self.assertIn("remaining pressure", normalized["recommended_action"])

    def test_combined_b_c_orders_and_reimports_yield_identical_assessments(self):
        results = [
            {dma.dma_id: self.result(dma.dma_id, scenarios=order) for dma in self.complaints.master}
            for order in (*permutations(("B", "C")), ("B", "C", "B", "C"))
        ]
        self.assertEqual(results[0], results[1])
        self.assertEqual(results[0], results[2])
        g, m, d = (results[0][dma] for dma in ("DMA-GUL-014", "DMA-MDP-007", "DMA-DHN-003"))
        self.assertIn("unresolved_historical_concern", patterns(g))
        self.assertIn("unresolved_historical_concern", patterns(m))
        self.assertIn("report_driven_service_concern", patterns(d))
        self.assertIn("verification_first", patterns(d))

    def test_offline_labels_and_future_replay_rows_do_not_change_fusion(self):
        before = self.result("DMA-GUL-014")
        self.assertEqual(before, self.result("DMA-GUL-014", scenarios=("E",), label_change=True))
        result = self.result("DMA-MDP-007")
        self.assertEqual(result, self.result("DMA-MDP-007", scenarios=("D",), label_change=True))
