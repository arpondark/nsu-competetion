"""Point-in-time pressure-event screening and separate work-order context."""

from copy import deepcopy
from dataclasses import dataclass
from datetime import datetime, timezone
from math import isclose, isfinite
from typing import Iterable, Literal, TypeVar, TypedDict, overload

ROLE = "hydraulic_stress"
POLICY_VERSION = "hydraulic-stress-v1"
SECONDS_PER_HOUR = 3600
Severity = Literal["low", "medium", "high"]
FeedStatus = Literal["live", "stale", "offline", "unknown"]
Reliability = Literal["moderate", "limited", "low", "unavailable"]
EventStatus = Literal["current", "historical", "stale", "offline", "unknown"]
ACTIVE_WORK_STATUSES = {"open", "assigned", "in_progress", "escalated"}


def _require_aware(*timestamps: datetime | None) -> None:
    if any(value is not None and value.utcoffset() is None for value in timestamps):
        raise ValueError("Hydraulic timestamps must be timezone-aware.")


@overload
def _stamp(value: datetime) -> str: ...


@overload
def _stamp(value: None) -> None: ...


def _stamp(value: datetime | None) -> str | None:
    if value is None:
        return None
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


@dataclass(frozen=True)
class PressureEvent:
    event_id: str
    dma_id: str
    ts_start: datetime
    severity: Severity
    pressure_kpa: float
    ts_end: datetime | None = None
    sensor_id: str | None = None
    feed_status: FeedStatus = "unknown"
    measured_at: datetime | None = None
    available_at: datetime | None = None

    def __post_init__(self) -> None:
        _require_aware(self.ts_start, self.ts_end, self.measured_at, self.available_at)
        if self.ts_end is not None and self.ts_end.astimezone(timezone.utc) < self.ts_start.astimezone(timezone.utc):
            raise ValueError("Pressure event end precedes its start.")
        if self.severity not in ("low", "medium", "high") or not isfinite(self.pressure_kpa):
            raise ValueError("Expected a source severity and a finite pressure reading.")
        if self.feed_status not in ("live", "stale", "offline", "unknown"):
            raise ValueError("Invalid pressure-event feed status.")

    @property
    def observed_at(self) -> datetime:
        return self.measured_at or self.ts_start


@dataclass(frozen=True)
class SensorFeedState:
    dma_id: str
    sensor_id: str
    feed_status: FeedStatus
    effective_at: datetime
    last_live_at: datetime | None = None

    def __post_init__(self) -> None:
        _require_aware(self.effective_at, self.last_live_at)
        if self.last_live_at is not None and self.last_live_at.astimezone(timezone.utc) > self.effective_at.astimezone(timezone.utc):
            raise ValueError("Last-live time cannot follow the sensor update time.")
        if self.feed_status not in ("live", "stale", "offline", "unknown"):
            raise ValueError("Invalid sensor feed status.")


@dataclass(frozen=True)
class WorkOrder:
    wo_id: str
    dma_id: str
    opened_at: datetime
    type: str
    status: str
    sla_hours_remaining: float | None = None
    assignee_role: str | None = None
    closed_at: datetime | None = None

    def __post_init__(self) -> None:
        _require_aware(self.opened_at, self.closed_at)
        if self.closed_at is not None and self.closed_at.astimezone(timezone.utc) < self.opened_at.astimezone(timezone.utc):
            raise ValueError("Work order close time precedes its opening.")
        if self.sla_hours_remaining is not None and not isfinite(self.sla_hours_remaining):
            raise ValueError("Expected finite SLA hours or None.")


@dataclass(frozen=True)
class HydraulicConfig:
    severity_weight: float = 0.50
    duration_weight: float = 0.20
    recency_weight: float = 0.30
    low_severity_score: float = 25.0
    medium_severity_score: float = 60.0
    high_severity_score: float = 100.0
    full_duration_hours: float = 8.0
    open_duration_cap_hours: float = 2.0
    recency_half_life_hours: float = 12.0
    max_observation_age_hours: float = 48.0
    fresh_measurement_hours: float = 6.0
    review_score: float = 40.0

    def __post_init__(self) -> None:
        weights = (self.severity_weight, self.duration_weight, self.recency_weight)
        if not all(0 <= weight <= 1 for weight in weights) or not isclose(sum(weights), 1):
            raise ValueError("Hydraulic weights must be nonnegative and sum to one.")
        if not 0 <= self.low_severity_score < self.medium_severity_score < self.high_severity_score <= 100:
            raise ValueError("Severity scores must be increasing within 0–100.")
        if not 0 < self.full_duration_hours < float("inf"):
            raise ValueError("Full duration must be finite and positive.")
        if not 0 <= self.open_duration_cap_hours <= self.full_duration_hours:
            raise ValueError("Open-event duration cap must be within the duration scale.")
        if not 0 < self.recency_half_life_hours < float("inf"):
            raise ValueError("Recency half-life must be finite and positive.")
        if not 0 < self.fresh_measurement_hours <= self.max_observation_age_hours < float("inf"):
            raise ValueError("Configure positive and finite freshness limits.")
        if not 0 <= self.review_score <= 100:
            raise ValueError("Review threshold must be within 0–100.")


class SensorEvidence(TypedDict):
    sensor_id: str | None
    feed_status: FeedStatus
    status_source: Literal["sensor_update", "event_record", "unknown"]
    source_event_id: str | None
    effective_at: str | None
    last_live_at: str | None
    last_live_age_seconds: float | None


class ComponentScores(TypedDict):
    severity: float
    duration: float
    recency: float


class EventAssessment(TypedDict):
    event_id: str
    dma_id: str
    sensor_id: str | None
    ts_start: str
    ts_end: str | None
    observed_at: str
    measurement_time_source: Literal["measured_at", "event_start_proxy"]
    observation_age_seconds: float
    pressure_kpa: float
    severity: Severity
    severity_score: float
    event_state: Literal["ongoing", "ended"]
    duration_seconds: float
    duration_basis: Literal["recorded_interval", "elapsed_since_start"]
    recency_reference_at: str
    recency_seconds: float
    feed_status: FeedStatus
    evidence_status: EventStatus
    component_scores: ComponentScores | None
    stress_score: float | None


class Evidence(TypedDict):
    source_type: Literal["pressure_event", "work_order"]
    source_id: str
    measurement: str
    value: str | float | None
    unit: str
    observed_at: str | None
    description: str


class WorkOrderContext(TypedDict):
    wo_id: str
    dma_id: str
    type: str
    status: str
    assignee_role: str | None
    opened_at: str
    age_hours: float
    sla_hours_remaining: float | None


class OperationalContext(TypedDict):
    active_count: int
    active_work_orders: list[WorkOrderContext]
    minimum_supplied_sla_hours_remaining: float | None


class AssessmentSnapshot(TypedDict):
    dma_id: str
    role: str
    observed_at: str | None
    replay_at: str
    risk_score: float | None
    component_scores: ComponentScores | None
    selected_event_id: str | None
    pressure_events: list[EventAssessment]
    reliability: Reliability
    policy_version: str


class HydraulicResult(AssessmentSnapshot):
    data_status: Literal["current", "partial", "historical", "stale", "offline", "unknown", "unavailable"]
    evidence_availability: Literal["usable_event", "historical_only", "missing"]
    evidence: list[Evidence]
    sensor_status: list[SensorEvidence]
    last_live_at: str | None
    last_live_age_seconds: float | None
    observation_age_seconds: float | None
    last_known_assessment: AssessmentSnapshot | None
    operational_context: OperationalContext
    review_required: bool
    recommended_action: str
    limitations: list[str]


Record = TypeVar("Record", PressureEvent, WorkOrder)


def _add_unique(records: dict[str, Record], key: str, record: Record) -> None:
    if key in records and records[key] != record:
        raise ValueError(f"Conflicting as-of versions for {key}.")
    records[key] = record


def _pressure_at(
    dma_id: str, events: Iterable[PressureEvent], replay_at: datetime
) -> list[PressureEvent]:
    by_id: dict[str, PressureEvent] = {}
    for event in events:
        if event.dma_id != dma_id or event.ts_start > replay_at or event.observed_at > replay_at:
            continue
        if event.available_at is not None and event.available_at > replay_at:
            continue
        _add_unique(by_id, event.event_id, event)
    return sorted(by_id.values(), key=lambda event: (event.observed_at.astimezone(timezone.utc), event.event_id))


def _sensor_statuses(
    dma_id: str, events: list[PressureEvent], updates: Iterable[SensorFeedState], replay_at: datetime
) -> dict[str | None, SensorEvidence]:
    latest: dict[str | None, PressureEvent] = {event.sensor_id: event for event in events}
    changes: dict[str, SensorFeedState] = {}
    for update in sorted(
        (row for row in updates if row.dma_id == dma_id and row.effective_at <= replay_at),
        key=lambda row: row.effective_at.astimezone(timezone.utc),
    ):
        previous = changes.get(update.sensor_id)
        if previous is not None and _stamp(previous.effective_at) == _stamp(update.effective_at) and update != previous:
            raise ValueError(f"Conflicting sensor status at one timestamp for {update.sensor_id}.")
        changes[update.sensor_id] = update

    status: dict[str | None, SensorEvidence] = {}
    for sensor_id in sorted(latest.keys() | changes.keys(), key=lambda key: (key is None, key or "")):
        update = changes.get(sensor_id)
        event = latest.get(sensor_id)
        if update is not None:
            last_live = update.last_live_at
            status[sensor_id] = {
                "sensor_id": sensor_id,
                "feed_status": update.feed_status,
                "status_source": "sensor_update",
                "source_event_id": None,
                "effective_at": _stamp(update.effective_at),
                "last_live_at": _stamp(last_live),
                "last_live_age_seconds": (replay_at - last_live).total_seconds() if last_live is not None else None,
            }
        else:
            attributed = event is not None and sensor_id is not None and event.feed_status != "unknown"
            status[sensor_id] = {
                "sensor_id": sensor_id,
                "feed_status": event.feed_status if attributed else "unknown",
                "status_source": "event_record" if attributed else "unknown",
                "source_event_id": event.event_id if attributed else None,
                "effective_at": None,
                "last_live_at": None,
                "last_live_age_seconds": None,
            }
    return status


def _evaluate_event(
    event: PressureEvent, sensor: SensorEvidence, replay_at: datetime, config: HydraulicConfig
) -> EventAssessment:
    end = event.ts_end if event.ts_end is not None and event.ts_end <= replay_at else None
    duration = ((end or replay_at).astimezone(timezone.utc) - event.ts_start.astimezone(timezone.utc)).total_seconds()
    recency_at = end or event.ts_start
    recency = (replay_at - recency_at).total_seconds()
    age = (replay_at - event.observed_at).total_seconds()
    severity = {
        "low": config.low_severity_score,
        "medium": config.medium_severity_score,
        "high": config.high_severity_score,
    }[event.severity]
    feed_status = sensor["feed_status"]
    availability: EventStatus
    components = None
    stress = None
    if feed_status != "live":
        availability = feed_status
    elif age / SECONDS_PER_HOUR > config.max_observation_age_hours:
        availability = "historical"
    else:
        availability = "current"
        duration_hours = duration / SECONDS_PER_HOUR
        if end is None:
            duration_hours = min(duration_hours, config.open_duration_cap_hours)
        duration_score = 100 * min(duration_hours / config.full_duration_hours, 1.0)
        recency_score = 100 * 2 ** (-(recency / SECONDS_PER_HOUR) / config.recency_half_life_hours)
        components = {
            "severity": severity,
            "duration": round(duration_score, 4),
            "recency": round(recency_score, 4),
        }
        stress = round(min(100.0, (
            config.severity_weight * severity
            + config.duration_weight * duration_score
            + config.recency_weight * recency_score
        )), 4)

    return {
        "event_id": event.event_id,
        "dma_id": event.dma_id,
        "sensor_id": event.sensor_id,
        "ts_start": _stamp(event.ts_start),
        "ts_end": _stamp(end),
        "observed_at": _stamp(event.observed_at),
        "measurement_time_source": "measured_at" if event.measured_at is not None else "event_start_proxy",
        "observation_age_seconds": age,
        "pressure_kpa": event.pressure_kpa,
        "severity": event.severity,
        "severity_score": severity,
        "event_state": "ended" if end is not None else "ongoing",
        "duration_seconds": duration,
        "duration_basis": "recorded_interval" if end is not None else "elapsed_since_start",
        "recency_reference_at": _stamp(recency_at),
        "recency_seconds": recency,
        "feed_status": feed_status,
        "evidence_status": availability,
        "component_scores": components,
        "stress_score": stress,
    }


def _operational_context(dma_id: str, orders: Iterable[WorkOrder], replay_at: datetime) -> OperationalContext:
    by_id: dict[str, WorkOrder] = {}
    for order in orders:
        if order.dma_id == dma_id and order.opened_at <= replay_at:
            _add_unique(by_id, order.wo_id, order)
    active: list[WorkOrderContext] = []
    supplied_slas = []
    for order in sorted(by_id.values(), key=lambda item: (item.opened_at.astimezone(timezone.utc), item.wo_id)):
        if order.status not in ACTIVE_WORK_STATUSES or (order.closed_at is not None and order.closed_at <= replay_at):
            continue
        if order.sla_hours_remaining is not None:
            supplied_slas.append(order.sla_hours_remaining)
        active.append({
            "wo_id": order.wo_id,
            "dma_id": dma_id,
            "type": order.type,
            "status": order.status,
            "assignee_role": order.assignee_role,
            "opened_at": _stamp(order.opened_at),
            "age_hours": (replay_at - order.opened_at).total_seconds() / SECONDS_PER_HOUR,
            "sla_hours_remaining": order.sla_hours_remaining,
        })
    return {
        "active_count": len(active),
        "active_work_orders": active,
        "minimum_supplied_sla_hours_remaining": min(supplied_slas, default=None),
    }


def _build_evidence(events: list[EventAssessment], context: OperationalContext) -> list[Evidence]:
    evidence: list[Evidence] = []
    for event in events:
        values = (
            ("pressure_kpa", event["pressure_kpa"], "kPa", event["observed_at"],
             "Recorded pressure at the measurement time or event-start proxy."),
            ("severity", event["severity"], "category", event["ts_start"],
             "Severity category recorded by the source event."),
            ("event_start", event["ts_start"], "UTC timestamp", event["ts_start"],
             "Recorded start of the pressure event."),
            ("event_end", event["ts_end"], "UTC timestamp", event["ts_end"],
             "Recorded closure of the pressure event, when available."),
        )
        for name, value, unit, source_time, description in values:
            evidence.append({
                "source_type": "pressure_event",
                "source_id": event["event_id"],
                "measurement": name,
                "value": value,
                "unit": unit,
                "observed_at": source_time,
                "description": description,
            })
    for order in context["active_work_orders"]:
        evidence.extend((
            {"source_type": "work_order", "source_id": order["wo_id"], "measurement": "age_hours",
             "value": order["age_hours"], "unit": "h", "observed_at": order["opened_at"],
             "description": "Order age at replay, measured from the original opening time."},
            {"source_type": "work_order", "source_id": order["wo_id"], "measurement": "sla_hours_remaining",
             "value": order["sla_hours_remaining"], "unit": "h", "observed_at": None,
             "description": "Supplied SLA snapshot. Its source timestamp is unavailable."},
        ))
    return evidence


def _prior_snapshot(
    previous: HydraulicResult | None, dma_id: str, replay_at: datetime
) -> AssessmentSnapshot | None:
    if previous is None:
        return None
    if previous["dma_id"] != dma_id or previous["role"] != ROLE:
        raise ValueError("Previous hydraulic assessment belongs to a different DMA or role.")
    if datetime.fromisoformat(previous["replay_at"]) > replay_at:
        raise ValueError("Previous hydraulic assessment comes from a later replay.")
    if previous["risk_score"] is None:
        return None
    observed_at = previous["observed_at"]
    if observed_at is None or datetime.fromisoformat(observed_at) > replay_at:
        raise ValueError("Previous hydraulic assessment needs an observation available at replay.")
    return {
        "dma_id": dma_id,
        "role": ROLE,
        "observed_at": observed_at,
        "replay_at": previous["replay_at"],
        "risk_score": previous["risk_score"],
        "component_scores": deepcopy(previous["component_scores"]),
        "selected_event_id": previous["selected_event_id"],
        "pressure_events": deepcopy(previous["pressure_events"]),
        "reliability": previous["reliability"],
        "policy_version": previous["policy_version"],
    }


def assess_hydraulic(
    dma_id: str,
    *,
    replay_at: datetime,
    pressure_events: Iterable[PressureEvent] = (),
    sensor_updates: Iterable[SensorFeedState] = (),
    work_orders: Iterable[WorkOrder] = (),
    previous_assessment: HydraulicResult | None = None,
    config: HydraulicConfig = HydraulicConfig(),
) -> HydraulicResult:
    """Evaluate normalized records for one DMA without changing source data."""
    _require_aware(replay_at)
    replay_at = replay_at.astimezone(timezone.utc)
    events = _pressure_at(dma_id, pressure_events, replay_at)
    sensors = _sensor_statuses(dma_id, events, sensor_updates, replay_at)
    assessed = [_evaluate_event(event, sensors[event.sensor_id], replay_at, config) for event in events]
    eligible = [event for event in assessed if event["stress_score"] is not None]
    # One event contributes to the DMA score, regardless of repeats or overlapping sensors.
    selected = max(
        eligible,
        key=lambda event: (
            event["stress_score"], -event["observation_age_seconds"], event["event_id"],
        ),
        default=None,
    )
    display = selected or (assessed[-1] if assessed else None)
    sensor = sensors[display["sensor_id"]] if display else None
    if sensor is None and len(sensors) == 1:
        sensor = next(iter(sensors.values()))
    coverage_gap = any(item["feed_status"] != "live" for item in sensors.values())
    context = _operational_context(dma_id, work_orders, replay_at)
    result: HydraulicResult = {
        "dma_id": dma_id,
        "role": ROLE,
        "observed_at": display["observed_at"] if display else None,
        "replay_at": _stamp(replay_at),
        "risk_score": selected["stress_score"] if selected else None,
        "component_scores": selected["component_scores"] if selected else None,
        "selected_event_id": selected["event_id"] if selected else None,
        "pressure_events": assessed,
        "reliability": "unavailable",
        "data_status": "unavailable",
        "evidence_availability": "historical_only" if display else "missing",
        "evidence": _build_evidence(assessed, context),
        "sensor_status": list(sensors.values()),
        "last_live_at": sensor["last_live_at"] if sensor else None,
        "last_live_age_seconds": sensor["last_live_age_seconds"] if sensor else None,
        "observation_age_seconds": display["observation_age_seconds"] if display else None,
        "last_known_assessment": None,
        "operational_context": context,
        "review_required": True,
        "recommended_action": "Obtain a current pressure reading and check the available operating context.",
        "limitations": ["Event stress is a screening score. Pressure events alone cannot establish the cause of a hydraulic concern."],
        "policy_version": POLICY_VERSION,
    }
    if any(event["measurement_time_source"] == "event_start_proxy" for event in assessed):
        result["limitations"].append("Where a distinct measurement time is missing, the event start is used as a proxy.")
    if context["active_count"]:
        result["limitations"].append("Work-order SLA values are supplied snapshots and do not change the hydraulic score.")

    if selected is not None and selected["stress_score"] is not None:
        result["data_status"] = "partial" if coverage_gap else "current"
        result["evidence_availability"] = "usable_event"
        result["reliability"] = "limited"
        if (
            not coverage_gap
            and selected["measurement_time_source"] == "measured_at"
            and selected["observation_age_seconds"] / SECONDS_PER_HOUR <= config.fresh_measurement_hours
        ):
            result["reliability"] = "moderate"
        result["review_required"] = (
            coverage_gap or selected["event_state"] == "ongoing" or selected["stress_score"] >= config.review_score
        )
        result["recommended_action"] = (
            "Verify the pressure event with a current reading and review any feed gaps."
            if result["review_required"] else "Monitor for recurrence and verify pressure if symptoms persist."
        )
    else:
        if display is not None:
            result["data_status"] = display["evidence_status"]
            result["reliability"] = "unavailable" if display["evidence_status"] == "offline" else "low"
            result["recommended_action"] = "Check feed health and obtain a new pressure reading. Review the historical event."
        result["last_known_assessment"] = _prior_snapshot(previous_assessment, dma_id, replay_at)
    return result
