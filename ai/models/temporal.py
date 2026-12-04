"""Explainable, point-in-time scoring for the temporal NRW role."""

from copy import deepcopy
from dataclasses import dataclass
from datetime import datetime, timezone
from math import isclose, isfinite
from typing import Literal, TypedDict

from ai.features import MetricFeatures

ROLE = "temporal_nrw"
POLICY_VERSION = "temporal-nrw-v1"
Reliability = Literal["moderate", "limited", "low", "unavailable"]
DataStatus = Literal["current", "partial", "stale", "unavailable", "insufficient_history", "billing_artifact"]
EvidenceValue = float | int | str | bool | list[str] | None


@dataclass(frozen=True)
class TemporalConfig:
    night_flow_weight: float = 0.45
    apparent_loss_weight: float = 0.35
    persistence_weight: float = 0.20
    score_start_z: float = 2.0
    anomaly_z: float = 3.0
    score_full_z: float = 20.0
    min_night_flow_uplift_pct: float = 5.0
    gradual_max_uplift_pct: float = 30.0
    gradual_min_rises: int = 2
    sustained_min_days: int = 2
    full_persistence_days: int = 4
    max_observation_age_hours: float = 36.0

    def __post_init__(self) -> None:
        weights = (self.night_flow_weight, self.apparent_loss_weight, self.persistence_weight)
        if not all(isfinite(weight) and 0 <= weight <= 1 for weight in weights):
            raise ValueError("Score weights must be finite fractions between zero and one.")
        if self.night_flow_weight <= 0 or self.apparent_loss_weight <= 0 or not isclose(sum(weights), 1):
            raise ValueError("Both anomaly signals need positive weights and all weights must sum to one.")
        if not 0 <= self.score_start_z < self.anomaly_z < self.score_full_z < float("inf"):
            raise ValueError("Configure increasing finite Z thresholds.")
        if not 0 < self.min_night_flow_uplift_pct <= self.gradual_max_uplift_pct < float("inf"):
            raise ValueError("Configure positive finite uplift bounds.")
        if self.gradual_min_rises < 1 or not 2 <= self.sustained_min_days <= self.full_persistence_days:
            raise ValueError("Configure valid observed-day thresholds.")
        if not 0 < self.max_observation_age_hours < float("inf"):
            raise ValueError("The observation age limit must be finite and positive.")


class Evidence(TypedDict):
    measurement: str
    value: EvidenceValue
    unit: str
    observed_at: str | None
    description: str


class RiskPattern(TypedDict):
    code: str
    explanation: str
    evidence_measurements: list[str]


class ComponentScores(TypedDict):
    night_flow_anomaly: float | None
    apparent_loss_anomaly: float | None
    persistence: float | None


class AssessmentSnapshot(TypedDict):
    dma_id: str
    role: str
    observed_at: str | None
    replay_at: str
    risk_score: float | None
    component_scores: ComponentScores
    risk_patterns: list[RiskPattern]
    evidence: list[Evidence]
    baseline_sample_count: int | None
    synthetic_baseline_count: int | None
    reliability: Reliability
    policy_version: str


class TemporalResult(AssessmentSnapshot):
    data_status: DataStatus
    review_required: bool
    recommended_action: str
    last_known_assessment: AssessmentSnapshot | None
    limitations: list[str]


def _timestamp(value: datetime) -> str:
    if value.utcoffset() is None:
        raise ValueError("Use a timezone-aware timestamp.")
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _measurement(
    name: str, value: EvidenceValue, unit: str, observed_at: str | None, description: str
) -> Evidence:
    if isinstance(value, float) and not isfinite(value):
        value = None
    return {
        "measurement": name,
        "value": value,
        "unit": unit,
        "observed_at": observed_at,
        "description": description,
    }


def _observation_evidence(features: MetricFeatures, observed_at: str) -> list[Evidence]:
    night = features.night_flow_baseline
    loss = features.apparent_loss_baseline
    values = (
        ("inflow_kl", features.inflow_kl, "kL/day", "Recorded daily inflow."),
        ("metered_consumption_kl", features.metered_consumption_kl, "kL/day", "Recorded daily metered consumption."),
        ("night_flow_kl_h", features.night_flow_kl_h, "kL/h", "Recorded overnight minimum flow."),
        ("apparent_loss_kl", features.apparent_loss_kl, "kL/day", "Inflow minus metered consumption."),
        ("apparent_loss_pct", features.apparent_loss_pct, "%", "Signed water balance as a percentage of inflow."),
        ("night_flow_median", night.median, "kL/h", "Median night flow in eligible prior daily observations."),
        ("apparent_loss_median", loss.median, "kL/day", "Median water balance in eligible prior daily observations."),
        ("night_flow_mad", night.mad, "kL/h", "Median absolute deviation of historical night flow."),
        ("apparent_loss_mad", loss.mad, "kL/day", "Median absolute deviation of historical apparent loss."),
        ("night_flow_robust_z", features.night_flow_robust_z, "robust units", "Signed night-flow deviation from its median."),
        ("apparent_loss_robust_z", features.apparent_loss_robust_z, "robust units", "Signed water-balance deviation from its median."),
        ("night_flow_vs_median_pct", features.night_flow_vs_median_pct, "%", "Night-flow change from its historical median."),
        ("night_flow_day_over_day_pct", features.night_flow_day_over_day_pct, "%", "Night-flow change from the preceding observed day."),
        ("consecutive_rising_night_flow_steps", features.consecutive_rising_night_flow_steps, "steps", "Adjacent observed days on which night flow increased."),
        ("consecutive_elevated_night_flow_days", features.consecutive_elevated_night_flow_days, "days", "Consecutive observed days with elevated night flow."),
        ("night_baseline_samples", night.count, "samples", "Eligible prior night-flow observations."),
        ("night_baseline_synthetic_samples", night.generated_count, "samples", "Generated observations in the night-flow baseline."),
        ("loss_baseline_samples", loss.count, "samples", "Eligible prior apparent-loss observations."),
        ("loss_baseline_synthetic_samples", loss.generated_count, "samples", "Generated observations in the apparent-loss baseline."),
        ("observation_age_seconds", features.observation_age_seconds, "s", "Elapsed time from the original reading to this replay."),
        ("data_quality_flags", list(features.data_quality_flags), "flags", "Effective observation quality at replay time."),
        ("demand_like_increase", features.demand_like_increase, "boolean", "Parallel growth in inflow and consumption with nearly flat night flow."),
    )
    return [_measurement(name, value, unit, observed_at, description) for name, value, unit, description in values]


def _record_pattern(result: TemporalResult, code: str, explanation: str, *measurements: str) -> None:
    result["risk_patterns"].append({
        "code": code,
        "explanation": explanation,
        "evidence_measurements": list(measurements),
    })


def _positive_z_score(z: float | None, config: TemporalConfig) -> float | None:
    if z is None or not isfinite(z):
        return None
    # Clamp first so a large finite deviation cannot overflow the transformation.
    bounded_z = min(max(z, config.score_start_z), config.score_full_z)
    return 100 * (bounded_z - config.score_start_z) / (config.score_full_z - config.score_start_z)


def _previous_snapshot(
    previous: TemporalResult | None, result: TemporalResult, replay_at: datetime
) -> AssessmentSnapshot | None:
    if previous is None:
        return None
    if previous["dma_id"] != result["dma_id"] or previous["role"] != ROLE:
        raise ValueError("Previous assessment came from a different DMA or intelligence role.")
    if datetime.fromisoformat(previous["replay_at"]) > replay_at:
        raise ValueError("Previous assessment cannot come from a later replay.")
    if previous["data_status"] != "current" or previous["risk_score"] is None:
        return None
    current_at = result["observed_at"]
    previous_at = previous["observed_at"]
    if previous_at is None or datetime.fromisoformat(previous_at) > replay_at:
        raise ValueError("Previous assessment needs an observation available by the replay time.")
    if current_at is not None and datetime.fromisoformat(previous_at) > datetime.fromisoformat(current_at):
        raise ValueError("Previous assessment cannot come from a later observation.")
    return {
        "dma_id": previous["dma_id"],
        "role": previous["role"],
        "observed_at": previous_at,
        "replay_at": previous["replay_at"],
        "risk_score": previous["risk_score"],
        "component_scores": deepcopy(previous["component_scores"]),
        "risk_patterns": deepcopy(previous["risk_patterns"]),
        "evidence": deepcopy(previous["evidence"]),
        "baseline_sample_count": previous["baseline_sample_count"],
        "synthetic_baseline_count": previous["synthetic_baseline_count"],
        "reliability": previous["reliability"],
        "policy_version": previous["policy_version"],
    }


def _pattern_scores(result: TemporalResult, features: MetricFeatures, config: TemporalConfig) -> None:
    night_score = _positive_z_score(features.night_flow_robust_z, config)
    loss_score = _positive_z_score(features.apparent_loss_robust_z, config)
    days = features.consecutive_elevated_night_flow_days if features.is_daily else None
    persistence = None
    if days is not None:
        extra_days = min(max(days - 1, 0), config.full_persistence_days - 1)
        persistence = 100 * extra_days / (config.full_persistence_days - 1)

    result["component_scores"] = {
        "night_flow_anomaly": round(night_score, 2) if night_score is not None else None,
        "apparent_loss_anomaly": round(loss_score, 2) if loss_score is not None else None,
        "persistence": round(persistence, 2) if persistence is not None else None,
    }
    if night_score is None or loss_score is None:
        return
    weighted = night_score * config.night_flow_weight + loss_score * config.apparent_loss_weight
    used_weight = config.night_flow_weight + config.apparent_loss_weight
    if persistence is not None:
        weighted += persistence * config.persistence_weight
        used_weight += config.persistence_weight
    result["risk_score"] = round(min(100.0, weighted / used_weight), 2)


def _record_demand(result: TemporalResult) -> None:
    _record_pattern(
        result, "demand_like_increase",
        "Inflow and metered consumption rose together while the daily changes in night flow and apparent loss stayed small.",
        "inflow_kl", "metered_consumption_kl", "night_flow_day_over_day_pct", "apparent_loss_kl", "demand_like_increase",
    )


def _classify_scored(result: TemporalResult, features: MetricFeatures, config: TemporalConfig) -> None:
    night_z = features.night_flow_robust_z
    loss_z = features.apparent_loss_robust_z
    uplift = features.night_flow_vs_median_pct
    if night_z is None or loss_z is None:
        return

    sustained = features.is_daily and (
        features.consecutive_elevated_night_flow_days is not None
        and features.consecutive_elevated_night_flow_days >= config.sustained_min_days
    )
    loss_support = features.apparent_loss_kl is not None and features.apparent_loss_kl > 0
    suspected = (
        night_z >= config.anomaly_z
        and loss_z >= config.anomaly_z
        and uplift is not None
        and isfinite(uplift)
        and uplift >= config.min_night_flow_uplift_pct
        and loss_support
    )
    demand = features.is_daily and features.demand_like_increase is True

    if suspected:
        _record_pattern(
            result, "suspected_physical_loss",
            "Night flow and apparent loss are both elevated relative to this DMA's prior readings. Verify the cause.",
            "night_flow_kl_h", "apparent_loss_kl", "apparent_loss_pct", "night_flow_vs_median_pct",
            "night_flow_robust_z", "apparent_loss_robust_z", "consecutive_elevated_night_flow_days",
        )
        result["recommended_action"] = (
            "Verify the sustained loss signal with field and meter evidence."
            if sustained else "Verify the unusual reading and check the next daily observation."
        )
    if suspected and sustained and (
        features.consecutive_rising_night_flow_steps is not None
        and features.consecutive_rising_night_flow_steps >= config.gradual_min_rises
        and uplift <= config.gradual_max_uplift_pct
    ):
        _record_pattern(
            result, "gradual_loss_increase",
            "Night flow rose on consecutive observed days with a moderate cumulative uplift and elevated apparent loss.",
            "consecutive_rising_night_flow_steps", "night_flow_vs_median_pct", "night_flow_kl_h",
            "night_flow_day_over_day_pct", "apparent_loss_kl", "apparent_loss_robust_z",
        )
    if demand:
        _record_demand(result)
        if suspected and sustained:
            _record_pattern(
                result, "combined_stress",
                "The demand-like increase coexists with a sustained loss signal and warrants separate verification.",
                "inflow_kl", "metered_consumption_kl", "apparent_loss_kl", "demand_like_increase",
                "night_flow_robust_z", "consecutive_elevated_night_flow_days",
            )
            result["recommended_action"] = "Verify the demand change and continue investigating the sustained loss signal."
        elif not suspected:
            result["recommended_action"] = "Check demand and operating context and monitor the next daily reading."
    if not suspected and not demand:
        if abs(night_z) < config.anomaly_z and abs(loss_z) < config.anomaly_z:
            _record_pattern(
                result, "normal",
                "Both readings are within the temporal screening bounds for this observation.",
                "night_flow_kl_h", "apparent_loss_kl", "night_flow_robust_z", "apparent_loss_robust_z",
            )
            result["review_required"] = False
            result["recommended_action"] = "Continue monitoring and verify any open operational issues separately."
        else:
            result["recommended_action"] = "Verify the unusual measurement and look for independent corroboration."
            result["limitations"].append("The unusual deviation does not meet the corroborated physical-loss rule.")


def assess_temporal(
    features: MetricFeatures | None,
    *,
    dma_id: str | None = None,
    replay_at: datetime | None = None,
    previous_assessment: TemporalResult | None = None,
    config: TemporalConfig = TemporalConfig(),
) -> TemporalResult:
    """Score normalized features, or report unavailability using explicit replay context."""
    if features is not None:
        if dma_id is not None and dma_id != features.dma_id:
            raise ValueError("DMA does not match the features.")
        if replay_at is not None and _timestamp(replay_at) != _timestamp(features.replay_at):
            raise ValueError("Replay timestamp does not match the features.")
        dma_id, replay_at = features.dma_id, features.replay_at
    if dma_id is None or replay_at is None:
        raise ValueError("DMA and replay_at are required when observation features are unavailable.")
    replay_time = _timestamp(replay_at)
    observed_at = _timestamp(features.observed_at) if features is not None else None
    if features is not None and features.observed_at > replay_at:
        raise ValueError("Cannot assess an observation from after the replay time.")

    result: TemporalResult = {
        "dma_id": dma_id,
        "role": ROLE,
        "observed_at": observed_at,
        "replay_at": replay_time,
        "risk_score": None,
        "component_scores": {"night_flow_anomaly": None, "apparent_loss_anomaly": None, "persistence": None},
        "risk_patterns": [],
        "evidence": [],
        "baseline_sample_count": None,
        "synthetic_baseline_count": None,
        "reliability": "unavailable",
        "data_status": "unavailable",
        "review_required": True,
        "recommended_action": "Obtain a valid current reading and review any earlier evidence.",
        "last_known_assessment": None,
        "limitations": ["Temporal score measures anomaly strength and cannot establish a physical leak."],
        "policy_version": POLICY_VERSION,
    }
    if features is None:
        result["evidence"].append(_measurement(
            "observation_available", False, "boolean", None, "No observation was available for the replay."
        ))
        _record_pattern(result, "degraded_data", "No current observation is available.", "observation_available")
        result["last_known_assessment"] = _previous_snapshot(previous_assessment, result, replay_at)
        return result

    result["evidence"] = _observation_evidence(features, observed_at)
    night = features.night_flow_baseline
    loss = features.apparent_loss_baseline
    result["baseline_sample_count"] = night.count
    result["synthetic_baseline_count"] = night.generated_count
    synthetic_majority = 2 * night.generated_count > night.count or 2 * loss.generated_count > loss.count
    if synthetic_majority:
        result["limitations"].append("The reference history is predominantly synthetic. A narrow simulated spread can amplify robust deviations.")
    if not features.is_daily:
        result["limitations"].append("Intraday check. It supplies no new daily trend or persistence sample.")

    flags = set(features.data_quality_flags)
    billing = features.billing_artifact or "billing_batch" in flags
    stale = "stale" in flags or features.observation_age_seconds > config.max_observation_age_hours * 3600
    if billing:
        _record_pattern(
            result, "billing_artifact",
            "A billing-batch flag makes the signed balance unsuitable for physical-loss scoring.",
            "data_quality_flags", "inflow_kl", "metered_consumption_kl", "apparent_loss_kl", "apparent_loss_pct",
        )
    if stale or (flags != {"ok"} and not billing):
        result["data_status"] = "stale" if stale else "partial"
        result["reliability"] = "low"
        _record_pattern(
            result, "degraded_data",
            "Reading age or quality flags prevent a fresh temporal assessment.",
            "observation_age_seconds", "data_quality_flags", "night_flow_kl_h", "apparent_loss_kl",
        )
        result["last_known_assessment"] = _previous_snapshot(previous_assessment, result, replay_at)
        return result
    if billing:
        result["data_status"] = "billing_artifact"
        result["reliability"] = "low"
        result["recommended_action"] = "Review the billing batch and reconcile meter totals."
        return result

    missing_baseline = night.median is None or (features.apparent_loss_kl is not None and loss.median is None)
    if missing_baseline:
        result["data_status"] = "insufficient_history"
        _record_pattern(
            result, "insufficient_history",
            "Too few eligible prior observations support at least one required baseline.",
            "night_baseline_samples", "loss_baseline_samples", "night_flow_kl_h", "apparent_loss_kl",
        )
        result["recommended_action"] = "Collect more clean daily readings before interpreting temporal risk."
    else:
        result["data_status"] = "current"
        result["reliability"] = "limited" if synthetic_majority else "moderate"

    if features.apparent_loss_kl is None or features.apparent_loss_kl < 0:
        _record_pattern(
            result, "degraded_data",
            "The water balance is missing or negative. Verify inflow and metering before scoring physical-loss risk.",
            "inflow_kl", "metered_consumption_kl", "night_flow_kl_h", "apparent_loss_kl",
        )
        if not missing_baseline:
            result["data_status"], result["reliability"] = "partial", "low"
        result["recommended_action"] = "Verify inflow and metering data before assessing loss."
        result["last_known_assessment"] = _previous_snapshot(previous_assessment, result, replay_at)
        return result

    if missing_baseline:
        if features.is_daily and features.demand_like_increase is True:
            _record_demand(result)
        return result

    _pattern_scores(result, features, config)
    if result["risk_score"] is None:
        result["data_status"], result["reliability"] = "partial", "low"
        _record_pattern(
            result, "degraded_data",
            "A required anomaly statistic is unavailable even though baseline metadata exists.",
            "night_flow_robust_z", "apparent_loss_robust_z", "night_flow_kl_h", "apparent_loss_kl",
        )
        result["last_known_assessment"] = _previous_snapshot(previous_assessment, result, replay_at)
    else:
        _classify_scored(result, features, config)
    return result
