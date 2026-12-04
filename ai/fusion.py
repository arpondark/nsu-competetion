"""Point-in-time evidence fusion for the three Phase 3–5 intelligence roles."""

import json
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import datetime, timezone
from math import isclose, isfinite

from ai.models.complaints import ROLE as CITIZEN_ROLE
from ai.models.hydraulic import ROLE as HYDRAULIC_ROLE
from ai.models.temporal import ROLE as TEMPORAL_ROLE

POLICY_VERSION = "evidence-fusion-v1"
ROLES = {"temporal": TEMPORAL_ROLE, "hydraulic": HYDRAULIC_ROLE, "citizen": CITIZEN_ROLE}
STALE_STATES = {"stale", "offline", "outdated_snapshot"}
FRESH_STATES = {"usable", "stable_measurements"}
DEGRADED_STATES = STALE_STATES | {"failed", "invalid", "degraded_measurement", "missing_role"}
TIME_FIELDS = {
    "observed_at", "replay_at", "ts_start", "ts_end", "last_live_at", "effective_at",
    "recency_reference_at", "started_at", "last_report_at", "opened_at", "closed_at",
}


@dataclass(frozen=True)
class RoleFailure:
    """Structured upstream failure. Use a sanitized operator-facing message."""

    code: str
    message: str


@dataclass(frozen=True)
class FusionConfig:
    temporal_weight: float = 0.50
    hydraulic_weight: float = 0.30
    citizen_weight: float = 0.20
    moderate_reliability: float = 1.0
    limited_reliability: float = 0.70
    low_reliability: float = 0.35
    synthetic_reliability_cap: float = 0.60
    ambiguous_complaint_cap: float = 0.50
    temporal_fresh_hours: float = 36.0
    hydraulic_fresh_hours: float = 12.0
    citizen_fresh_hours: float = 6.0
    hydraulic_relevance: float = 0.65
    citizen_symptom_relevance: float = 0.35
    citizen_visible_loss_relevance: float = 0.60
    hydraulic_support_threshold: float = 35.0
    service_review_threshold: float = 20.0
    normalizing_drop: float = 20.0
    moderate_coverage: float = 0.45
    high_coverage: float = 0.75

    def __post_init__(self) -> None:
        weights = tuple(self.weights().values())
        if not all(0 < weight < 1 for weight in weights) or not isclose(sum(weights), 1):
            raise ValueError("Fusion weights must be positive and sum to one.")
        if not 0 < self.low_reliability <= self.limited_reliability <= self.moderate_reliability <= 1:
            raise ValueError("Reliability factors must be positive, ordered and no greater than one.")
        fractions = (
            self.synthetic_reliability_cap, self.ambiguous_complaint_cap, self.hydraulic_relevance,
            self.citizen_symptom_relevance, self.citizen_visible_loss_relevance,
        )
        if not all(0 < value <= 1 for value in fractions):
            raise ValueError("Relevance factors and reliability caps must be within (0, 1].")
        if not 0 < self.moderate_coverage <= self.high_coverage <= 1:
            raise ValueError("Invalid confidence coverage thresholds.")
        if not all(0 < hours < float("inf") for hours in (
            self.temporal_fresh_hours, self.hydraulic_fresh_hours, self.citizen_fresh_hours,
        )):
            raise ValueError("Freshness limits must be finite and positive.")
        if not all(0 < score <= 100 for score in (
            self.hydraulic_support_threshold, self.service_review_threshold, self.normalizing_drop,
        )):
            raise ValueError("Decision thresholds must be within (0, 100].")

    def weights(self) -> dict[str, float]:
        return {"temporal": self.temporal_weight, "hydraulic": self.hydraulic_weight, "citizen": self.citizen_weight}

    def reliability(self) -> dict[str, float]:
        return {
            "moderate": self.moderate_reliability, "limited": self.limited_reliability,
            "low": self.low_reliability, "unavailable": 0.0,
        }


@dataclass
class _Source:
    key: str
    state: str = "missing_role"
    reason: str = "No role result was supplied."
    payload: Mapping | None = None
    score: float | None = None
    observed_at: str | None = None
    replay_at: str | None = None
    age_hours: float | None = None
    reliability: str = "unavailable"
    base_factor: float = 0.0
    factor: float = 0.0
    penalties: list[str] = field(default_factory=list)
    patterns: set[str] = field(default_factory=set)
    evidence: list[dict] = field(default_factory=list)
    historical: list[dict] = field(default_factory=list)
    error: dict | None = None
    synthetic_fraction: float | None = None
    relevance: float = 0.0
    physical_signal: float | None = None
    points: float | None = None

    @property
    def fresh(self) -> bool:
        return self.state in FRESH_STATES and self.factor > 0


def _parse_timestamp(value: str) -> datetime:
    stamp = datetime.fromisoformat(value)
    if stamp.utcoffset() is None:
        raise ValueError("Timestamps must include a timezone.")
    return stamp.astimezone(timezone.utc)


def _stamp(value: datetime) -> str:
    return value.isoformat().replace("+00:00", "Z")


def _check_times(payload: object, cutoff: datetime) -> None:
    if isinstance(payload, Mapping):
        for key, value in payload.items():
            if key in TIME_FIELDS and value is not None:
                if _parse_timestamp(value) > cutoff:
                    raise ValueError(f"{key} occurs after the permitted snapshot.")
            elif isinstance(value, (Mapping, list, tuple)):
                _check_times(value, cutoff)
    elif isinstance(payload, (list, tuple)):
        for item in payload:
            _check_times(item, cutoff)


def _score(value: object) -> float | None:
    if value is None:
        return None
    if type(value) not in (int, float) or not isfinite(value) or not 0 <= value <= 100:
        raise ValueError("Role risk_score must be a finite number from 0 to 100 or null.")
    return float(value)


def _patterns(payload: Mapping) -> set[str]:
    return {item["code"] for item in payload.get("risk_patterns", [])}


def _observation_evidence(key: str, dma_id: str, payload: Mapping) -> list[dict]:
    evidence = []
    for item in payload.get("evidence", []):
        if key == "hydraulic" and item.get("source_type") != "pressure_event":
            continue
        if key == "citizen":
            evidence.append({
                "source_id": item["report_id"], "observed_at": item["observed_at"],
                "measurement": "reported_symptoms", "value": sorted(item["symptoms"]), "unit": "category",
                "channel": item.get("channel"),
                "location_methods": sorted(item.get("location", {}).get("methods", [])),
                "duplicate_kind": item.get("duplicate", {}).get("kind"),
                "in_recent_window": item.get("in_recent_window"),
            })
        else:
            ts = item.get("observed_at")
            evidence.append({
                "source_id": item.get("source_id") or (f"{dma_id}@{ts}" if ts else None),
                "observed_at": ts, "measurement": item["measurement"],
                "value": item["value"], "unit": item["unit"],
            })
    return sorted(evidence, key=lambda item: (
        item["observed_at"] or "", item["source_id"] or "", item["measurement"],
    ))


def _snapshot(key: str, dma_id: str, payload: Mapping, basis: str, cutoff: datetime) -> dict:
    replay_time = _parse_timestamp(payload["replay_at"])
    if replay_time > cutoff:
        raise ValueError("Historical assessment occurs after the current replay.")
    _check_times(payload, replay_time)
    evidence = _observation_evidence(key, dma_id, payload)
    if key == "hydraulic" and not evidence:
        for event in payload.get("pressure_events", []):
            for measurement, unit in (("pressure_kpa", "kPa"), ("severity", "category")):
                evidence.append({
                    "source_id": event["event_id"], "observed_at": event["observed_at"],
                    "measurement": measurement, "value": event[measurement], "unit": unit,
                })
        evidence.sort(key=lambda item: (item["observed_at"], item["source_id"], item["measurement"]))
    return {
        "source": key, "basis": basis, "risk_score": _score(payload.get("risk_score")),
        "observed_at": payload.get("observed_at"), "replay_at": payload["replay_at"],
        "risk_patterns": sorted(_patterns(payload)), "evidence": evidence,
        "reliability": payload.get("reliability"), "component_scores": payload.get("component_scores"),
        "selected_event_id": payload.get("selected_event_id"), "policy_version": payload.get("policy_version"),
    }


def _synthetic_fraction(payload: Mapping, evidence: list[dict]) -> float | None:
    count = payload.get("baseline_sample_count")
    generated = payload.get("synthetic_baseline_count")
    loss_count = _value(evidence, "loss_baseline_samples")
    loss_generated = _value(evidence, "loss_baseline_synthetic_samples")
    ratios = []
    for total, made in ((count, generated), (loss_count, loss_generated)):
        if total is None or made is None:
            continue
        if type(total) is not int or type(made) is not int or not 0 <= made <= total:
            raise ValueError("Invalid historical baseline counts.")
        if total:
            ratios.append(made / total)
    return max(ratios, default=None)


def _value(evidence: list[dict], measurement: str) -> object:
    return next((entry["value"] for entry in evidence if entry["measurement"] == measurement), None)


def _build_source(
    key: str, dma_id: str, now: datetime, payload: Mapping, config: FusionConfig
) -> _Source:
    if payload["dma_id"] != dma_id or payload["role"] != ROLES[key]:
        raise ValueError("Role or DMA does not match the fusion request.")
    role_replay = _parse_timestamp(payload["replay_at"])
    if role_replay > now:
        raise ValueError("Role result is from a future replay.")
    json.dumps(payload, allow_nan=False)
    _check_times(payload, role_replay)
    obs = payload.get("observed_at")
    age_hours = (now - _parse_timestamp(obs)).total_seconds() / 3600 if obs is not None else None
    reliability = payload["reliability"]
    factor = config.reliability()[reliability]
    src = _Source(
        key, payload=payload, score=_score(payload.get("risk_score")), observed_at=obs,
        replay_at=payload["replay_at"], age_hours=age_hours, reliability=reliability,
        base_factor=factor, patterns=_patterns(payload), evidence=_observation_evidence(key, dma_id, payload),
    )
    if key == "temporal":
        src.synthetic_fraction = _synthetic_fraction(payload, src.evidence)
        if src.synthetic_fraction is not None and src.synthetic_fraction > 0.5:
            factor = min(factor, config.synthetic_reliability_cap)
            src.penalties.append("predominantly_synthetic_baseline")
    if key == "citizen" and "duplicate_heavy" in src.patterns:
        factor = min(factor, config.low_reliability)
        src.penalties.append("duplicate_heavy_reports")
    if key == "citizen" and "ambiguous_complaints" in src.patterns:
        factor = min(factor, config.ambiguous_complaint_cap)
        src.penalties.append("ambiguous_reports")

    status = payload["data_status"]
    age_limit = {
        "temporal": config.temporal_fresh_hours, "hydraulic": config.hydraulic_fresh_hours,
        "citizen": config.citizen_fresh_hours,
    }[key]
    if role_replay < now:
        src.state, src.reason = "outdated_snapshot", "Role output predates this replay. Recompute it for current use."
    elif status in ("stale", "offline", "historical"):
        src.state, src.reason = status, "Source reports historical, stale or offline evidence."
    elif src.age_hours is not None and src.age_hours > age_limit:
        src.state, src.reason = "historical", "Original observation exceeds the fusion freshness limit."
    elif key == "temporal" and (status == "billing_artifact" or "billing_artifact" in src.patterns):
        src.state, src.reason = "non_physical", "Flagged billing evidence is excluded from physical-loss scoring."
    elif key == "citizen" and status == "no_reports":
        src.state, src.reason = "no_report_activity", "No recent complaint activity in the available window."
    elif status == "insufficient_history":
        src.state, src.reason = "insufficient_history", "Temporal baseline has insufficient eligible history."
    elif status == "partial" and src.score is None:
        src.state, src.reason = "degraded_measurement", "Role found degraded measurements and withheld its score."
    elif src.score is None or src.age_hours is None or factor <= 0:
        src.state, src.reason = "missing_evidence", "No usable current score, observation time or reliability."
    elif status in ("current", "partial"):
        src.state, src.reason = "usable", "Current role score and timestamp pass the freshness checks."
        src.factor = factor
        if key == "temporal" and "normal" in src.patterns:
            src.state, src.reason = "stable_measurements", "Temporal metrics are within the role’s screening bounds."
    else:
        src.state, src.reason = "missing_evidence", "Source state does not support a current assessment."

    last = payload.get("last_known_assessment")
    if isinstance(last, Mapping) and src.state not in FRESH_STATES:
        if last["dma_id"] != dma_id or last["role"] != ROLES[key]:
            raise ValueError("Historical assessment does not match its source.")
        src.historical.append(_snapshot(key, dma_id, last, "last_known_assessment", role_replay))
    elif src.state in STALE_STATES | {"historical"} and obs is not None:
        src.historical.append(_snapshot(key, dma_id, payload, "older_source_observation", role_replay))
    if key == "hydraulic" and src.fresh:
        older_ids = {event["event_id"] for event in payload.get("pressure_events", [])
                     if event["evidence_status"] != "current"
                     or (now - _parse_timestamp(event["observed_at"])).total_seconds() / 3600 > config.hydraulic_fresh_hours}
        older = [item for item in src.evidence if item["source_id"] in older_ids]
        if older:
            src.historical.append({
                "source": key, "basis": "other_historical_pressure_events", "risk_score": None,
                "observed_at": older[-1]["observed_at"], "replay_at": src.replay_at,
                "reliability": None, "risk_patterns": [], "evidence": older,
            })
        src.evidence = [item for item in src.evidence if item["source_id"] not in older_ids]
    if key == "citizen":
        older = [item for item in src.evidence if item["in_recent_window"] is False]
        if older:
            src.historical.append({
                "source": key, "basis": "complaint_context_window", "risk_score": None,
                "observed_at": older[-1]["observed_at"], "replay_at": src.replay_at,
                "reliability": None, "risk_patterns": [], "evidence": older,
            })
    return src


def _failure_error(state: str, code: str, message: str) -> dict:
    return {"status": state, "code": code, "message": message}


def _read_sources(
    dma_id: str, now: datetime, outputs: dict[str, Mapping | None],
    failures: Mapping[str, RoleFailure], config: FusionConfig,
) -> dict[str, _Source]:
    sources = {}
    for key, output in outputs.items():
        failure = failures.get(key)
        if failure is not None:
            if isinstance(failure, RoleFailure) and isinstance(failure.code, str) and isinstance(failure.message, str):
                sources[key] = _Source(key, state="failed", reason="The intelligence role reported a failure.",
                                       error=_failure_error("failed", failure.code, failure.message))
            else:
                sources[key] = _Source(key, state="invalid", reason="A role failure descriptor failed validation.",
                                       error=_failure_error("invalid", "invalid_failure_descriptor", "Expected a RoleFailure with a code and message."))
        elif output is None:
            sources[key] = _Source(key, error=_failure_error("missing", "role_not_supplied", "No role result was supplied."))
        else:
            try:
                sources[key] = _build_source(key, dma_id, now, output, config)
            except (TypeError, ValueError, KeyError, AttributeError, OverflowError, RecursionError) as error:
                # The timestamp and score validators may carry useful fixed messages.
                message = str(error) if type(error) is ValueError and str(error).startswith((
                    "Role ", "Historical ", "Invalid historical ", "observed_at occurs",
                    "replay_at occurs", "ts_start occurs", "ts_end occurs",
                )) else f"Source payload validation failed ({type(error).__name__})."
                sources[key] = _Source(key, state="invalid", reason="A source payload failed validation.",
                                       error=_failure_error("invalid", "invalid_role_result", message))
    return sources


def _public_source(src: _Source) -> dict:
    payload = src.payload or {}
    evidence = [item for item in src.evidence if item.get("in_recent_window") is not False]
    details = {}
    if src.key == "temporal":
        details = {key: payload.get(key) for key in ("baseline_sample_count", "synthetic_baseline_count")}
        details["synthetic_fraction"] = src.synthetic_fraction
    elif src.key == "hydraulic":
        details = {
            "selected_event_id": payload.get("selected_event_id"),
            "sensor_status": sorted(payload.get("sensor_status", []), key=lambda row: row.get("sensor_id") or ""),
        }
    elif src.key == "citizen":
        details = {key: payload.get(key) for key in (
            "raw_report_count", "explicit_duplicate_count", "effective_report_count",
            "scorable_effective_report_count", "cluster_count", "symptom_distribution", "unresolved_report_count",
        )}
    return {
        "role": ROLES[src.key], "state": src.state, "reason": src.reason,
        "data_status": payload.get("data_status"), "original_score": src.score,
        "current_score": src.score if src.fresh else None,
        "observed_at": src.observed_at, "replay_at": src.replay_at,
        "observation_age_hours": round(src.age_hours, 4) if src.age_hours is not None else None,
        "reliability": src.reliability, "risk_patterns": sorted(src.patterns),
        "evidence_scope": "current" if src.fresh else "historical" if src.state in STALE_STATES | {"historical"} else "context",
        "evidence": evidence, "details": details, "policy_version": payload.get("policy_version"),
    }


def _apply_weights(sources: dict[str, _Source], config: FusionConfig) -> tuple[float | None, float | None, list[str]]:
    temporal, hydraulic, citizen = (sources[key] for key in ROLES)
    physical_loss = temporal.fresh and "suspected_physical_loss" in temporal.patterns and bool(temporal.score)
    hydraulic_support = hydraulic.fresh and hydraulic.score is not None and hydraulic.score >= config.hydraulic_support_threshold
    if physical_loss:
        temporal.relevance, temporal.physical_signal = 1.0, temporal.score
    elif temporal.fresh and temporal.state == "stable_measurements":
        temporal.relevance, temporal.physical_signal = 1.0, 0.0
    if hydraulic_support:
        hydraulic.relevance, hydraulic.physical_signal = config.hydraulic_relevance, hydraulic.score
    symptoms = (citizen.payload or {}).get("symptom_distribution") or {}
    if citizen.fresh and (physical_loss or hydraulic_support) and citizen.score:
        if symptoms.get("suspected_leakage", 0) > 0:
            citizen.relevance = config.citizen_visible_loss_relevance
        elif any(symptoms.get(code, 0) > 0 for code in ("low_water_pressure", "no_water_supply")):
            citizen.relevance = config.citizen_symptom_relevance
        if citizen.relevance:
            citizen.physical_signal = citizen.score

    usable_points = []
    supporters = []
    for key, weight in config.weights().items():
        source = sources[key]
        if source.physical_signal is not None:
            source.points = round(weight * source.factor * source.relevance * source.physical_signal, 4)
            usable_points.append(source.points)
            if source.points > 0:
                supporters.append(key)
    physical_score = round(min(100.0, sum(usable_points)), 4) if usable_points else None
    service_score = citizen.score if citizen.fresh else 0.0 if citizen.state == "no_report_activity" else None
    return physical_score, service_score, supporters


def _coverage(sources: dict[str, _Source], weights: dict[str, float]) -> dict:
    fresh = [key for key, src in sources.items() if src.fresh]
    relevant = [key for key, src in sources.items() if src.physical_signal is not None]
    return {
        "fresh_roles": fresh,
        "physical_evidence_roles": relevant,
        "usable_weight": round(sum(weights[key] for key in fresh), 4),
        "physical_evidence_weight": round(sum(weights[key] for key in relevant), 4),
        "reliability_weighted_coverage": round(sum(weights[key] * sources[key].factor for key in fresh), 4),
    }


def _references(source: _Source) -> list[dict]:
    evidence = source.evidence
    if source.key == "temporal":
        evidence = [item for item in evidence if item["measurement"] in (
            "night_flow_kl_h", "apparent_loss_kl", "apparent_loss_pct", "inflow_kl", "metered_consumption_kl",
        )]
    elif source.key == "hydraulic" and source.fresh:
        event_id = (source.payload or {}).get("selected_event_id")
        evidence = [item for item in evidence if item["source_id"] == event_id]
    elif source.key == "citizen":
        evidence = [item for item in evidence if item["in_recent_window"] is not False
                    and item["duplicate_kind"] in {None, "none", "invalid_explicit"}]
    scope = "current" if source.fresh else "historical" if source.state in STALE_STATES | {"historical"} else "context"
    return [{"source": source.key, "evidence_scope": scope, **item} for item in evidence]


def _relation(kind: str, explanation: str, *sources: _Source) -> dict:
    return {
        "kind": kind, "explanation": explanation, "sources": [source.key for source in sources],
        "evidence": [item for source in sources for item in _references(source)],
    }


def _compare_sources(
    sources: dict[str, _Source], supporters: list[str], service: float | None, config: FusionConfig
) -> tuple[list[dict], list[dict]]:
    temporal, hydraulic, citizen = (sources[key] for key in ROLES)
    agree, disagree = [], []
    if len(supporters) >= 2:
        agree.append(_relation(
            "physical_loss_hypothesis", "Multiple timely sources support investigation of a possible loss.",
            *(sources[key] for key in supporters),
        ))
    if citizen.fresh and service is not None and service >= config.service_review_threshold:
        if "hydraulic" in supporters:
            agree.append(_relation(
                "service_symptoms", "A timely pressure event provides separate context for the reported symptoms.",
                citizen, hydraulic,
            ))
        if temporal.state == "stable_measurements":
            disagree.append(_relation(
                "report_measurement_mismatch",
                "Stable DMA metrics limit physical-loss attribution while the reported service concern still warrants checking.",
                temporal, citizen,
            ))
    if temporal.state == "stable_measurements" and hydraulic.fresh and "hydraulic" in supporters:
        disagree.append(_relation(
            "hydraulic_temporal_disagreement",
            "A timely pressure event warrants review while the water balance does not support a loss attribution.",
            temporal, hydraulic,
        ))
    return agree, disagree


def _improvement(source: _Source, previous: _Source | None, config: FusionConfig) -> dict | None:
    if not source.fresh or previous is None or not previous.fresh or "suspected_physical_loss" not in previous.patterns:
        return None
    if source.observed_at is None or previous.observed_at is None or source.score is None or previous.score is None:
        return None
    if _parse_timestamp(source.observed_at) <= _parse_timestamp(previous.observed_at):
        return None
    if previous.score - source.score < config.normalizing_drop:
        return None
    comparisons = []
    for name in ("night_flow_kl_h", "apparent_loss_kl"):
        before, after = _value(previous.evidence, name), _value(source.evidence, name)
        if type(before) not in (float, int) or type(after) not in (float, int) or not 0 <= after < before:
            return None
        comparisons.extend(
            {"source": "temporal", "period": period, **item}
            for period, entry in (("previous", previous), ("current", source))
            for item in entry.evidence if item["measurement"] == name
        )
    return {
        "code": "improving_measurements",
        "explanation": "A newer observation shows lower night flow, lower apparent loss and a lower temporal score.",
        "evidence": comparisons,
    }


def _confidence(
    sources: dict[str, _Source], physical: float | None, service: float | None, supporters: list[str],
    coverage: dict, conflicts: list[dict], degraded: bool, config: FusionConfig,
) -> tuple[dict, dict]:
    temporal, hydraulic, citizen = (sources[key] for key in ROLES)
    reasons = []
    synthetic = temporal.synthetic_fraction is not None and temporal.synthetic_fraction > 0.5
    historical = any(entry["risk_score"] is not None and entry["risk_score"] > 0
                     for source in sources.values() for entry in source.historical)
    if physical is None:
        reasons.append("no_usable_current_physical_score")
    elif len(supporters) < 2:
        reasons.append("limited_independent_support")
    if synthetic:
        reasons.append("predominantly_synthetic_temporal_baseline")
    if conflicts:
        reasons.append("physical_attribution_disagreement")
    if degraded:
        reasons.append("stale_offline_or_failed_source")
    weighted = coverage["reliability_weighted_coverage"]
    if weighted < config.moderate_coverage:
        reasons.append("limited_reliability_weighted_coverage")
    if conflicts or degraded:
        physical_confidence = "low" if physical is not None or historical or bool(service) else "unavailable"
    elif physical is None:
        physical_confidence = "low" if historical or bool(service) else "unavailable"
    elif len(supporters) >= 2 and weighted >= config.moderate_coverage:
        physical_confidence = "moderate"
        reasons.append("corroborating_timely_sources")
        if len(supporters) == 3 and weighted >= config.high_coverage and not synthetic and all(
            src.reliability == "moderate" and not src.penalties for src in sources.values()
        ):
            physical_confidence = "high"
    else:
        physical_confidence = "low"

    service_reasons = []
    if service is None:
        service_confidence = "unavailable"
        service_reasons.append("no_usable_report_score")
    elif citizen.state == "no_report_activity":
        service_confidence = "unavailable"
        service_reasons.append("report_silence_does_not_establish_service_quality")
    elif (
        citizen.factor <= config.ambiguous_complaint_cap or degraded
        or (citizen.reliability != "moderate" and "hydraulic" not in supporters)
    ):
        service_confidence = "low"
        service_reasons.extend(citizen.penalties or ["limited_complaint_reliability"])
        if degraded:
            service_reasons.append("degraded_operational_evidence")
    else:
        service_confidence = "moderate"
        service_reasons.append("recent_identifiable_complaints")
        if hydraulic.fresh and "hydraulic" in supporters:
            service_reasons.append("timely_pressure_context")
    return {"physical_loss": physical_confidence, "service_concern": service_confidence}, {
        "physical_loss": reasons, "service_concern": service_reasons,
    }


def _decision(
    sources: dict[str, _Source], supporters: list[str], service: float | None, physical: float | None,
    conflicts: list[dict], degraded: bool, improved: dict | None, config: FusionConfig,
) -> tuple[list[dict], bool, str]:
    temporal, hydraulic, citizen = (sources[key] for key in ROLES)
    patterns = []

    def add(code: str, explanation: str, *participants: _Source) -> None:
        patterns.append({
            "code": code, "explanation": explanation,
            "evidence": [item for source in participants for item in _references(source)],
        })

    billing = "billing_artifact" in temporal.patterns
    demand = temporal.fresh and "demand_like_increase" in temporal.patterns
    physical_pattern = "temporal" in supporters
    pressure = "hydraulic" in supporters
    reported = service is not None and service >= config.service_review_threshold
    visible_loss_report = ((citizen.payload or {}).get("symptom_distribution") or {}).get("suspected_leakage", 0) > 0
    candidate_loss = physical_pattern or (pressure and "citizen" in supporters and visible_loss_report)
    prior_concerns = [
        (src, entry) for src in (temporal, hydraulic) for entry in src.historical
        if entry["risk_score"] is not None and (
            "suspected_physical_loss" in entry["risk_patterns"]
            or (src.key == "hydraulic" and entry["risk_score"] >= config.hydraulic_support_threshold)
        )
    ]

    if billing:
        add("billing_artifact", "Signed balance and billing evidence warrant meter or billing review.", temporal)
    if physical_pattern:
        add("suspected_physical_loss", "Current temporal measurements support investigating possible physical loss.",
            *(sources[key] for key in supporters))
        if "gradual_loss_increase" in temporal.patterns:
            add("gradual_loss_increase", "The temporal role found a gradual rise across observed days.", temporal)
    elif candidate_loss:
        add("suspected_physical_loss", "A recent pressure event and a resolved reported leak warrant verification.",
            hydraulic, citizen)
    if pressure:
        add("hydraulic_concern", "A timely pressure event warrants hydraulic follow-up.", hydraulic)
    if demand:
        add("demand_like_increase", "Inflow and metered consumption increased together.", temporal)
        if physical_pattern:
            add("combined_stress", "Demand-like growth coexists with sustained loss-like evidence.", temporal)
    if reported:
        add("report_driven_service_concern", "Recent complaint evidence warrants service verification.", citizen)
    if improved is not None:
        patterns.append(improved)
    if degraded:
        add("degraded_data", "One or more sources are stale, offline, invalid or failed.",
            *(src for src in sources.values() if src.state in DEGRADED_STATES
              or (src.payload or {}).get("data_status") == "partial"))
        if prior_concerns:
            patterns.append({
                "code": "unresolved_historical_concern",
                "explanation": "Earlier concern remains open to verification. The separate historical evidence retains its original time.",
                "evidence": [
                    {"source": src.key, "evidence_scope": "historical", **item}
                    for src, entry in prior_concerns for item in entry["evidence"]
                ],
            })
    if physical is None and not billing and not demand:
        add("insufficient_evidence", "There is no usable current physical-loss score.", temporal, hydraulic)

    ambiguous_service = (citizen.payload or {}).get("data_status") in {"ambiguous_reports", "unresolved_location", "duplicate_only"}
    verification = (
        degraded or bool(conflicts) or reported or pressure or candidate_loss or billing
        or ambiguous_service or physical is None
    )
    review = verification or demand or improved is not None
    if verification:
        add("verification_first", "Resolve the evidence gaps and verify the concern before choosing a field action.",
            *(src for src in sources.values() if src.fresh))
    if degraded:
        action = "Verify affected feeds or worker outputs, review earlier evidence, and obtain fresh measurements."
        if billing:
            action = "Reconcile the billing entry and meter totals while verifying affected feeds or worker outputs."
        elif reported:
            action = "Verify the reports with the control room and check affected feeds before attributing a cause."
    elif billing:
        action = "Reconcile the billing entry and meter totals, and review any separate operational or pressure concern."
    elif improved is not None:
        action = "Continue monitoring the improving readings and verify any remaining pressure or service concerns."
    elif reported and (conflicts or not candidate_loss):
        action = "Verify the reports with the control room and obtain a fresh pressure reading before attributing a cause."
    elif demand and physical_pattern:
        action = "Verify the demand change and investigate the remaining loss-like evidence."
    elif candidate_loss or pressure:
        action = "Verify the measured concern with fresh readings and independent field or meter evidence."
    elif demand:
        action = "Check current demand and operating context."
    elif ambiguous_service:
        action = "Clarify the complaint symptoms or locations and obtain independent observations."
    elif physical is None:
        action = "Collect usable DMA measurements and review available operational context."
    else:
        add("routine_monitoring", "Available temporal measurements lie within screening bounds.", temporal)
        action = "Continue routine monitoring and follow up any active operational issues separately."
    return patterns, review, action


def _context(payload: Mapping | None, dma_id: str, now: datetime) -> dict:
    orders = {}
    for order in (payload or {}).get("active_work_orders", []):
        if order["dma_id"] != dma_id or _parse_timestamp(order["opened_at"]) > now:
            continue
        if order["status"] not in {"open", "assigned", "in_progress", "escalated"}:
            continue
        if order.get("closed_at") is not None and _parse_timestamp(order["closed_at"]) <= now:
            continue
        item = {
            key: order.get(key) for key in ("wo_id", "dma_id", "type", "status", "assignee_role", "opened_at")
        }
        item["age_hours"] = round((now - _parse_timestamp(order["opened_at"])).total_seconds() / 3600, 4)
        sla = order.get("sla_hours_remaining")
        if sla is not None and (type(sla) not in (float, int) or not isfinite(sla)):
            raise ValueError("Invalid supplied SLA.")
        item["sla_hours_remaining"] = sla
        if item["wo_id"] in orders and orders[item["wo_id"]] != item:
            raise ValueError("Conflicting work-order versions.")
        orders[item["wo_id"]] = item
    active = [orders[key] for key in sorted(orders)]
    return {
        "active_count": len(active), "active_work_orders": active,
        "minimum_supplied_sla_hours_remaining": min(
            (item["sla_hours_remaining"] for item in active if item["sla_hours_remaining"] is not None),
            default=None,
        ),
    }


def _source_contributions(sources: dict[str, _Source], weights: dict[str, float]) -> dict:
    contributions = {}
    for key, src in sources.items():
        if src.physical_signal is not None:
            physical_use = "supports_investigation" if src.physical_signal > 0 else "stable_measurement"
        elif src.state in {"non_physical", "no_report_activity"}:
            physical_use = src.state
        else:
            physical_use = "available_without_physical_support" if src.fresh else "unavailable"
        contributions[key] = {
            "original_score": src.score, "weight": weights[key], "relevance": src.relevance,
            "applied_reliability_factor": src.factor, "freshness_gate": int(src.fresh),
            "physical_signal": src.physical_signal, "adjusted_physical_points": src.points, "physical_use": physical_use,
        }
    return contributions


def _assemble(
    dma_id: str, now: datetime, sources: dict[str, _Source], context: dict, config: FusionConfig,
    *, previous: _Source | None = None, errors: list[dict] | None = None,
) -> dict:
    physical, service, supporters = _apply_weights(sources, config)
    weights = config.weights()
    coverage = _coverage(sources, weights)
    degraded = any(src.state in DEGRADED_STATES
                   or (src.payload or {}).get("data_status") == "partial" for src in sources.values()) or bool(errors)
    agrees, conflicts = _compare_sources(sources, supporters, service, config)
    confidence, reasons = _confidence(sources, physical, service, supporters, coverage, conflicts, degraded, config)
    patterns, review, action = _decision(
        sources, supporters, service, physical, conflicts, degraded, _improvement(sources["temporal"], previous, config), config,
    )
    data_status = "degraded" if degraded else "current" if len(coverage["fresh_roles"]) == len(ROLES) else "partial"
    if not degraded and not coverage["fresh_roles"] and all(src.state != "non_physical" for src in sources.values()):
        data_status = "unavailable"
    return {
        "dma_id": dma_id, "replay_at": _stamp(now),
        "physical_loss_score": physical, "service_concern_score": service,
        "confidence": confidence, "confidence_reasons": reasons, "risk_patterns": patterns,
        "source_assessments": {key: _public_source(src) for key, src in sources.items()},
        "source_weights": weights,
        "reliability_factors": {
            key: {"label": src.reliability, "base": src.base_factor, "effective": src.factor, "modifiers": src.penalties}
            for key, src in sources.items()
        },
        "source_contributions": _source_contributions(sources, weights), "evidence_coverage": coverage,
        "corroborating_evidence": agrees, "conflicting_evidence": conflicts,
        "missing_evidence": [
            {"source": key, "state": src.state, "reason": src.reason}
            for key, src in sources.items() if not src.fresh and src.state not in {"no_report_activity", "non_physical"}
        ],
        "historical_evidence": [entry for source in sources.values() for entry in source.historical],
        "unavailable_roles": [{"source": key, "role": ROLES[key], **src.error}
                              for key, src in sources.items() if src.error is not None],
        "data_status": data_status, "review_required": review, "recommended_action": action,
        "operational_context": context, "fusion_errors": errors or [],
        "limitations": [
            "Scores are screening signals and carry no calibrated probability or operational rank.",
            "Complaint silence and historical observations cannot establish current service or physical conditions.",
            "SLA, work-order ownership and priority stay outside physical-loss and service scoring.",
        ],
        "policy_version": POLICY_VERSION,
    }


def fuse_evidence(
    dma_id: str,
    *,
    replay_at: datetime,
    temporal: Mapping | None = None,
    hydraulic: Mapping | None = None,
    citizen: Mapping | None = None,
    failures: Mapping[str, RoleFailure] | None = None,
    operational_context: Mapping | None = None,
    previous_temporal: Mapping | None = None,
    config: FusionConfig = FusionConfig(),
) -> dict:
    """Fuse independently computed, JSON-shaped role results for one DMA and replay."""
    if replay_at.utcoffset() is None or not dma_id:
        raise ValueError("Fusion requires a DMA ID and timezone-aware replay timestamp.")
    now = replay_at.astimezone(timezone.utc)
    outputs = {"temporal": temporal, "hydraulic": hydraulic, "citizen": citizen}
    sources = _read_sources(dma_id, now, outputs, failures or {}, config)
    errors = []
    context = None
    try:
        embedded = sources["hydraulic"]
        current_hydraulic = embedded.payload if embedded.replay_at is not None and _parse_timestamp(embedded.replay_at) == now else None
        selected_context = operational_context if operational_context is not None else (current_hydraulic or {}).get("operational_context")
        context = _context(selected_context, dma_id, now)
        json.dumps(context, allow_nan=False)
    except (TypeError, ValueError, KeyError, AttributeError, OverflowError) as error:
        errors.append({"code": "invalid_operational_context", "error_type": type(error).__name__})
        context = _context(None, dma_id, now)

    previous = None
    if previous_temporal is not None:
        try:
            previous_at = _parse_timestamp(previous_temporal["replay_at"])
            if previous_at > now:
                raise ValueError("Previous temporal result is from a later replay.")
            previous = _build_source("temporal", dma_id, previous_at, previous_temporal, config)
            if not previous.fresh:
                previous = None
        except (TypeError, ValueError, KeyError, AttributeError, OverflowError, RecursionError) as error:
            errors.append({"code": "invalid_previous_temporal", "error_type": type(error).__name__})

    try:
        result = _assemble(dma_id, now, sources, context, config, previous=previous, errors=errors)
        json.dumps(result, allow_nan=False)
        return result
    except Exception as error:
        # Preserve the response contract for an internal pipeline fault. The backend logs the structured reason.
        errors.append({"code": "fusion_evaluation_failed", "error_type": type(error).__name__})
        failed = {
            key: _Source(key, state="fusion_unavailable", reason="Fusion evaluation failed.")
            for key in ROLES
        }
        # A conservative result uses the same public shape with no pressure or complaint assertions.
        return _fallback(dma_id, now, failed, context, config, errors)


def _fallback(
    dma_id: str, now: datetime, sources: dict[str, _Source], context: dict,
    config: FusionConfig, errors: list[dict],
) -> dict:
    empty = _assemble_fallback_fields(sources, config)
    return {
        "dma_id": dma_id, "replay_at": _stamp(now), "physical_loss_score": None, "service_concern_score": None,
        "confidence": {"physical_loss": "unavailable", "service_concern": "unavailable"},
        "confidence_reasons": {"physical_loss": ["fusion_evaluation_failed"], "service_concern": ["fusion_evaluation_failed"]},
        "risk_patterns": [{"code": "degraded_data", "explanation": "Fusion could not complete a valid assessment.", "evidence": []}],
        **empty,
        "data_status": "degraded", "review_required": True,
        "recommended_action": "Review the fusion error and use validated operational context for manual follow-up.",
        "operational_context": context, "fusion_errors": errors,
        "limitations": ["Current fused scores are unavailable. Operational context remains available for human review."],
        "policy_version": POLICY_VERSION,
    }


def _assemble_fallback_fields(sources: dict[str, _Source], config: FusionConfig) -> dict:
    weights = config.weights()
    return {
        "source_assessments": {key: _public_source(src) for key, src in sources.items()},
        "source_weights": weights,
        "reliability_factors": {
            key: {"label": "unavailable", "base": 0.0, "effective": 0.0, "modifiers": []}
            for key in sources
        },
        "source_contributions": {
            key: {"original_score": None, "weight": weight, "relevance": 0.0,
                  "applied_reliability_factor": 0.0, "freshness_gate": 0,
                  "physical_signal": None, "adjusted_physical_points": None, "physical_use": "unavailable"}
            for key, weight in weights.items()
        },
        "evidence_coverage": {
            "fresh_roles": [], "physical_evidence_roles": [], "usable_weight": 0.0,
            "physical_evidence_weight": 0.0, "reliability_weighted_coverage": 0.0,
        },
        "corroborating_evidence": [], "conflicting_evidence": [],
        "missing_evidence": [{"source": key, "state": src.state, "reason": src.reason} for key, src in sources.items()],
        "historical_evidence": [], "unavailable_roles": [],
    }
