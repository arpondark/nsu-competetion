"""Deterministic, advisory crew recommendations for an already-ranked queue."""

from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Iterable, Literal

CrewSkill = Literal["acoustic_survey", "excavation_repair", "pressure_survey", "meter_audit"]
CrewStatus = Literal["available", "busy", "off_shift"]
POLICY_VERSION = "crew-recommendation-v1"

ACTION_SKILL: dict[str, CrewSkill] = {
    "investigate_suspected_loss": "acoustic_survey",
    "combined_demand_loss_investigation": "acoustic_survey",
    "verify_reported_service": "pressure_survey",
    "obtain_fresh_pressure": "pressure_survey",
    "meter_billing_review": "meter_audit",
    "degraded_data_verification": "pressure_survey",
}
DESK_ACTIONS = {"manual_assessment", "routine_monitoring", "check_demand_context"}


def _utc(value: datetime) -> datetime:
    if value.utcoffset() is None:
        raise ValueError("Crew and replay times must be timezone-aware.")
    return value.astimezone(timezone.utc)


def _stamp(value: datetime) -> str:
    return value.isoformat().replace("+00:00", "Z")


@dataclass(frozen=True)
class Crew:
    crew_id: str
    crew_name: str
    crew_type: CrewSkill
    shift: Literal["day", "night"]
    shift_start: datetime
    shift_end: datetime
    status: CrewStatus
    assignee_role: str | None = None
    base_zone_code: str | None = None
    max_jobs_per_shift: int | None = None
    available_at: datetime | None = None

    def __post_init__(self) -> None:
        object.__setattr__(self, "shift_start", _utc(self.shift_start))
        object.__setattr__(self, "shift_end", _utc(self.shift_end))
        if self.available_at is not None:
            object.__setattr__(self, "available_at", _utc(self.available_at))
        if self.shift_end <= self.shift_start:
            raise ValueError("Crew shift_end must follow shift_start, including on overnight shifts.")
        if self.shift not in {"day", "night"} or self.status not in {"available", "busy", "off_shift"}:
            raise ValueError("Invalid shift or crew status.")
        if self.crew_type not in {"acoustic_survey", "excavation_repair", "pressure_survey", "meter_audit"}:
            raise ValueError("Invalid crew skill.")
        if self.max_jobs_per_shift is not None and (
            type(self.max_jobs_per_shift) is not int or self.max_jobs_per_shift < 1
        ):
            raise ValueError("Crew capacity must be a positive integer or null.")


@dataclass(frozen=True)
class CrewCommitment:
    """An as-of count of committed or consumed jobs for one crew shift."""

    crew_id: str
    shift_start: datetime
    as_of: datetime
    committed_jobs: int | None
    occupied_now: bool | None = None

    def __post_init__(self) -> None:
        object.__setattr__(self, "shift_start", _utc(self.shift_start))
        object.__setattr__(self, "as_of", _utc(self.as_of))
        if self.committed_jobs is not None and (
            type(self.committed_jobs) is not int or self.committed_jobs < 0
        ):
            raise ValueError("Committed job count must be a nonnegative integer or null.")
        if self.occupied_now is not None and type(self.occupied_now) is not bool:
            raise ValueError("occupied_now must be a boolean or null.")


@dataclass(frozen=True)
class CrewRequest:
    dma_id: str
    zone_code: str | None
    action: str
    existing_owner: str | None = None


def _visible_roster(crews: Iterable[Crew], now: datetime) -> list[Crew]:
    by_shift = {}
    for crew in crews:
        if crew.available_at is not None and crew.available_at > now:
            continue
        key = crew.crew_id, crew.shift_start
        old = by_shift.get(key)
        if old is not None:
            if old.available_at == crew.available_at and old != crew:
                raise ValueError(f"Conflicting roster entries for crew {crew.crew_id}.")
            if old.available_at is not None and (crew.available_at is None or crew.available_at < old.available_at):
                continue
        by_shift[key] = crew
    return sorted(by_shift.values(), key=lambda crew: (crew.crew_id, crew.shift_start))


def _commitment_index(commitments: Iterable[CrewCommitment], now: datetime) -> dict:
    snapshots = {}
    for record in sorted(commitments, key=lambda item: item.as_of):
        if record.as_of > now:
            break
        key = record.crew_id, record.shift_start
        old = snapshots.get(key)
        if old is not None and old.as_of == record.as_of and old != record:
            raise ValueError(f"Conflicting commitment snapshots for crew {record.crew_id}.")
        snapshots[key] = record
    return snapshots


def _remaining(crew: Crew, snapshot: CrewCommitment | None) -> int | None:
    if crew.max_jobs_per_shift is None or snapshot is None or snapshot.committed_jobs is None:
        return None
    return max(0, crew.max_jobs_per_shift - snapshot.committed_jobs)


def _result(status: str, required: CrewSkill | None, reason: str, candidates: list[dict]) -> dict:
    return {
        "suggested_crew_id": None,
        "suggested_assignee_role": None,
        "crew_eligibility": {"required_skill": required, "candidates": candidates},
        "assignment_status": status,
        "crew_recommendation_reason": reason,
        "crew_policy_version": POLICY_VERSION,
    }


def recommend_crews(
    requests: Iterable[CrewRequest], *, replay_at: datetime, crews: Iterable[Crew] | None = None,
    commitments: Iterable[CrewCommitment] = (),
) -> dict[str, dict]:
    """Recommend at most one immediate task per crew, visiting requests in queue order."""
    now = _utc(replay_at)
    roster = _visible_roster(crews, now) if crews is not None else []
    by_shift = _commitment_index(commitments, now)
    in_shift = [crew for crew in roster if crew.shift_start <= now < crew.shift_end]
    active_ids = [crew.crew_id for crew in in_shift]
    if len(active_ids) != len(set(active_ids)):
        raise ValueError("A crew has overlapping visible shifts. Resolve the roster before recommending.")
    reserved: set[str] = set()
    results = {}
    for request in requests:
        if request.dma_id in results:
            raise ValueError(f"More than one crew request for DMA {request.dma_id}.")
        required = ACTION_SKILL.get(request.action)
        if required is None:
            if request.action not in DESK_ACTIONS:
                raise ValueError(f"Unrecognized crew action {request.action}.")
            results[request.dma_id] = _result("not_required", None, "Start with operator review or monitoring.", [])
            continue
        if crews is None:
            results[request.dma_id] = _result(
                "roster_unavailable", required, "Confirm a roster with the control room before suggesting a crew.", [],
            )
            continue
        if not in_shift:
            results[request.dma_id] = _result(
                "no_shift_coverage", required, "No supplied shift covers this replay time. Escalate or obtain a current roster.", [],
            )
            continue

        options = []
        candidates = []
        for crew in in_shift:
            snapshot = by_shift.get((crew.crew_id, crew.shift_start))
            remaining = _remaining(crew, snapshot)
            provisional = int(crew.crew_id in reserved)
            if remaining is not None:
                remaining = max(0, remaining - provisional)
            reasons = []
            if crew.crew_type != required:
                reasons.append("skill_mismatch")
            if crew.status != "available":
                reasons.append(f"status_{crew.status}")
            if snapshot is not None and snapshot.occupied_now is True:
                reasons.append("occupied_by_commitment")
            if remaining == 0:
                reasons.append("shift_capacity_exhausted")
            if provisional:
                reasons.append("reserved_for_higher_ranked_task")
            conditional = remaining is None or (
                snapshot is not None and snapshot.committed_jobs not in (None, 0) and snapshot.occupied_now is None
            )
            owner_match = request.existing_owner is not None and crew.assignee_role == request.existing_owner
            zone_match = request.zone_code is not None and crew.base_zone_code == request.zone_code
            candidate = {
                "crew_id": crew.crew_id, "crew_type": crew.crew_type, "assignee_role": crew.assignee_role,
                "status": crew.status, "shift": crew.shift, "shift_start": _stamp(crew.shift_start),
                "shift_end": _stamp(crew.shift_end), "base_zone_code": crew.base_zone_code,
                "max_jobs_per_shift": crew.max_jobs_per_shift,
                "commitments_as_of": _stamp(snapshot.as_of) if snapshot else None,
                "known_committed_jobs": snapshot.committed_jobs if snapshot else None,
                "provisional_suggestions": provisional,
                "known_remaining_jobs_before": remaining,
                "known_remaining_jobs_after_suggestion": None,
                "eligible": not reasons, "conditional": conditional, "reasons": reasons,
                "existing_owner_match": owner_match, "base_zone_match": zone_match,
            }
            candidates.append(candidate)
            if not reasons:
                options.append(((conditional, not owner_match, not zone_match, crew.crew_id), crew, candidate))

        if not options:
            results[request.dma_id] = _result(
                "no_suitable_crew", required,
                "No compatible crew can take this task now. Keep the priority and wait for suitable capacity or ask the control room to escalate.",
                candidates,
            )
            continue
        _, chosen, candidate = min(options, key=lambda option: option[0])
        reserved.add(chosen.crew_id)
        remaining = candidate["known_remaining_jobs_before"]
        if remaining is not None:
            candidate["known_remaining_jobs_after_suggestion"] = remaining - 1
        reason = (
            "Compatible and in shift. Confirm remaining capacity and simultaneous commitments before human approval."
            if candidate["conditional"] else
            "Compatible, in shift and within known capacity. Human approval is required."
        )
        if request.existing_owner is not None:
            reason += " Coordinate with the existing work-order owner."
        result = _result("conditional" if candidate["conditional"] else "suggested", required, reason, candidates)
        result["suggested_crew_id"] = chosen.crew_id
        result["suggested_assignee_role"] = chosen.assignee_role
        results[request.dma_id] = result
    return results
