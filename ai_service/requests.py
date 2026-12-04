"""Validate snapshot JSON and adapt it to the existing engine input types."""

import re
from dataclasses import replace
from datetime import datetime, timezone
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, BeforeValidator, ConfigDict, Field, JsonValue, model_validator

from ai.crew_assignment import Crew, CrewCommitment
from ai.engine import GeneratedHistory, IntelligenceSnapshot, MetricQualityUpdate
from ai.features import MetricObservation
from ai.models.complaints import CitizenReport, DmaBoundary, Landmark
from ai.models.hydraulic import PressureEvent, SensorFeedState
from ai.ranking import CriticalSite, DmaRecord, WorkOrderSnapshot

ISO_TIMESTAMP = re.compile(
    r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6}0*)?(?:Z|[+-][0-9]{2}:[0-5][0-9])"
)


def parse_timestamp(value: object) -> datetime:
    if not isinstance(value, str) or not ISO_TIMESTAMP.fullmatch(value):
        raise ValueError("Expected an ISO 8601 timestamp with an explicit offset and microsecond precision.")
    try:
        return datetime.fromisoformat(value).astimezone(timezone.utc)
    except OverflowError as error:
        raise ValueError("Timestamp is outside the supported UTC range.") from error


def require_nonblank(value: str) -> str:
    if not value.strip():
        raise ValueError("Expected a nonblank string.")
    return value


Timestamp = Annotated[datetime, BeforeValidator(parse_timestamp, json_schema_input_type=datetime)]
Nonempty = Annotated[str, Field(min_length=1), AfterValidator(require_nonblank)]
Nonnegative = Annotated[float, Field(ge=0)]
Latitude = Annotated[float, Field(ge=-90, le=90)]
Longitude = Annotated[float, Field(ge=-180, le=180)]
QualityFlag = Literal["ok", "estimated", "stale", "interpolated", "billing_batch"]
QualityFlags = Annotated[tuple[QualityFlag, ...], Field(strict=False, min_length=1)]
FeedStatus = Literal["live", "stale", "offline", "unknown"]
FailureStage = Literal["features", "temporal", "hydraulic", "citizen", "fusion", "ranking", "crew"]
Ring = Annotated[tuple[Annotated[tuple[Longitude, Latitude], Field(strict=False)], ...], Field(strict=False, min_length=4)]


class JsonModel(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", allow_inf_nan=False)


class DmaInput(JsonModel):
    dma_id: Nonempty
    name: Nonempty
    zone_code: Nonempty
    population_est: Annotated[int, Field(ge=0)] | None = None


class MetricInput(JsonModel):
    dma_id: Nonempty
    ts: Timestamp
    metered_consumption_kl: Nonnegative
    night_flow_kl_h: Nonnegative
    data_quality_flags: QualityFlags
    inflow_kl: Nonnegative | None = None
    source: Literal["starter", "scenario"] = "starter"
    available_at: Timestamp | None = None


class MetricQualityInput(JsonModel):
    dma_id: Nonempty
    effective_at: Timestamp
    data_quality_flags: QualityFlags
    observation_at: Timestamp | None = None


class PressureInput(JsonModel):
    event_id: Nonempty
    dma_id: Nonempty
    ts_start: Timestamp
    severity: Literal["low", "medium", "high"]
    pressure_kpa: float
    ts_end: Timestamp | None = None
    sensor_id: Nonempty | None = None
    feed_status: FeedStatus = "unknown"
    measured_at: Timestamp | None = None
    available_at: Timestamp | None = None


class SensorInput(JsonModel):
    dma_id: Nonempty
    sensor_id: Nonempty
    feed_status: FeedStatus
    effective_at: Timestamp
    last_live_at: Timestamp | None = None


class CitizenInput(JsonModel):
    report_id: Nonempty
    ts: Timestamp
    channel: Literal["app", "call_center", "social", "ward_booth"]
    text: str
    language: Literal["bn", "en", "mixed"]
    landmark: str | None = None
    dma_id_hint: str | None = None
    lat: Latitude | None = None
    lon: Longitude | None = None
    duplicate_of: str | None = None
    available_at: Timestamp | None = None


class LandmarkInput(JsonModel):
    landmark_id: Nonempty
    landmark: Nonempty
    aliases: list[str]
    dma_id: Nonempty


class BoundaryInput(JsonModel):
    dma_id: Nonempty
    rings: Annotated[tuple[Ring, ...], Field(strict=False, min_length=1)]

    @model_validator(mode="after")
    def require_closed_rings(self):
        if any(ring[0] != ring[-1] for ring in self.rings):
            raise ValueError("Polygon rings must be closed.")
        return self


class WorkOrderInput(JsonModel):
    wo_id: Nonempty
    dma_id: Nonempty
    opened_at: Timestamp
    type: Literal["suspected_leak", "meter_audit", "pressure_survey", "illegal_connection_review"]
    status: Literal["open", "assigned", "in_progress", "escalated", "closed"]
    sla_hours_remaining: float | None = None
    assignee_role: Nonempty | None = None
    closed_at: Timestamp | None = None
    resolution_code: str | None = None
    notes: str | None = None
    available_at: Timestamp | None = None


class SiteInput(JsonModel):
    site_id: Nonempty
    dma_id: Nonempty
    name: Nonempty
    site_type: Literal["hospital", "clinic", "school", "other"]


class CrewInput(JsonModel):
    crew_id: Nonempty
    crew_name: Nonempty
    crew_type: Literal["acoustic_survey", "excavation_repair", "pressure_survey", "meter_audit"]
    shift: Literal["day", "night"]
    shift_start: Timestamp
    shift_end: Timestamp
    status: Literal["available", "busy", "off_shift"]
    assignee_role: Nonempty | None = None
    base_zone_code: Nonempty | None = None
    max_jobs_per_shift: Annotated[int, Field(ge=1)] | None = None
    available_at: Timestamp | None = None


class CommitmentInput(JsonModel):
    crew_id: Nonempty
    shift_start: Timestamp
    as_of: Timestamp
    committed_jobs: Annotated[int, Field(ge=0)] | None
    occupied_now: bool | None = None


class SnapshotInput(JsonModel):
    dma_master: Annotated[list[DmaInput], Field(min_length=1)]
    metrics: list[MetricInput] = Field(default_factory=list)
    metric_quality_updates: list[MetricQualityInput] = Field(default_factory=list)
    pressure_events: list[PressureInput] = Field(default_factory=list)
    sensor_updates: list[SensorInput] = Field(default_factory=list)
    pressure_ingest_status: Literal["ok", "degraded", "down", "unknown"] | None = None
    citizen_reports: list[CitizenInput] | None = None
    complaint_feed_available: bool = True
    landmarks: list[LandmarkInput] = Field(default_factory=list)
    boundaries: list[BoundaryInput] = Field(default_factory=list)
    work_orders: list[WorkOrderInput] | None = None
    critical_sites: list[SiteInput] | None = None
    crews: list[CrewInput] | None = None
    commitments: list[CommitmentInput] = Field(default_factory=list)


def strip_evaluation_labels(value: JsonValue) -> JsonValue:
    if isinstance(value, dict):
        return {
            key: strip_evaluation_labels(item) for key, item in value.items()
            if key not in {"ground_truth_tag", "groundTruthTag"}
        }
    if isinstance(value, list):
        return [strip_evaluation_labels(item) for item in value]
    return value


class RunRequest(JsonModel):
    timeline_id: Nonempty
    replay_at: Timestamp
    snapshot: SnapshotInput
    previous_assessments: dict[str, JsonValue] | None = None
    simulate_failed_stages: list[FailureStage] = Field(default_factory=list)

    @model_validator(mode="before")
    @classmethod
    def discard_evaluation_labels(cls, value):
        return strip_evaluation_labels(value)


class SnapshotError(ValueError):
    """Input failure with a safe, server-defined location and reason."""

    def __init__(self, field: str, code: str, index: int):
        self.issue = {"location": ["body", "snapshot", field, index], "code": code}


ROW_TYPES = {
    "dma_master": DmaRecord,
    "metrics": MetricObservation,
    "metric_quality_updates": MetricQualityUpdate,
    "pressure_events": PressureEvent,
    "sensor_updates": SensorFeedState,
    "citizen_reports": CitizenReport,
    "landmarks": Landmark,
    "boundaries": DmaBoundary,
    "work_orders": WorkOrderSnapshot,
    "critical_sites": CriticalSite,
    "crews": Crew,
    "commitments": CrewCommitment,
}


def adapt_snapshot(request: RunRequest, history: GeneratedHistory) -> IntelligenceSnapshot:
    master = {}
    records = {}
    for field, row_type in ROW_TYPES.items():
        rows = getattr(request.snapshot, field)
        if rows is None:
            records[field] = None
            continue
        adapted = []
        for index, row in enumerate(rows):
            values = row.model_dump()
            if field == "landmarks":
                values["aliases"] = "|".join(values["aliases"])
            try:
                record = row_type(**values)
            except ValueError as error:
                raise SnapshotError(field, "invalid_record", index) from error
            if isinstance(record, DmaRecord):
                if master.setdefault(record.dma_id, record) != record:
                    raise SnapshotError(field, "conflicting_dma", index)
            elif "dma_id" in values and record.dma_id not in master:
                raise SnapshotError(field, "unknown_dma", index)
            adapted.append(record)
        records[field] = tuple(adapted)

    return IntelligenceSnapshot(
        timeline_id=request.timeline_id,
        generated_history=replace(history, observations=tuple(row for row in history.observations if row.dma_id in master)),
        pressure_ingest_status=request.snapshot.pressure_ingest_status,
        complaint_feed_available=request.snapshot.complaint_feed_available,
        **records,
    )
