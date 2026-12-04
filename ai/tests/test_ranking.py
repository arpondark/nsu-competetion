"""MCDA and full ranking replay tests using normalized source fixtures."""

import json
import unittest
from dataclasses import replace
from datetime import datetime, timedelta
from itertools import permutations
from unittest.mock import patch

from ai.crew_assignment import Crew, CrewCommitment
from ai.fusion import RoleFailure, fuse_evidence
from ai.generate_history import PACK_DIR
from ai.ranking import CriticalSite, DmaRecord, RankingConfig, WorkOrderSnapshot, rank_investigations
from ai.tests import test_fusion
from ai.tests.test_phase2 import files_digest, read_csv

DMA = test_fusion.DMA
REPLAY = test_fusion.REPLAY
HOUR = timedelta(hours=1)
MASTER = DmaRecord(DMA, "Fixture ward", "TST", 42000)


def order(wo_id="WO-TEST", *, dma=DMA, age=20, sla=36, **kwargs):
    return replace(WorkOrderSnapshot(wo_id, dma, REPLAY - age * HOUR, "suspected_leak", "open", sla, "owner_role"), **kwargs)


def profile(t=None, h=None, c=None, **kwargs):
    return test_fusion.run_fusion(
        test_fusion.stable() if t is None else t,
        test_fusion.no_pressure() if h is None else h,
        test_fusion.no_reports() if c is None else c,
        **kwargs,
    )


def row(assessment=None, *, sites=(), orders=(), master=MASTER, config=RankingConfig(), **kwargs):
    return rank_investigations(
        [master], replay_at=REPLAY, fused_assessments={master.dma_id: assessment},
        critical_sites=sites, work_orders=orders, config=config, **kwargs,
    )[0]


def action(item):
    return item["recommended_action"]["code"]


def keyed(queue):
    return {item["dma_id"]: item for item in queue}


class RankingFixtures(unittest.TestCase):
    def test_priority_bounds_and_score_trace(self):
        c = RankingConfig(population_cap=1000)
        severe = profile(
            test_fusion.temporal(100, codes=("suspected_physical_loss", "demand_like_increase", "combined_stress"), balance=1000),
            test_fusion.hydraulic(100), test_fusion.citizen(100),
        )
        result = row(severe, config=c, orders=[order(age=500, sla=-3, status="escalated")],
                     sites=[CriticalSite("S1", DMA, "Hospital", "hospital")])
        self.assertEqual(result["priority_score"], 100.0)
        self.assertEqual(result["priority_level"], "critical")
        self.assertEqual(
            {key: item["contribution"] for key, item in result["priority_components"].items()},
            {"intelligence_urgency": 55.0, "work_order_urgency": 25.0, "potential_impact": 20.0},
        )
        zero = row(None, master=replace(MASTER, population_est=None), sites=None, orders=None)
        self.assertEqual(zero["priority_score"], 0)
        self.assertIsNone(zero["physical_loss_score"])
        self.assertIsNone(zero["priority_components"]["potential_impact"]["score"])

    def test_stable_sort_and_id_tie_break(self):
        a = DmaRecord("DMA-TST-002", "A ward", "TST", 30000)
        b = DmaRecord("DMA-TST-003", "B ward", "TST", 30000)
        result = rank_investigations([b, a, a], replay_at=REPLAY, fused_assessments={}, work_orders=[], critical_sites=[])
        other = rank_investigations([a, b], replay_at=REPLAY, fused_assessments={}, work_orders=[], critical_sites=[])
        self.assertEqual(result, other)
        self.assertEqual([(item["rank"], item["dma_id"]) for item in result], [(1, a.dma_id), (2, b.dma_id)])

    def test_hospital_increases_exposure_without_stacking_sites(self):
        a = row(profile(), sites=[CriticalSite("S1", DMA, "School", "school")])
        b = row(profile(), sites=[CriticalSite("S2", DMA, "Hospital", "hospital")])
        c = row(profile(), sites=[CriticalSite("S2", DMA, "Hospital", "hospital"),
                                  CriticalSite("S3", DMA, "Clinic", "clinic")])
        self.assertGreater(b["priority_score"], a["priority_score"])
        self.assertEqual(b["priority_score"], c["priority_score"])
        self.assertEqual(c["potential_impact"]["dma_population_estimate"], 42000)
        self.assertEqual(c["potential_impact"]["components"]["critical_site_exposure"]["score"], 100)
        self.assertIn("unverified", c["potential_impact"]["basis"])

    def test_workload_uses_supplied_sla_and_one_lead_order(self):
        high = order(sla=12)
        low = order("WO-LOW", sla=100)
        primary = row(profile(), orders=[high])
        both = row(profile(), orders=[low, high])
        weaker = row(profile(), orders=[low])
        self.assertEqual(primary["priority_score"], both["priority_score"])
        self.assertGreater(primary["priority_score"], weaker["priority_score"])
        lead = both["work_order_context"]["active_work_orders"][0]
        self.assertEqual(lead["wo_id"], high.wo_id)
        self.assertEqual(lead["sla_hours_remaining"], 12)
        self.assertEqual(lead["age_hours"], 20)
        self.assertEqual(lead["urgency_components"]["supplied_sla"]["score"], 90)

    def test_missing_work_order_data_differs_from_empty_authoritative_list(self):
        unavailable = row(profile(), sites=None, orders=None)
        known_empty = row(profile(), orders=[], sites=[])
        self.assertIsNone(unavailable["priority_components"]["work_order_urgency"]["score"])
        self.assertIsNone(unavailable["potential_impact"]["components"]["critical_site_exposure"]["score"])
        self.assertEqual(known_empty["priority_components"]["work_order_urgency"]["score"], 0)
        no_sla = row(profile(), orders=[order(sla=None)])
        lead = no_sla["work_order_context"]["active_work_orders"][0]
        self.assertIsNone(lead["urgency_components"]["supplied_sla"]["contribution"])

    def test_closed_order_preserves_metadata_and_lowers_workload_only(self):
        fusion = profile(test_fusion.temporal(), test_fusion.hydraulic())
        active = order()
        closed = replace(active, status="closed", closed_at=REPLAY, resolution_code="clamped", notes="Source closure note.")
        before, after = row(fusion, orders=[active]), row(fusion, orders=[closed])
        self.assertLess(after["priority_score"], before["priority_score"])
        self.assertEqual(after["physical_loss_score"], before["physical_loss_score"])
        self.assertEqual(after["priority_components"]["intelligence_urgency"], before["priority_components"]["intelligence_urgency"])
        self.assertEqual(after["existing_owner"], active.assignee_role)
        self.assertEqual(after["work_order_context"]["closed_work_orders"][0]["resolution_code"], "clamped")
        self.assertEqual(after["work_order_context"]["owner_order_status"], "closed")

    def test_independent_temporal_hydraulic_and_citizen_ablation(self):
        temporal_only = profile(test_fusion.temporal())
        hydraulic_only = profile(h=test_fusion.hydraulic())
        citizen_only = profile(c=test_fusion.citizen())
        quiet = row(profile())
        for assessment, expected in (
            (temporal_only, "investigate_suspected_loss"),
            (hydraulic_only, "obtain_fresh_pressure"),
            (citizen_only, "verify_reported_service"),
        ):
            with self.subTest(role=expected):
                changed = row(assessment)
                self.assertGreater(changed["priority_score"], quiet["priority_score"])
                self.assertNotEqual(action(changed), action(quiet))
                self.assertEqual(action(changed), expected)

    def test_low_confidence_does_not_attenuate_action_urgency(self):
        assessment = profile(test_fusion.temporal(100), c=test_fusion.citizen(30))
        medium = dict(assessment, confidence={"physical_loss": "moderate", "service_concern": "moderate"})
        low = dict(assessment, confidence={"physical_loss": "low", "service_concern": "low"})
        a, b = row(medium), row(low)
        self.assertEqual(a["priority_score"], b["priority_score"])
        self.assertNotEqual(a["confidence"], b["confidence"])
        self.assertTrue(b["review_required"])

    def test_work_order_owner_does_not_change_when_suggesting_another_crew(self):
        team = Crew("CREW-OTHER", "Acoustic", "acoustic_survey", "day", REPLAY - HOUR, REPLAY + HOUR,
                    "available", "alternate_role", "TST", 2)
        result = row(profile(test_fusion.temporal()), orders=[order()], crews=[team])
        self.assertEqual(result["existing_owner"], "owner_role")
        self.assertEqual(result["suggested_crew_id"], "CREW-OTHER")
        self.assertEqual(result["suggested_assignee_role"], "alternate_role")
        self.assertEqual(result["assignment_status"], "conditional")

    def test_crew_changes_feasibility_only_and_computes_known_capacity(self):
        assessment = profile(test_fusion.temporal())
        missing = row(assessment)
        team = Crew("CREW-A", "Acoustic", "acoustic_survey", "day", REPLAY - HOUR, REPLAY + HOUR, "available", max_jobs_per_shift=2)
        entry = CrewCommitment("CREW-A", team.shift_start, REPLAY, 1, False)
        available = row(assessment, crews=[team], commitments=[entry])
        exhausted = row(assessment, crews=[team], commitments=[replace(entry, committed_jobs=2)])
        self.assertEqual({missing["priority_score"], available["priority_score"], exhausted["priority_score"]}, {missing["priority_score"]})
        self.assertEqual(missing["assignment_status"], "roster_unavailable")
        self.assertEqual(available["assignment_status"], "suggested")
        self.assertEqual(exhausted["assignment_status"], "no_suitable_crew")
        self.assertEqual(available["crew_eligibility"]["candidates"][0]["known_remaining_jobs_after_suggestion"], 0)

    def test_role_failure_keeps_other_inputs_and_requests_verification(self):
        assessment = profile(c=test_fusion.citizen(), failures={"hydraulic": RoleFailure("timeout", "Sensor worker timed out.")})
        result = row(assessment)
        self.assertEqual(result["service_concern_score"], 75)
        self.assertEqual(result["unavailable_roles"][0]["code"], "timeout")
        self.assertEqual(action(result), "verify_reported_service")
        self.assertTrue(result["review_required"])
        self.assertEqual(result["ranking_mode"], "mcda")

    def test_conflicting_roster_blocks_suggestions_without_erasing_priority(self):
        assessment = profile(test_fusion.temporal())
        team = Crew("CREW-OVERLAP", "Acoustic", "acoustic_survey", "day", REPLAY - HOUR, REPLAY + HOUR, "available")
        conflicted = row(assessment, crews=[team, replace(team, shift_start=REPLAY - HOUR / 2)])
        self.assertEqual(conflicted["priority_score"], row(assessment)["priority_score"])
        self.assertEqual(conflicted["assignment_status"], "roster_invalid")
        self.assertIsNone(conflicted["suggested_crew_id"])

    def test_fusion_failure_falls_back_to_validated_work_and_impact(self):
        with patch("ai.fusion._assemble", side_effect=ArithmeticError):
            failure = profile()
        clinic = [CriticalSite("S1", DMA, "Clinic", "clinic")]
        failed = row(failure, orders=[order()], sites=clinic)
        missing = row(None, orders=[order()], sites=clinic)
        self.assertEqual(failed["priority_score"], missing["priority_score"])
        self.assertEqual(failed["ranking_mode"], "operational_fallback")
        self.assertIsNone(failed["priority_components"]["intelligence_urgency"]["score"])
        self.assertIsNone(failed["physical_loss_score"])
        self.assertTrue(failed["review_required"])
        self.assertEqual(action(failed), "manual_assessment")

    def test_missing_work_order_feed_can_reuse_active_fusion_context(self):
        wo = order()
        context = {"active_work_orders": [{
            "wo_id": wo.wo_id, "dma_id": DMA, "opened_at": test_fusion.stamp(wo.opened_at),
            "type": wo.type, "status": wo.status, "assignee_role": wo.assignee_role,
            "sla_hours_remaining": wo.sla_hours_remaining,
        }]}
        result = row(profile(operational_context=context), orders=None)
        self.assertEqual(result["work_order_context"]["active_count"], 1)
        self.assertEqual(result["existing_owner"], wo.assignee_role)

    def test_future_fusion_measurements_and_case_updates_do_not_leak(self):
        fused = profile(test_fusion.temporal())
        later = REPLAY + HOUR
        future = dict(fused, replay_at=test_fusion.stamp(later))
        result = row(future, orders=[order("FUTURE", age=-1)])
        self.assertEqual(result["ranking_mode"], "operational_fallback")
        self.assertIsNone(result["physical_loss_score"])
        self.assertEqual(result["work_order_context"]["active_count"], 0)
        old = order("OLD")
        update = replace(old, status="closed", closed_at=later, available_at=later)
        pre = row(fused, orders=[old, update])
        self.assertEqual(pre["work_order_context"]["active_count"], 1)
        self.assertEqual(pre["work_order_context"]["closed_work_orders"], [])

    def test_historical_verification_preserves_score_as_null_and_uses_a_separate_basis(self):
        fusion = profile()
        fusion.update(
            physical_loss_score=None, data_status="degraded", review_required=True,
            risk_patterns=[{"code": "degraded_data"}, {"code": "unresolved_historical_concern"}],
            historical_evidence=[{"source": "temporal", "risk_score": 80.0,
                                  "risk_patterns": ["suspected_physical_loss"],
                                  "observed_at": test_fusion.stamp(REPLAY - HOUR)}],
        )
        result = row(fusion)
        self.assertIsNone(result["physical_loss_score"])
        self.assertEqual(action(result), "degraded_data_verification")
        self.assertEqual(result["priority_components"]["intelligence_urgency"]["score"], 77)
        self.assertEqual(result["historical_evidence"][0]["risk_score"], 80)
        self.assertEqual(result, json.loads(json.dumps(result, allow_nan=False)))


class RankingReplays(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.original_hashes = files_digest(PACK_DIR)
        cls.replays = test_fusion.FusionReplayTests()
        cls.replays.setUpClass()
        samples = PACK_DIR / "samples"
        cls.master = [
            DmaRecord(row["dma_id"], row["name"], row["zone_code"], int(row["population_est"]))
            for row in read_csv(samples / "dma_master.csv")
        ]
        cls.sites = [
            CriticalSite(row["site_id"], row["dma_id"], row["name"], row["site_type"])
            for row in read_csv(samples / "critical_sites.csv")
        ]
        cls.orders = [
            WorkOrderSnapshot(row["wo_id"], row["dma_id"], datetime.fromisoformat(row["opened_at"]),
                              row["type"], row["status"], float(row["sla_hours_remaining"]),
                              None if row["assignee_role"] in ("", "null") else row["assignee_role"])
            for row in read_csv(samples / "work_orders.csv")
        ]
        cls.roster = [
            Crew(row["crew_id"], row["crew_name"], row["crew_type"], row["shift"],
                 datetime.fromisoformat(row["shift_start"]), datetime.fromisoformat(row["shift_end"]),
                 row["status"], row["assignee_role"], row["base_zone_code"], int(row["max_jobs_per_shift"]))
            for row in read_csv(samples / "crews.csv")
        ]

    @classmethod
    def tearDownClass(cls):
        cls.replays.tearDownClass()
        if files_digest(PACK_DIR) != cls.original_hashes:
            raise AssertionError("Ranking changed a supplied Data Pack file.")

    def queue(self, now=REPLAY, scenarios=(), *, previous_temporal=None, label_change=False, reverse=False):
        previous_temporal = previous_temporal or {}
        fused = {
            dma.dma_id: self.replays.result(
                dma.dma_id, now=now, scenarios=scenarios,
                previous_temporal=previous_temporal.get(dma.dma_id), label_change=label_change,
            )
            for dma in self.master
        }
        orders = self.orders
        patch_row = self.replays.e_patch
        closure = datetime.fromisoformat(patch_row["closed_at"])
        if "E" in scenarios and now >= closure:
            orders = [
                replace(wo, status=patch_row["status"], closed_at=closure,
                        resolution_code=patch_row["resolution_code"], notes=patch_row["notes"])
                if wo.wo_id == patch_row["wo_id"] else wo for wo in orders
            ]
        return rank_investigations(
            self.master[::-1] if reverse else self.master, replay_at=now,
            fused_assessments=dict(reversed(list(fused.items()))) if reverse else fused,
            work_orders=orders[::-1] if reverse else orders, critical_sites=self.sites[::-1] if reverse else self.sites,
            crews=self.roster[::-1] if reverse else self.roster,
        )

    def test_baseline_ranks_all_eight_and_only_one_crew_candidate(self):
        queue = self.queue()
        self.assertEqual(len(queue), 8)
        self.assertEqual(queue, self.queue(reverse=True))
        self.assertEqual(queue, json.loads(json.dumps(queue, allow_nan=False)))
        high = queue[0]
        self.assertEqual(high["dma_id"], "DMA-GUL-014")
        self.assertIn(high["priority_level"], {"high", "critical"})
        self.assertEqual(high["suggested_crew_id"], "CREW-N1")
        self.assertEqual(high["assignment_status"], "conditional")
        self.assertEqual(high["existing_owner"], "crew_lead_night")
        self.assertEqual(sum(item["suggested_crew_id"] is not None for item in queue), 1)
        mirpur = keyed(queue)["DMA-MDP-007"]
        self.assertEqual(mirpur["assignment_status"], "no_suitable_crew")
        self.assertEqual(mirpur["existing_owner"], "zone_engineer_mirpur")

    def test_a_keeps_billing_and_independent_order_context(self):
        result = keyed(self.queue(self.replays.metrics["A"][0].ts, ("A",)))["DMA-JTR-002"]
        self.assertEqual(action(result), "meter_billing_review")
        self.assertEqual(result["work_order_context"]["active_work_orders"][0]["wo_id"], "WO-9155")
        self.assertEqual(result["potential_impact"]["observed_apparent_imbalance"]["signed_value"], -150)
        self.assertIsNone(result["potential_impact"]["components"]["current_positive_imbalance"]["score"])
        self.assertEqual(result["crew_eligibility"]["required_skill"], "meter_audit")
        self.assertIsNone(result["suggested_crew_id"])

    def test_b_service_priority_rises_with_stable_temporal_measurements(self):
        before = keyed(self.queue())["DMA-DHN-003"]
        after = keyed(self.queue(scenarios=("B",)))["DMA-DHN-003"]
        self.assertEqual(after["physical_loss_score"], 0)
        self.assertEqual(after["service_concern_score"], 71.9324)
        self.assertGreater(after["priority_score"], before["priority_score"])
        self.assertLess(after["rank"], before["rank"])
        self.assertEqual(action(after), "verify_reported_service")
        self.assertEqual(after["crew_eligibility"]["required_skill"], "pressure_survey")
        self.assertTrue(after["review_required"])

    def test_c_keeps_urgent_investigations_and_unaffected_scores(self):
        before = keyed(self.queue())
        after = keyed(self.queue(scenarios=("C",)))
        for dma in ("DMA-GUL-014", "DMA-MDP-007"):
            item = after[dma]
            self.assertIsNone(item["physical_loss_score"])
            self.assertEqual(item["confidence"]["physical_loss"], "low")
            self.assertEqual(action(item), "degraded_data_verification")
            self.assertIn(item["priority_level"], {"high", "critical"})
            self.assertTrue(item["historical_evidence"])
            self.assertTrue(item["review_required"])
        dhn = "DMA-DHN-003"
        self.assertEqual(before[dhn]["priority_score"], after[dhn]["priority_score"])
        self.assertEqual(before[dhn]["confidence"], after[dhn]["confidence"])

    def test_b_c_replay_order_and_repeated_imports(self):
        snapshots = [
            self.queue(scenarios=sequence)
            for sequence in (*permutations(("B", "C")), ("B", "C", "B", "C"))
        ]
        self.assertEqual(snapshots[0], snapshots[1])
        self.assertEqual(snapshots[0], snapshots[2])

    def test_d_combined_stress_is_high_urgency_despite_reliability_discount(self):
        result = keyed(self.queue(self.replays.metrics["D"][-1].ts, ("D",)))["DMA-MDP-007"]
        self.assertEqual(result["physical_loss_score"], 30)
        self.assertEqual(result["priority_components"]["intelligence_urgency"]["score"], 100)
        self.assertEqual(action(result), "combined_demand_loss_investigation")
        self.assertIn(result["priority_level"], {"high", "critical"})
        self.assertEqual(result["confidence"]["physical_loss"], "low")
        self.assertEqual(result["assignment_status"], "no_shift_coverage")

    def test_e_closure_context_and_later_normalization_are_separate(self):
        dma = "DMA-GUL-014"
        closure_at = datetime.fromisoformat(self.replays.e_patch["closed_at"])
        before = keyed(self.queue(closure_at))[dma]
        closed = keyed(self.queue(closure_at, ("E",)))[dma]
        prior_temporal = self.replays.role_results(dma, now=closure_at)[0]
        normalized = keyed(self.queue(
            self.replays.metrics["E"][0].ts, ("E",), previous_temporal={dma: prior_temporal},
        ))[dma]
        self.assertEqual(closed["physical_loss_score"], before["physical_loss_score"])
        self.assertLess(closed["priority_score"], before["priority_score"])
        self.assertEqual(closed["work_order_context"]["active_count"], 0)
        self.assertEqual(closed["existing_owner"], before["existing_owner"])
        self.assertEqual(closed["work_order_context"]["closed_work_orders"][0]["resolution_code"], "leak_repaired")
        self.assertEqual(closed["work_order_context"]["closed_work_orders"][0]["closed_at"], "2025-12-01T20:15:00Z")
        self.assertLess(normalized["priority_score"], closed["priority_score"])
        self.assertEqual(action(normalized), "obtain_fresh_pressure")
        self.assertTrue(any(entry["source"] == "citizen" for entry in normalized["historical_evidence"]))

    def test_future_early_replays_and_changed_labels_preserve_baseline(self):
        self.assertEqual(self.queue(), self.queue(scenarios=("A", "D", "E"), label_change=True))
