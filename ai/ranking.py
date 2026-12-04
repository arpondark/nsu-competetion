"""Operational MCDA queue from Phase 6 evidence and as-of utility context."""

import json
from collections import defaultdict
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime, timezone
from math import isclose, isfinite

from ai.crew_assignment import Crew, CrewCommitment, CrewRequest, recommend_crews
from ai.fusion import _check_times
from ai.models.hydraulic import ACTIVE_WORK_STATUSES, WorkOrder

POLICY_VERSION = "operational-ranking-v1"
HOUR_SECONDS = 3600
ACTION_LABELS = {
    "investigate_suspected_loss": "Verify the suspected physical loss with an acoustic survey and meter evidence.",
    "verify_reported_service": "Verify the reported service concern with the control room and obtain a fresh pressure reading.",
    "obtain_fresh_pressure": "Obtain a fresh pressure measurement and review the open pressure concern.",
    "meter_billing_review": "Reconcile the meter and billing evidence, and track any independent work order separately.",
    "combined_demand_loss_investigation": "Verify the demand change and investigate the sustained loss-like evidence.",
    "degraded_data_verification": "Verify sensor availability and obtain a fresh pressure measurement before interpreting the historical concern.",
    "check_demand_context": "Check current demand and operating context.",
    "manual_assessment": "Review the available work-order and impact context and obtain supporting evidence.",
    "routine_monitoring": "Continue routine monitoring and follow up any separate operational work.",
}
ORDER_STATUS_SCORES = {"open": 50.0, "assigned": 45.0, "in_progress": 60.0, "escalated": 100.0}


@dataclass(frozen=True)
class DmaRecord:
    dma_id: str
    name: str
    zone_code: str
    population_est: int | None = None

    def __post_init__(self) -> None:
        if self.population_est is not None and (type(self.population_est) is not int or self.population_est < 0):
            raise ValueError("Expected a nonnegative population estimate or null.")


@dataclass(frozen=True)
class CriticalSite:
    site_id: str
    dma_id: str
    name: str
    site_type: str

    def __post_init__(self) -> None:
        if self.site_type not in {"hospital", "clinic", "school", "other"}:
            raise ValueError("Invalid critical-site type.")


@dataclass(frozen=True)
class WorkOrderSnapshot(WorkOrder):
    """Retain source closure metadata alongside the existing WorkOrder interface."""

    resolution_code: str | None = None
    notes: str | None = None
    available_at: datetime | None = None

    def __post_init__(self) -> None:
        super().__post_init__()
        if self.available_at is not None and self.available_at.utcoffset() is None:
            raise ValueError("Work-order availability must be timezone-aware.")


@dataclass(frozen=True)
class RankingConfig:
    intelligence_weight: float = 0.55
    work_order_weight: float = 0.25
    impact_weight: float = 0.20
    sla_weight: float = 0.70
    order_age_weight: float = 0.20
    order_status_weight: float = 0.10
    critical_site_weight: float = 0.55
    population_weight: float = 0.25
    imbalance_weight: float = 0.20
    hospital_score: float = 100.0
    clinic_score: float = 70.0
    school_score: float = 50.0
    other_site_score: float = 25.0
    sla_window_hours: float = 120.0
    order_age_cap_hours: float = 336.0
    population_cap: float = 60000.0
    imbalance_cap_kl_per_day: float = 160.0
    historical_verification_hours: float = 72.0
    medium_threshold: float = 35.0
    high_threshold: float = 60.0
    critical_threshold: float = 80.0

    def __post_init__(self) -> None:
        for weights in (
            (self.intelligence_weight, self.work_order_weight, self.impact_weight),
            (self.sla_weight, self.order_age_weight, self.order_status_weight),
            (self.critical_site_weight, self.population_weight, self.imbalance_weight),
        ):
            if not all(0 <= weight <= 1 for weight in weights) or not isclose(sum(weights), 1):
                raise ValueError("Each group of MCDA weights must be nonnegative and sum to one.")
        if not 0 <= self.other_site_score <= self.school_score <= self.clinic_score <= self.hospital_score <= 100:
            raise ValueError("Critical-site exposure values must be ordered within 0–100.")
        if not 0 <= self.medium_threshold < self.high_threshold < self.critical_threshold <= 100:
            raise ValueError("Priority bands must be increasing within 0–100.")
        if not all(0 < x < float("inf") for x in (
            self.sla_window_hours, self.order_age_cap_hours, self.population_cap,
            self.imbalance_cap_kl_per_day, self.historical_verification_hours,
        )):
            raise ValueError("Ranking normalization scales must be finite and positive.")


def _utc(value: datetime) -> datetime:
    if value.utcoffset() is None:
        raise ValueError("Ranking requires timezone-aware timestamps.")
    return value.astimezone(timezone.utc)


def _parse(value: str) -> datetime:
    return _utc(datetime.fromisoformat(value))


def _stamp(value: datetime) -> str:
    return _utc(value).isoformat().replace("+00:00", "Z")


def _number(value: object) -> float | None:
    if type(value) in (int, float) and isfinite(value):
        return float(value)
    return None


def _bounded(value: float) -> float:
    return min(100.0, max(0.0, value))


def _factor(score: float | None, weight: float) -> dict:
    return {
        "score": round(score, 4) if score is not None else None,
        "weight": weight,
        "contribution": round(score * weight, 4) if score is not None else None,
    }


def _total(factors: Mapping[str, Mapping]) -> float:
    return round(_bounded(sum(item["contribution"] for item in factors.values() if item["contribution"] is not None)), 4)


def _as_of_fusion(
    dma_id: str, assessment: Mapping | None, now: datetime
) -> tuple[Mapping, str | None]:
    if assessment is None:
        return {}, "No fusion assessment was supplied."
    try:
        if assessment["dma_id"] != dma_id or _parse(assessment["replay_at"]) != now:
            raise ValueError("Fusion result is for another DMA or replay time.")
        _check_times(assessment, now)
        json.dumps(assessment, allow_nan=False)
        if not isinstance(assessment.get("source_assessments"), Mapping) or not isinstance(assessment.get("risk_patterns"), list):
            raise ValueError("Invalid fusion evidence container.")
        if not all(isinstance(source, Mapping) for source in assessment["source_assessments"].values()):
            raise ValueError("Invalid fusion source assessment.")
        if not all(isinstance(pattern, Mapping) and isinstance(pattern.get("code"), str) for pattern in assessment["risk_patterns"]):
            raise ValueError("Invalid fusion risk patterns.")
        for field in ("physical_loss_score", "service_concern_score"):
            value = assessment[field]
            if value is not None:
                number = _number(value)
                if number is None or not 0 <= number <= 100:
                    raise ValueError("Invalid fused score.")
        if any(item["code"] == "fusion_evaluation_failed" for item in assessment.get("fusion_errors", [])):
            return assessment, "Fusion evaluation failed. Rank validated workload and exposure only."
    except (TypeError, ValueError, KeyError, AttributeError, OverflowError, RecursionError) as error:
        return {}, f"Fusion result rejected at replay ({type(error).__name__})."
    return assessment, None


def _visible_orders(orders: Iterable[WorkOrder], now: datetime) -> dict[str, list[dict]]:
    by_id: dict[str, WorkOrder] = {}
    for order in orders:
        seen = getattr(order, "available_at", None)
        if order.opened_at > now or (seen is not None and seen > now):
            continue
        # The adapter must supply the prior active version for a replay before closure.
        if order.status == "closed" and order.closed_at is not None and order.closed_at > now:
            continue
        if order.wo_id in by_id and by_id[order.wo_id] != order:
            raise ValueError(f"Conflicting as-of work-order versions for {order.wo_id}.")
        by_id[order.wo_id] = order
    by_dma: dict[str, list[dict]] = defaultdict(list)
    for order in sorted(by_id.values(), key=lambda row: row.wo_id):
        is_closed = order.status == "closed" or (order.closed_at is not None and order.closed_at <= now)
        by_dma[order.dma_id].append({
            "wo_id": order.wo_id, "dma_id": order.dma_id, "opened_at": _stamp(order.opened_at),
            "type": order.type, "status": "closed" if is_closed else order.status,
            "assignee_role": order.assignee_role, "sla_hours_remaining": order.sla_hours_remaining,
            "closed_at": _stamp(order.closed_at) if is_closed and order.closed_at is not None else None,
            "resolution_code": getattr(order, "resolution_code", None) if is_closed else None,
            "notes": getattr(order, "notes", None) if is_closed else None,
        })
    return by_dma


def _order_context(rows: list[dict] | None, now: datetime, config: RankingConfig) -> tuple[dict, float | None, dict | None]:
    active, closed = [], []
    for original in rows or ():
        order = dict(original)
        if order["status"] == "closed":
            closed.append(order)
        elif order["status"] in ACTIVE_WORK_STATUSES:
            age = max(0.0, (now - _parse(order["opened_at"])).total_seconds() / HOUR_SECONDS)
            sla = _number(order.get("sla_hours_remaining"))
            components = {
                "supplied_sla": _factor(_bounded(100 * (1 - sla / config.sla_window_hours)) if sla is not None else None, config.sla_weight),
                "age": _factor(_bounded(100 * age / config.order_age_cap_hours), config.order_age_weight),
                "status": _factor(ORDER_STATUS_SCORES[order["status"]], config.order_status_weight),
            }
            order.update(age_hours=round(age, 4), urgency=_total(components), urgency_components=components)
            active.append(order)
    active.sort(key=lambda row: (-row["urgency"], row["wo_id"]))
    closed.sort(key=lambda row: (_parse(row.get("closed_at") or row["opened_at"]), row["wo_id"]), reverse=True)
    lead = active[0] if active else None
    owner_record = lead or (closed[0] if closed else None)
    context = {
        "availability": "supplied" if rows is not None else "unavailable",
        "active_count": len(active) if rows is not None else None,
        "lead_active_wo_id": lead["wo_id"] if lead else None,
        "active_work_orders": active,
        "closed_work_orders": closed,
        "owner_wo_id": owner_record["wo_id"] if owner_record else None,
        "owner_order_status": owner_record["status"] if owner_record else None,
    }
    return context, lead["urgency"] if lead else 0.0 if rows is not None else None, owner_record


def _source_score(fusion: Mapping, role: str) -> float | None:
    source = fusion.get("source_assessments", {}).get(role, {})
    if source.get("state") not in {"usable", "stable_measurements"}:
        return None
    value = _number(source.get("current_score"))
    return value if value is not None and 0 <= value <= 100 else None


def _historical_concern(fusion: Mapping, now: datetime, config: RankingConfig) -> dict | None:
    eligible = []
    for entry in fusion.get("historical_evidence", []):
        score = _number(entry.get("risk_score"))
        observed_at = entry.get("observed_at")
        if score is None or not 0 < score <= 100 or observed_at is None:
            continue
        age = (now - _parse(observed_at)).total_seconds() / HOUR_SECONDS
        supported = (
            entry.get("source") == "temporal" and "suspected_physical_loss" in entry.get("risk_patterns", [])
        ) or (entry.get("source") == "hydraulic" and score >= 35)
        if supported and 0 <= age <= config.historical_verification_hours:
            eligible.append({"source": entry["source"], "score": score, "observed_at": observed_at, "age_hours": round(age, 4)})
    return max(eligible, key=lambda item: (item["score"], -item["age_hours"], item["source"]), default=None)


def _action(
    fusion: Mapping, failure: str | None, now: datetime, config: RankingConfig
) -> tuple[str, float | None, list[dict]]:
    if failure is not None:
        return "manual_assessment", None, []
    codes = {item["code"] for item in fusion.get("risk_patterns", [])}
    physical = _number(fusion.get("physical_loss_score"))
    service = _number(fusion.get("service_concern_score"))
    temporal = _source_score(fusion, "temporal")
    hydraulic = _source_score(fusion, "hydraulic")
    options = []

    def add(code: str, urgency: float, basis: dict) -> None:
        options.append({"action": code, "urgency": round(_bounded(urgency), 4), "numeric_basis": basis})

    if "suspected_physical_loss" in codes:
        # Use one strength for the loss branch rather than summing the constituent and fused signals.
        strength = max((score for score in (temporal, physical) if score is not None), default=None)
        if strength is not None:
            combined = "combined_stress" in codes
            add(
                "combined_demand_loss_investigation" if combined else "investigate_suspected_loss",
                (60 + 0.40 * strength) if combined else (55 + 0.35 * strength),
                {"current_temporal_score": temporal, "current_physical_loss_score": physical, "used_strength": strength},
            )
    if "report_driven_service_concern" in codes and service is not None and service > 0:
        add("verify_reported_service", 30 + 0.65 * service, {"current_service_concern_score": service})
    if "hydraulic_concern" in codes and hydraulic is not None:
        add("obtain_fresh_pressure", 35 + 0.50 * hydraulic, {"current_hydraulic_score": hydraulic})
    if "billing_artifact" in codes:
        add("meter_billing_review", 45, {"billing_artifact": True})
    if "demand_like_increase" in codes and "combined_stress" not in codes:
        add("check_demand_context", 35, {"demand_like_increase": True})
    if "unresolved_historical_concern" in codes:
        historical = _historical_concern(fusion, now, config)
        if historical is not None:
            add("degraded_data_verification", 45 + 0.40 * historical["score"], {"historical_only": historical})
    if options:
        options.sort(key=lambda item: -item["urgency"])
        return options[0]["action"], options[0]["urgency"], options
    if "routine_monitoring" in codes:
        return "routine_monitoring", 0.0, []
    return "manual_assessment", None, []


def _observed_imbalance(fusion: Mapping, failure: str | None) -> dict | None:
    if failure is not None:
        return None
    source = fusion.get("source_assessments", {}).get("temporal", {})
    for reading in source.get("evidence", []):
        if reading["measurement"] == "apparent_loss_kl" and _number(reading.get("value")) is not None:
            return {
                "source_id": reading.get("source_id"), "observed_at": reading.get("observed_at"),
                "signed_value": reading["value"], "unit": reading.get("unit"),
                "evidence_scope": source.get("evidence_scope"),
                "eligible_for_impact": source.get("state") == "usable"
                and source.get("evidence_scope") == "current"
                and "suspected_physical_loss" in source.get("risk_patterns", [])
                and reading["value"] > 0,
            }
    return None


def _potential_impact(
    dma: DmaRecord, sites: list[CriticalSite] | None, balance: dict | None, config: RankingConfig
) -> tuple[dict, float | None]:
    types = {
        "hospital": config.hospital_score, "clinic": config.clinic_score,
        "school": config.school_score, "other": config.other_site_score,
    }
    site_score = None if sites is None else max((types[site.site_type] for site in sites), default=0.0)
    population = None if dma.population_est is None else _bounded(100 * dma.population_est / config.population_cap)
    imbalance = None
    if balance is not None and balance["eligible_for_impact"]:
        imbalance = _bounded(100 * balance["signed_value"] / config.imbalance_cap_kl_per_day)
    factors = {
        "critical_site_exposure": _factor(site_score, config.critical_site_weight),
        "dma_population_context": _factor(population, config.population_weight),
        "current_positive_imbalance": _factor(imbalance, config.imbalance_weight),
    }
    impact = {
        "basis": "Potential DMA exposure. Actual affected population, site interruptions and leak volume are unverified.",
        "critical_site_data_available": sites is not None, "dma_population_estimate": dma.population_est,
        "observed_apparent_imbalance": balance, "components": factors,
    }
    return impact, _total(factors) if any(component["score"] is not None for component in factors.values()) else None


def _evidence(fusion: Mapping) -> list[dict]:
    current = []
    for role, source in sorted(fusion.get("source_assessments", {}).items()):
        scope = source.get("evidence_scope")
        if scope == "historical":
            continue
        current.extend({"source": role, "evidence_scope": scope, **item} for item in source.get("evidence", []))
    return current


def _priority_level(score: float, config: RankingConfig) -> str:
    if score >= config.critical_threshold:
        return "critical"
    if score >= config.high_threshold:
        return "high"
    if score >= config.medium_threshold:
        return "medium"
    return "low"


def _rank_dma(
    dma: DmaRecord, assessment: Mapping | None, sites: list[CriticalSite] | None, orders: list[dict] | None,
    order_feed_available: bool, now: datetime, config: RankingConfig,
) -> dict:
    fusion, failure = _as_of_fusion(dma.dma_id, assessment, now)
    if not order_feed_available:
        orders = fusion.get("operational_context", {}).get("active_work_orders") or None
    context, order_score, owner = _order_context(orders, now, config)
    action, urgency, alternatives = _action(fusion, failure, now, config)
    impact, impact_score = _potential_impact(dma, sites, _observed_imbalance(fusion, failure), config)
    components = {
        "intelligence_urgency": _factor(urgency, config.intelligence_weight),
        "work_order_urgency": _factor(order_score, config.work_order_weight),
        "potential_impact": _factor(impact_score, config.impact_weight),
    }
    score = _total(components)
    level = _priority_level(score, config)
    confidence = fusion.get("confidence", {"physical_loss": "unavailable", "service_concern": "unavailable"})
    coverage = fusion.get("evidence_coverage", {})
    data_status = "degraded" if failure else fusion.get("data_status", "unavailable")
    confidence_lane = "service_concern" if action == "verify_reported_service" else "physical_loss"
    verification_first = action != "routine_monitoring" and (
        confidence.get(confidence_lane) in {"low", "unavailable", None} or data_status == "degraded"
        or (_number(coverage.get("usable_weight")) or 0) < 0.5
    )
    review = (
        failure is not None or fusion.get("review_required", False)
        or (action != "routine_monitoring" and level in {"high", "critical"})
        or sites is None or orders is None or verification_first
    )
    limitations = [
        "Priority measures investigation urgency. Recommendations require human review and do not change case ownership.",
        "SLA values are supplied snapshots. Exposure relies on area-level context.",
    ]
    if failure:
        limitations.append(failure)
    if sites is None:
        limitations.append("Critical-site coverage was not supplied.")
    if orders is None:
        limitations.append("No authoritative work-order list or active fusion context was supplied.")
    return {
        "dma_id": dma.dma_id, "dma_name": dma.name, "zone_code": dma.zone_code, "replay_at": _stamp(now),
        "priority_score": score, "priority_level": level, "priority_components": components,
        "physical_loss_score": None if failure else fusion.get("physical_loss_score"),
        "service_concern_score": None if failure else fusion.get("service_concern_score"),
        "confidence": confidence, "confidence_reasons": fusion.get("confidence_reasons", {}),
        "risk_patterns": fusion.get("risk_patterns", []), "evidence": _evidence(fusion),
        "evidence_coverage": coverage,
        "historical_evidence": fusion.get("historical_evidence", []),
        "critical_sites": [{"site_id": site.site_id, "name": site.name, "site_type": site.site_type} for site in sites or ()],
        "potential_impact": impact, "work_order_context": context,
        "existing_owner": owner["assignee_role"] if owner else None,
        "recommended_action": {
            "code": action, "description": ACTION_LABELS[action], "urgency_candidates": alternatives,
            "verification_first": verification_first,
        },
        "review_required": review, "data_status": data_status, "ranking_mode": "operational_fallback" if failure else "mcda",
        "unavailable_roles": fusion.get("unavailable_roles", []), "fusion_errors": fusion.get("fusion_errors", []),
        "limitations": limitations, "policy_version": POLICY_VERSION,
    }


def rank_investigations(
    dma_master: Iterable[DmaRecord],
    *,
    replay_at: datetime,
    fused_assessments: Mapping[str, Mapping | None],
    critical_sites: Iterable[CriticalSite] | None = None,
    work_orders: Iterable[WorkOrder] | None = None,
    crews: Iterable[Crew] | None = None,
    commitments: Iterable[CrewCommitment] = (),
    config: RankingConfig = RankingConfig(),
    include_crew_recommendations: bool = True,
) -> list[dict]:
    """Return one deterministic operational queue for the supplied DMA master."""
    now = _utc(replay_at)
    master = {}
    for dma in dma_master:
        if dma.dma_id in master and master[dma.dma_id] != dma:
            raise ValueError(f"Conflicting DMA master rows for {dma.dma_id}.")
        master[dma.dma_id] = dma
    site_map: dict[str, list[CriticalSite]] = defaultdict(list)
    unique_sites = {}
    for site in critical_sites if critical_sites is not None else ():
        if site.site_id in unique_sites and unique_sites[site.site_id] != site:
            raise ValueError(f"Conflicting critical-site rows for {site.site_id}.")
        unique_sites[site.site_id] = site
    for site in sorted(unique_sites.values(), key=lambda row: row.site_id):
        site_map[site.dma_id].append(site)
    orders = _visible_orders(work_orders, now) if work_orders is not None else {}
    queue = [
        _rank_dma(
            dma, fused_assessments.get(dma.dma_id), site_map[dma.dma_id] if critical_sites is not None else None,
            orders.get(dma.dma_id, []) if work_orders is not None else None,
            work_orders is not None, now, config,
        )
        for dma in master.values()
    ]

    def key(item: dict) -> tuple:
        urgency = item["priority_components"]["intelligence_urgency"]["score"]
        workload = item["priority_components"]["work_order_urgency"]["score"]
        return (-item["priority_score"], -(urgency if urgency is not None else -1),
                -(workload if workload is not None else -1), item["dma_id"])

    queue.sort(key=key)
    for rank, item in enumerate(queue, 1):
        item["rank"] = rank
    if not include_crew_recommendations:
        return queue
    return attach_crew_recommendations(queue, replay_at=now, crews=crews, commitments=commitments)


def attach_crew_recommendations(
    queue: Iterable[dict], *, replay_at: datetime, crews: Iterable[Crew] | None = None,
    commitments: Iterable[CrewCommitment] = (),
) -> list[dict]:
    """Apply the existing crew policy to an already-ranked queue."""
    now = _utc(replay_at)
    queue = [dict(item) for item in queue]
    requests = [
        CrewRequest(
            item["dma_id"], item["zone_code"], item["recommended_action"]["code"],
            item["existing_owner"] if item["work_order_context"]["lead_active_wo_id"] is not None else None,
        ) for item in queue
    ]
    try:
        recommendations = recommend_crews(requests, replay_at=now, crews=crews, commitments=commitments)
    except ValueError as error:
        recommendations = recommend_crews(requests, replay_at=now)
        for recommendation in recommendations.values():
            if recommendation["assignment_status"] == "not_required":
                continue
            recommendation["assignment_status"] = "roster_invalid"
            recommendation["crew_recommendation_reason"] = (
                "Resolve conflicting roster or commitment data with the control room before suggesting a crew."
            )
            recommendation["crew_recommendation_error"] = {"code": "invalid_crew_context", "error_type": type(error).__name__}
    for item in queue:
        item.update(recommendations[item["dma_id"]])
        if item["assignment_status"] != "not_required":
            item["review_required"] = True
    return queue
