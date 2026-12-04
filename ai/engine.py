"""Single offline entry point for the validated, point-in-time AI pipeline."""

import json
import logging
from collections import defaultdict
from collections.abc import Callable, Iterable, Mapping
from copy import deepcopy
from dataclasses import dataclass, replace
from datetime import datetime, timezone
from math import isfinite
from time import perf_counter_ns

from ai.crew_assignment import ACTION_SKILL, POLICY_VERSION as CREW_VERSION, Crew, CrewCommitment
from ai.features import FeatureConfig, MetricObservation, calculate_features
from ai.fusion import POLICY_VERSION as FUSION_VERSION, FusionConfig, RoleFailure, _check_times, fuse_evidence
from ai.models.complaints import (
    POLICY_VERSION as CITIZEN_VERSION, CitizenReport, ComplaintConfig, Dma, DmaBoundary, Landmark, assess_complaints,
)
from ai.models.hydraulic import (
    POLICY_VERSION as HYDRAULIC_VERSION, ROLE as HYDRAULIC_ROLE, HydraulicConfig, PressureEvent,
    SensorFeedState, WorkOrder, assess_hydraulic,
)
from ai.models.temporal import (
    POLICY_VERSION as TEMPORAL_VERSION, ROLE as TEMPORAL_ROLE, TemporalConfig, assess_temporal,
)
from ai.ranking import (
    POLICY_VERSION as RANKING_VERSION, CriticalSite, DmaRecord, RankingConfig,
    attach_crew_recommendations, rank_investigations,
)

POLICY_VERSION = "unified-ai-engine-v1"
LOGGER = logging.getLogger(__name__)
STATE_ROLES = {"temporal": TEMPORAL_ROLE, "hydraulic": HYDRAULIC_ROLE}
CITIZEN_ROLE = "citizen_complaints"
STAGES = ("features", "temporal", "hydraulic", "citizen", "fusion", "ranking", "crew")


def _utc(value: datetime) -> datetime:
    if value.utcoffset() is None:
        raise ValueError("Engine timestamps must be timezone-aware.")
    return value.astimezone(timezone.utc)


def _parse(value: str) -> datetime:
    return _utc(datetime.fromisoformat(value))


def _stamp(value: datetime) -> str:
    return _utc(value).isoformat().replace("+00:00", "Z")


def _ms(start: int) -> float:
    return round((perf_counter_ns() - start) / 1_000_000, 4)


def _log(level: int, event: str, **fields: object) -> None:
    # Callers control the handler and JSON formatter. Never pass raw payloads or exception text.
    LOGGER.log(level, event, extra={"engine_event": {"event": event, **fields}})


@dataclass(frozen=True)
class GeneratedHistory:
    observations: tuple[MetricObservation, ...]
    provenance: Mapping

    @classmethod
    def from_bundle(cls, bundle: Mapping) -> "GeneratedHistory":
        """Adapt the Phase 2 JSON artifact without re-running its generator."""
        provenance = deepcopy(bundle["provenance"])
        if provenance["source"] != "generated":
            raise ValueError("Expected generated metric provenance.")
        rows = []
        for row in bundle["observations"]:
            dma_id = row["dma_id"]
            cutoff = _parse(provenance["per_dma"][dma_id]["anchor_cutoff_at"])
            rows.append(MetricObservation(
                dma_id=dma_id, ts=_parse(row["ts"]),
                metered_consumption_kl=row["metered_consumption_kl"], night_flow_kl_h=row["night_flow_kl_h"],
                inflow_kl=row.get("inflow_kl"), data_quality_flags=tuple(row["data_quality_flags"]),
                source="generated", anchor_cutoff_at=cutoff,
            ))
        return cls(tuple(rows), provenance)


@dataclass(frozen=True)
class MetricQualityUpdate:
    """Change quality flags on an existing metric, without changing its reading or time."""

    dma_id: str
    effective_at: datetime
    data_quality_flags: tuple[str, ...]
    observation_at: datetime | None = None

    def __post_init__(self) -> None:
        object.__setattr__(self, "effective_at", _utc(self.effective_at))
        if self.observation_at is not None:
            object.__setattr__(self, "observation_at", _utc(self.observation_at))
            if self.observation_at > self.effective_at:
                raise ValueError("A quality update cannot target an observation from the future.")
        permitted = {"ok", "estimated", "stale", "interpolated", "billing_batch"}
        if not self.data_quality_flags or set(self.data_quality_flags) - permitted:
            raise ValueError("Expected valid metric quality flags.")


@dataclass(frozen=True)
class IntelligenceSnapshot:
    """Backend-owned, normalized data for one isolated replay timeline."""

    timeline_id: str
    dma_master: tuple[DmaRecord, ...]
    metrics: tuple[MetricObservation, ...] = ()
    generated_history: GeneratedHistory | None = None
    metric_quality_updates: tuple[MetricQualityUpdate, ...] = ()
    pressure_events: tuple[PressureEvent, ...] = ()
    sensor_updates: tuple[SensorFeedState, ...] = ()
    pressure_ingest_status: str | None = None
    citizen_reports: tuple[CitizenReport, ...] | None = None
    complaint_feed_available: bool = True
    landmarks: tuple[Landmark, ...] = ()
    boundaries: tuple[DmaBoundary, ...] = ()
    work_orders: tuple[WorkOrder, ...] | None = None
    critical_sites: tuple[CriticalSite, ...] | None = None
    crews: tuple[Crew, ...] | None = None
    commitments: tuple[CrewCommitment, ...] = ()


@dataclass(frozen=True)
class EngineConfig:
    features: FeatureConfig = FeatureConfig()
    temporal: TemporalConfig = TemporalConfig()
    hydraulic: HydraulicConfig = HydraulicConfig()
    citizen: ComplaintConfig = ComplaintConfig()
    fusion: FusionConfig = FusionConfig()
    ranking: RankingConfig = RankingConfig()
    simulated_failed_stages: frozenset[str] = frozenset()


class SimulatedStageFailure(RuntimeError):
    """Exercise the existing stage failure path during a resilience demo."""


class _Run:
    def __init__(self, stamp: str, simulated_failed_stages: frozenset[str]):
        self.replay_at = stamp
        self.simulated_failed_stages = simulated_failed_stages
        self.timings = dict.fromkeys(STAGES, 0.0)
        self.failed_roles: list[dict] = []
        self.warnings: list[dict] = []

    def warn(self, code: str, *, dma_id: str | None = None, role: str | None = None) -> None:
        self.warnings.append({"code": code, "dma_id": dma_id, "role": role})
        _log(logging.INFO, "ai_degraded_data", replay_at=self.replay_at, code=code, dma_id=dma_id, role=role)

    def failure(self, role: str, dma_id: str | None, code: str, error_type: str | None = None) -> None:
        record = {"role": role, "dma_id": dma_id, "code": code, "error_type": error_type}
        self.failed_roles.append(record)
        _log(logging.WARNING, "ai_stage_failure", replay_at=self.replay_at, **record)

    def call(self, stage: str, scope_dma_id: str | None, function: Callable, *args, **kwargs):
        start = perf_counter_ns()
        outcome = "ok"
        try:
            if stage in self.simulated_failed_stages:
                raise SimulatedStageFailure()
            return function(*args, **kwargs)
        except Exception as error:
            outcome = "failed"
            self.failure("temporal" if stage == "features" else stage, scope_dma_id, f"{stage}_execution_failed", type(error).__name__)
            return None
        finally:
            elapsed = _ms(start)
            self.timings[stage] += elapsed
            _log(logging.INFO, "ai_stage_complete", replay_at=self.replay_at,
                 stage=stage, dma_id=scope_dma_id, duration_ms=elapsed, outcome=outcome)


def _by_dma(rows: Iterable) -> dict[str, list]:
    result = defaultdict(list)
    for row in rows:
        result[row.dma_id].append(row)
    return result


def _master(rows: Iterable[DmaRecord]) -> dict[str, DmaRecord]:
    records = {}
    for row in rows:
        if row.dma_id in records and records[row.dma_id] != row:
            raise ValueError(f"Conflicting DMA master records for {row.dma_id}.")
        records[row.dma_id] = row
    if not records:
        raise ValueError("The engine requires a validated DMA master.")
    return dict(sorted(records.items()))


def _metric_features(
    observed: list[MetricObservation], generated: list[MetricObservation], updates: list[MetricQualityUpdate],
    now: datetime, config: FeatureConfig, run: _Run, dma_id: str,
):
    as_of = {}
    for row in observed:
        if row.source == "generated":
            raise ValueError("Generated observations belong in GeneratedHistory.")
        if row.ts > now or (row.available_at is not None and row.available_at > now):
            continue
        if row.ts in as_of and as_of[row.ts] != row:
            raise ValueError("Conflicting as-of metric observations.")
        as_of[row.ts] = row
    if not as_of:
        if any(update.effective_at <= now for update in updates):
            run.warn("metric_quality_target_missing", dma_id=dma_id, role="temporal")
        return None

    overlays: dict[datetime, MetricQualityUpdate] = {}
    for update in sorted(updates, key=lambda item: item.effective_at):
        if update.effective_at > now:
            break
        target = update.observation_at
        if target is None:
            target = max(
                (row.ts for row in as_of.values()
                 if row.ts <= update.effective_at and (row.available_at or row.ts) <= update.effective_at),
                default=None,
            )
        if target not in as_of or (as_of[target].available_at or target) > update.effective_at:
            run.warn("metric_quality_target_missing", dma_id=dma_id, role="temporal")
            continue
        previous = overlays.get(target)
        if previous is not None and previous.effective_at == update.effective_at:
            if set(previous.data_quality_flags) != set(update.data_quality_flags):
                raise ValueError("Conflicting metric quality updates at one replay time.")
        overlays[target] = update

    for target, update in overlays.items():
        row = as_of[target]
        flags = set(row.data_quality_flags) | set(update.data_quality_flags)
        if len(flags) > 1:
            flags.discard("ok")
        as_of[target] = replace(row, data_quality_flags=tuple(sorted(flags)))
    for row in generated:
        if row.source != "generated" or row.anchor_cutoff_at is None or row.ts in as_of:
            raise ValueError("Generated history is unmarked or overlaps an original observation.")

    current = as_of[max(as_of)]
    return calculate_features(current, [*as_of.values(), *generated], replay_at=now, config=config)


def _usable(result: Mapping, role: str) -> bool:
    score = result.get("risk_score")
    status = result.get("data_status")
    return (
        status in ({"current", "partial"} if role == "hydraulic" else {"current"})
        and type(score) in (int, float) and isfinite(score) and 0 <= score <= 100
        and result.get("observed_at") is not None
    )


def _checkpoint(previous: Mapping | None, timeline_id: str, now: datetime, ids: set[str], run: _Run) -> dict:
    if previous is None:
        return {}
    try:
        if previous.get("timeline_id") != timeline_id:
            run.warn("previous_timeline_mismatch")
            return {}
        state_at = _parse(previous["replay_at"])
        if state_at > now:
            run.warn("previous_state_after_replay")
            return {}
        source = previous["prior_by_dma"] if state_at == now else previous["by_dma"]
        if not isinstance(source, Mapping):
            raise ValueError("Invalid state map.")
    except (TypeError, ValueError, KeyError, AttributeError, OverflowError):
        run.warn("previous_state_invalid")
        return {}

    retained: dict[str, dict] = {}
    for dma_id in sorted(ids & source.keys()):
        entry = source[dma_id]
        if not isinstance(entry, Mapping):
            run.warn("previous_assessment_invalid", dma_id=dma_id)
            continue
        for key, role in STATE_ROLES.items():
            value = entry.get(key)
            if value is None:
                continue
            try:
                evaluated = _parse(value["replay_at"])
                observed = _parse(value["observed_at"])
                if (
                    value["dma_id"] != dma_id or value["role"] != role or not _usable(value, key)
                    or not observed <= evaluated <= state_at or evaluated >= now
                ):
                    raise ValueError("Previous assessment does not match this checkpoint.")
                _check_times(value, evaluated)
                json.dumps(value, allow_nan=False)
                retained.setdefault(dma_id, {})[key] = deepcopy(value)
            except (TypeError, ValueError, KeyError, AttributeError, OverflowError, RecursionError):
                run.warn("previous_assessment_invalid", dma_id=dma_id, role=key)
    return retained


def _validate_role(result, dma_id: str, role: str, replay_at: datetime) -> dict:
    if (
        not isinstance(result, dict) or result.get("dma_id") != dma_id
        or result.get("role") != role or _parse(result["replay_at"]) != replay_at
        or not isinstance(result.get("data_status"), str)
    ):
        raise ValueError("Invalid intelligence result identity.")
    if result.get("observed_at") is not None and _parse(result["observed_at"]) > replay_at:
        raise ValueError("Role assessment contains a future observation.")
    score = result["risk_score"]
    if score is not None and (type(score) not in (int, float) or not isfinite(score) or not 0 <= score <= 100):
        raise ValueError("Role assessment has an invalid score.")
    if result.get("reliability") not in {"moderate", "limited", "low", "unavailable"}:
        raise ValueError("Role assessment has an invalid reliability label.")
    json.dumps(result, allow_nan=False)
    return result


def _run_role(function, expected_dma_id: str, role: str, now: datetime, *args, **kwargs) -> dict:
    return _validate_role(function(*args, **kwargs), expected_dma_id, role, now)


def _run_citizen(snapshot: IntelligenceSnapshot, master: dict, now: datetime, config: ComplaintConfig) -> dict:
    result = assess_complaints(
        snapshot.citizen_reports, replay_at=now,
        dma_master=(Dma(dma.dma_id, dma.name) for dma in master.values()),
        landmarks=snapshot.landmarks, boundaries=snapshot.boundaries,
        feed_available=snapshot.complaint_feed_available, config=config,
    )
    if set(result["by_dma"]) != master.keys():
        raise ValueError("Citizen batch does not match the DMA master.")
    for dma_id, item in result["by_dma"].items():
        _validate_role(item, dma_id, CITIZEN_ROLE, now)
    json.dumps(result, allow_nan=False)
    return result


def _run_fusion(dma_id: str, now: datetime, current: dict, failures: dict, previous: dict, config: FusionConfig) -> dict:
    result = fuse_evidence(
        dma_id, replay_at=now, temporal=current.get("temporal"), hydraulic=current.get("hydraulic"),
        citizen=current.get("citizen"), failures=failures, previous_temporal=previous.get("temporal"), config=config,
    )
    if result["dma_id"] != dma_id or _parse(result["replay_at"]) != now:
        raise ValueError("Invalid fusion result identity.")
    if not isinstance(result.get("fusion_errors"), list) or not isinstance(result.get("source_assessments"), dict):
        raise ValueError("Invalid fusion result structure.")
    _intelligence(result, current)
    json.dumps(result, allow_nan=False)
    return result


def _rank(snapshot: IntelligenceSnapshot, master: dict, fused: dict, orders, now: datetime, config: RankingConfig) -> list[dict]:
    result = rank_investigations(
        master.values(), replay_at=now, fused_assessments=fused, critical_sites=snapshot.critical_sites,
        work_orders=orders, config=config, include_crew_recommendations=False,
    )
    if (
        len(result) != len(master) or {row["dma_id"] for row in result} != master.keys()
        or [row["rank"] for row in result] != list(range(1, len(master) + 1))
        or any(_parse(row["replay_at"]) != now for row in result)
    ):
        raise ValueError("Ranking did not produce a complete as-of queue.")
    json.dumps(result, allow_nan=False)
    return result


def _recommend(rows: list[dict], snapshot: IntelligenceSnapshot, now: datetime) -> list[dict]:
    result = attach_crew_recommendations(rows, replay_at=now, crews=snapshot.crews, commitments=snapshot.commitments)
    if len(result) != len(rows) or any(
        candidate["dma_id"] != ranked["dma_id"] or candidate["rank"] != ranked["rank"]
        or candidate["priority_score"] != ranked["priority_score"]
        or "assignment_status" not in candidate
        for ranked, candidate in zip(rows, result)
    ):
        raise ValueError("Crew recommendations changed the ranked queue.")
    json.dumps(result, allow_nan=False)
    return result


def _crew_unavailable(queue: list[dict]) -> list[dict]:
    return [
        dict(
            row, suggested_crew_id=None, suggested_assignee_role=None,
            crew_eligibility={"required_skill": ACTION_SKILL.get(row["recommended_action"]["code"]), "candidates": []},
            assignment_status="feasibility_unavailable", review_required=True,
            crew_recommendation_reason="Crew evaluation failed. Confirm a roster and capacity with the control room.",
            crew_policy_version=CREW_VERSION,
        )
        for row in queue
    ]


def _brief(result: Mapping | None) -> dict:
    if result is None:
        return {"data_status": "worker_unavailable", "observed_at": None}
    return {
        "data_status": result["data_status"], "observed_at": result.get("observed_at"),
        "original_score": result.get("risk_score"), "reliability": result.get("reliability"),
    }


def _intelligence(fusion: Mapping | None, roles: dict, checkpoint: Mapping | None = None) -> dict:
    assembled = {"fusion_status": "unavailable"}
    if fusion is not None:
        assembled = {
            "fusion_status": fusion["data_status"],
            **{key: fusion[key] for key in (
                "source_assessments", "source_weights", "reliability_factors", "source_contributions",
                "corroborating_evidence", "conflicting_evidence", "missing_evidence", "unavailable_roles",
            )},
        }
    if fusion is None or any(error["code"] == "fusion_evaluation_failed" for error in fusion["fusion_errors"]):
        assembled["unfused_role_summaries"] = {key: _brief(value) for key, value in roles.items()}
    retained = {
        key: {**_brief(previous), "replay_at": previous["replay_at"], "evidence_scope": "historical"}
        for key, previous in (checkpoint or {}).items() if roles.get(key) is None
    }
    if retained:
        assembled["retained_after_role_failure"] = retained
    return assembled


def run_intelligence(
    snapshot: IntelligenceSnapshot,
    replay_at: datetime,
    previous_assessments: Mapping | None = None,
    config: EngineConfig | None = None,
) -> dict:
    """Run all roles, fusion, ranking and advisory crew selection on one validated snapshot."""
    started = perf_counter_ns()
    now = _utc(replay_at)
    if not snapshot.timeline_id:
        raise ValueError("Provide a stable snapshot timeline_id.")
    options = config or EngineConfig()
    master = _master(snapshot.dma_master)
    run = _Run(_stamp(now), options.simulated_failed_stages)
    _log(logging.INFO, "ai_engine_start", replay_at=run.replay_at, dma_count=len(master))

    observed = _by_dma(snapshot.metrics)
    generated = _by_dma(snapshot.generated_history.observations) if snapshot.generated_history else {}
    overlays = _by_dma(snapshot.metric_quality_updates)
    pressure = _by_dma(snapshot.pressure_events)
    sensors = _by_dma(snapshot.sensor_updates)
    orders = None if snapshot.work_orders is None else [
        order for order in snapshot.work_orders
        if order.opened_at <= now and (getattr(order, "available_at", None) or order.opened_at) <= now
        and not (order.status == "closed" and order.closed_at is not None and order.closed_at > now)
    ]
    orders_by_dma = _by_dma(orders or ())
    prior = _checkpoint(previous_assessments, snapshot.timeline_id, now, set(master), run)
    next_by_dma = deepcopy(prior)
    citizen = run.call("citizen", None, _run_citizen, snapshot, master, now, options.citizen)
    if not snapshot.complaint_feed_available or snapshot.citizen_reports is None:
        run.warn("complaint_feed_unavailable", role="citizen")
    if snapshot.pressure_ingest_status in {"degraded", "down"}:
        run.warn("pressure_ingest_reported_degraded", role="hydraulic")

    fused = {}
    current_by_dma = {}
    health_by_dma = {}
    for dma_id in master:
        checkpoint = prior.get(dma_id, {})
        failures = {}
        failures_before_features = len(run.failed_roles)
        features = run.call(
            "features", dma_id, _metric_features, observed.get(dma_id, []), generated.get(dma_id, []),
            overlays.get(dma_id, []), now, options.features, run, dma_id,
        )
        if len(run.failed_roles) > failures_before_features:
            temporal = None
            failures["temporal"] = RoleFailure("features_execution_failed", "Temporal feature execution failed.")
        else:
            temporal = run.call(
                "temporal", dma_id, _run_role, assess_temporal, dma_id, TEMPORAL_ROLE, now, features,
                dma_id=dma_id, replay_at=now, previous_assessment=checkpoint.get("temporal"), config=options.temporal,
            )
            if temporal is None:
                failures["temporal"] = RoleFailure("temporal_execution_failed", "Temporal intelligence did not return a valid result.")
        hydraulic = run.call(
            "hydraulic", dma_id, _run_role, assess_hydraulic, dma_id, HYDRAULIC_ROLE, now, dma_id,
            replay_at=now, pressure_events=pressure.get(dma_id, []), sensor_updates=sensors.get(dma_id, []),
            work_orders=orders_by_dma.get(dma_id, []), previous_assessment=checkpoint.get("hydraulic"), config=options.hydraulic,
        )
        if hydraulic is None:
            failures["hydraulic"] = RoleFailure("hydraulic_execution_failed", "Hydraulic intelligence did not return a valid result.")
        if citizen is None:
            failures["citizen"] = RoleFailure("citizen_execution_failed", "Complaint batch did not return a valid result.")

        current = {"temporal": temporal, "hydraulic": hydraulic, "citizen": citizen["by_dma"][dma_id] if citizen else None}
        current_by_dma[dma_id] = current
        for key in STATE_ROLES:
            item = current[key]
            if item is not None and _usable(item, key):
                next_by_dma.setdefault(dma_id, {})[key] = deepcopy(item)
        fused[dma_id] = run.call("fusion", dma_id, _run_fusion, dma_id, now, current, failures, checkpoint, options.fusion)
        assessment = fused[dma_id]
        if assessment is not None:
            for error in assessment["fusion_errors"]:
                if error["code"] == "fusion_evaluation_failed":
                    run.failure("fusion", dma_id, error["code"], error.get("error_type"))
                else:
                    run.warn(error["code"], dma_id=dma_id, role="fusion")
            _log(logging.INFO, "ai_fusion_decision", replay_at=run.replay_at, dma_id=dma_id,
                 data_status=assessment["data_status"], review_required=assessment["review_required"],
                 patterns=[pattern["code"] for pattern in assessment["risk_patterns"]])
            if assessment["data_status"] == "degraded":
                run.warn("dma_evidence_degraded", dma_id=dma_id, role="fusion")
        health_by_dma[dma_id] = {
            **{key: _brief(item) for key, item in current.items()},
            "pressure_sensors": hydraulic.get("sensor_status", []) if hydraulic else [],
            "fusion_status": assessment["data_status"] if assessment else "unavailable",
        }

    rows = run.call("ranking", None, _rank, snapshot, master, fused, orders, now, options.ranking)
    if rows is None:
        queue = []
        run.warn("ranked_queue_unavailable", role="ranking")
    else:
        _log(logging.INFO, "ai_ranking_complete", replay_at=run.replay_at, count=len(rows))
        queue = run.call("crew", None, _recommend, rows, snapshot, now)
        if queue is None:
            queue = _crew_unavailable(rows)
            run.warn("crew_feasibility_unavailable", role="crew")
        for row in queue:
            dma_id = row["dma_id"]
            row["intelligence"] = _intelligence(fused[dma_id], current_by_dma[dma_id], prior.get(dma_id))
            assignment = row["assignment_status"]
            if assignment not in {"suggested", "not_required"}:
                _log(logging.INFO, "ai_crew_limit", replay_at=run.replay_at, dma_id=dma_id, assignment_status=assignment)
            if assignment == "roster_invalid":
                run.warn("invalid_crew_context", dma_id=dma_id, role="crew")
            elif assignment == "roster_unavailable":
                run.warn("crew_roster_unavailable", dma_id=dma_id, role="crew")

    engine_status = "degraded" if run.warnings or run.failed_roles else "ok"
    history_provenance = snapshot.generated_history.provenance if snapshot.generated_history else {}
    result = {
        "timeline_id": snapshot.timeline_id,
        "replay_at": run.replay_at,
        "engine_status": engine_status,
        "policy_versions": {
            "engine": POLICY_VERSION, "features": "metric-features-v1", "temporal": TEMPORAL_VERSION,
            "hydraulic": HYDRAULIC_VERSION, "citizen": CITIZEN_VERSION, "fusion": FUSION_VERSION,
            "ranking": RANKING_VERSION, "crew": CREW_VERSION,
        },
        "ranked_queue": queue,
        "source_health": {
            "pressure_ingest_status": snapshot.pressure_ingest_status or "unknown",
            "complaint_feed_available": snapshot.complaint_feed_available and snapshot.citizen_reports is not None,
            "crew_roster_provided": snapshot.crews is not None,
            "work_orders_provided": snapshot.work_orders is not None,
            "critical_sites_provided": snapshot.critical_sites is not None,
            "ranking": "available" if rows is not None else "unavailable",
            "by_dma": health_by_dma,
        },
        "dataset_counts": {
            "dmas": len(master), "input_metric_records": len({(row.dma_id, row.ts) for row in snapshot.metrics}),
            "generated_metric_records": sum(map(len, generated.values())),
            "pressure_event_records": len({event.event_id for event in snapshot.pressure_events}),
            "input_report_records": len({row.report_id for row in snapshot.citizen_reports or ()}),
            "available_work_order_versions": None if orders is None else len(orders),
            "critical_sites": None if snapshot.critical_sites is None else len(snapshot.critical_sites),
            "roster_records": None if snapshot.crews is None else len(snapshot.crews),
        },
        "generated_history_provenance": {
            key: deepcopy(history_provenance[key]) for key in ("source", "seed", "method_version", "days_per_dma", "input_sha256")
            if key in history_provenance
        },
        "unresolved_complaints": {
            "recent_count": citizen["unresolved_report_count"] if citizen else None,
            "reports": [
                {"report_id": row["report_id"], "observed_at": row["observed_at"], "location": row["location"],
                 "in_recent_window": row["in_recent_window"]}
                for row in citizen["unresolved_reports"]
            ] if citizen else [],
        },
        "failed_roles": run.failed_roles,
        "warnings": run.warnings,
        "next_assessments": {
            "timeline_id": snapshot.timeline_id, "replay_at": run.replay_at,
            "by_dma": next_by_dma, "prior_by_dma": prior,
        },
        "stage_timings_ms": {key: round(value, 4) for key, value in run.timings.items()},
        "limitations": [
            "Temporal history is substantially synthetic in the demo pack. Scores are screening evidence.",
            "Crew suggestions are advisory. The backend owns persistence, scenario versions and human assignment.",
        ],
    }
    # Include an end-to-end serialization check in the measured pipeline.
    json.dumps(result, allow_nan=False)
    result["processing_time_ms"] = _ms(started)
    _log(logging.INFO, "ai_engine_complete", replay_at=run.replay_at, engine_status=engine_status,
         queue_count=len(queue), failure_count=len(run.failed_roles), duration_ms=result["processing_time_ms"])
    return result
