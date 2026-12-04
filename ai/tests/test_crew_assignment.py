"""Crew feasibility tests with independent shifts and commitment snapshots."""

import json
import unittest
from dataclasses import replace
from datetime import datetime, timedelta

from ai.crew_assignment import Crew, CrewCommitment, CrewRequest, recommend_crews

START = datetime.fromisoformat("2025-12-01T16:00:00Z")
REPLAY = START + timedelta(hours=2)
END = START + timedelta(hours=10)


def crew(crew_id="CREW-A", **overrides):
    return replace(Crew(
        crew_id, "Fixture team", "acoustic_survey", "night", START, END, "available",
        "night_lead", "TEST", 2,
    ), **overrides)


def request(dma_id="DMA-TST-001", action="investigate_suspected_loss", *, owner="night_lead", zone="TEST"):
    return CrewRequest(dma_id, zone, action, owner)


def suggest(roster, requests=None, *, now=REPLAY, commitments=()):
    return recommend_crews(
        requests if requests is not None else [request()],
        replay_at=now, crews=roster, commitments=commitments,
    )


def one(roster, **kwargs):
    return suggest(roster, **kwargs)["DMA-TST-001"]


class CrewAssignmentTests(unittest.TestCase):
    def test_skill_compatibility_investigation_never_uses_repair(self):
        repair = crew("REPAIR", crew_type="excavation_repair")
        acoustic = crew("SURVEY")
        result = one([repair, acoustic])
        self.assertEqual(result["suggested_crew_id"], "SURVEY")
        self.assertEqual(result["crew_eligibility"]["required_skill"], "acoustic_survey")
        self.assertIn("skill_mismatch", result["crew_eligibility"]["candidates"][0]["reasons"])
        self.assertEqual(one([repair])["assignment_status"], "no_suitable_crew")

    def test_actions_map_to_pressure_meter_and_desk(self):
        roster = [crew("P", crew_type="pressure_survey"), crew("M", crew_type="meter_audit")]
        result = suggest(roster, [
            request("A", action="verify_reported_service"),
            request("B", action="meter_billing_review"),
            request("C", action="routine_monitoring"),
        ])
        self.assertEqual(result["A"]["suggested_crew_id"], "P")
        self.assertEqual(result["B"]["suggested_crew_id"], "M")
        self.assertEqual(result["C"]["assignment_status"], "not_required")

    def test_overnight_shift_boundaries_are_start_inclusive_end_exclusive(self):
        team = crew()
        self.assertEqual(one([team], now=START - timedelta(seconds=1))["assignment_status"], "no_shift_coverage")
        self.assertEqual(one([team], now=START)["suggested_crew_id"], team.crew_id)
        self.assertEqual(one([team], now=datetime.fromisoformat("2025-12-02T00:30:00Z"))["suggested_crew_id"], team.crew_id)
        self.assertEqual(one([team], now=END)["assignment_status"], "no_shift_coverage")
        self.assertEqual(one([team], now=END + timedelta(days=1))["assignment_status"], "no_shift_coverage")
        with self.assertRaisesRegex(ValueError, "shift_end"):
            crew(shift_end=START)

    def test_busy_and_off_shift_candidates_are_ineligible(self):
        result = one([crew("A", status="busy"), crew("B", status="off_shift")])
        self.assertEqual(result["assignment_status"], "no_suitable_crew")
        self.assertIsNone(result["suggested_crew_id"])
        self.assertEqual(
            [item["reasons"] for item in result["crew_eligibility"]["candidates"]],
            [["status_busy"], ["status_off_shift"]],
        )
        self.assertIn("escalate", result["crew_recommendation_reason"])

    def test_capacity_exhausted_and_occupied_now_are_separate_constraints(self):
        team = crew()
        full = CrewCommitment(team.crew_id, START, REPLAY, 2, False)
        busy = replace(full, committed_jobs=1, occupied_now=True)
        for snapshot, reason in ((full, "shift_capacity_exhausted"), (busy, "occupied_by_commitment")):
            with self.subTest(reason=reason):
                result = one([team], commitments=[snapshot])
                self.assertIsNone(result["suggested_crew_id"])
                self.assertIn(reason, result["crew_eligibility"]["candidates"][0]["reasons"])

    def test_provisional_accounting_prevents_simultaneous_assignment(self):
        team = crew()
        snapshot = CrewCommitment(team.crew_id, START, REPLAY, 1, False)
        result = suggest([team], [request("FIRST"), request("SECOND")], commitments=[snapshot])
        self.assertEqual(result["FIRST"]["assignment_status"], "suggested")
        first = result["FIRST"]["crew_eligibility"]["candidates"][0]
        second = result["SECOND"]["crew_eligibility"]["candidates"][0]
        self.assertEqual(first["known_remaining_jobs_before"], 1)
        self.assertEqual(first["known_remaining_jobs_after_suggestion"], 0)
        self.assertEqual(second["known_remaining_jobs_before"], 0)
        self.assertEqual(second["provisional_suggestions"], 1)
        self.assertIn("reserved_for_higher_ranked_task", second["reasons"])
        self.assertIsNone(result["SECOND"]["suggested_crew_id"])
        spare = suggest([team], [request("FIRST"), request("SECOND")], commitments=[replace(snapshot, committed_jobs=0)])
        self.assertIsNone(spare["SECOND"]["suggested_crew_id"])
        self.assertEqual(spare["SECOND"]["crew_eligibility"]["candidates"][0]["known_remaining_jobs_before"], 1)

    def test_unknown_commitments_are_conditional_not_assumed_zero(self):
        team = crew()
        result = one([team])
        self.assertEqual(result["assignment_status"], "conditional")
        self.assertEqual(result["suggested_crew_id"], team.crew_id)
        candidate = result["crew_eligibility"]["candidates"][0]
        self.assertIsNone(candidate["known_committed_jobs"])
        self.assertIsNone(candidate["known_remaining_jobs_before"])
        uncertain = CrewCommitment(team.crew_id, START, REPLAY, 1, None)
        self.assertEqual(one([team], commitments=[uncertain])["assignment_status"], "conditional")

    def test_future_roster_and_future_commitment_are_ignored(self):
        team = crew()
        future_status = replace(team, available_at=REPLAY + timedelta(seconds=1), status="busy")
        visible = CrewCommitment(team.crew_id, START, REPLAY, 0, False)
        future_commitment = replace(visible, as_of=REPLAY + timedelta(seconds=1), committed_jobs=2)
        self.assertEqual(one([team, future_status], commitments=[visible, future_commitment])["assignment_status"], "suggested")
        self.assertEqual(one([future_status])["assignment_status"], "no_shift_coverage")

    def test_owner_then_base_zone_then_crew_id_break_ties(self):
        local = crew("A", assignee_role="other_team")
        same_owner = crew("Z", base_zone_code="NEIGHBOR")
        result = one([local, same_owner])
        self.assertEqual(result["suggested_crew_id"], "Z")
        available = [crew("C", base_zone_code="NEIGHBOR"), crew("B"), crew("A")]
        self.assertEqual(one(available)["suggested_crew_id"], "A")
        self.assertEqual(one(available), one(list(reversed(available))))

    def test_known_eligible_capacity_beats_conditional_capacity(self):
        unknown = crew("A")
        known = crew("Z", assignee_role="alternate")
        confirmed = CrewCommitment("Z", START, REPLAY, 0, False)
        selected = one([unknown, known], commitments=[confirmed])
        self.assertEqual(selected["suggested_crew_id"], "Z")
        self.assertIn("existing work-order owner", selected["crew_recommendation_reason"])

    def test_unknown_or_empty_rosters_return_no_suggestion_and_serializable_result(self):
        unknown = one(None)
        self.assertEqual(unknown["assignment_status"], "roster_unavailable")
        self.assertEqual(one([])["assignment_status"], "no_shift_coverage")
        self.assertEqual(unknown, json.loads(json.dumps(unknown, allow_nan=False)))

    def test_reimports_of_same_roster_and_commitments_are_idempotent(self):
        team = crew()
        snapshot = CrewCommitment(team.crew_id, START, REPLAY, 0, False)
        self.assertEqual(one([team], commitments=[snapshot]), one([team, team], commitments=[snapshot, snapshot]))
        with self.assertRaisesRegex(ValueError, "overlapping"):
            one([team, replace(team, shift_start=START + timedelta(minutes=1))])
