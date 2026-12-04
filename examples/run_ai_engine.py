"""Offline Data Pack adapter and runnable engine demo. Run from the workspace root."""

import argparse
import csv
import json
import math
import os
import platform
from dataclasses import replace
from datetime import datetime, timedelta
from pathlib import Path
from statistics import median

from ai.crew_assignment import Crew
from ai.engine import GeneratedHistory, IntelligenceSnapshot, MetricQualityUpdate, run_intelligence
from ai.features import MetricObservation
from ai.generate_history import DEFAULT_OUTPUT, PACK_DIR
from ai.models.complaints import CitizenReport, DmaBoundary, Landmark
from ai.models.hydraulic import PressureEvent, SensorFeedState
from ai.ranking import CriticalSite, DmaRecord, WorkOrderSnapshot

BASE_REPLAY = datetime.fromisoformat("2025-12-01T18:00:00Z")
DEFAULT_TIMES = {
    "A": datetime.fromisoformat("2025-12-02T00:00:00Z"),
    "B": BASE_REPLAY, "C": BASE_REPLAY,
    "D": datetime.fromisoformat("2025-12-03T00:00:00Z"),
    "E": datetime.fromisoformat("2025-12-02T00:00:00Z"),
}
SCENARIO_FOLDERS = {
    "A": "scenario_a_billing_spike", "B": "scenario_b_report_flood",
    "C": "scenario_c_stale_pressure", "D": "scenario_d_combined_stress",
    "E": "scenario_e_case_closure",
}


def _csv(path: Path) -> list[dict]:
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def _json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def _number(value: str) -> float | None:
    return float(value) if value else None


def _time(value: str) -> datetime | None:
    return datetime.fromisoformat(value) if value else None


def _metric(row: dict, source: str) -> MetricObservation:
    # Only operational measurement fields cross the normalized interface.
    return MetricObservation(
        row["dma_id"], datetime.fromisoformat(row["ts"]), float(row["metered_consumption_kl"]),
        float(row["night_flow_kl_h"]), tuple(row["data_quality_flags"].split("|")),
        inflow_kl=_number(row["inflow_kl"]), source=source,
    )


def _report(row: dict) -> CitizenReport:
    return CitizenReport(
        row["report_id"], datetime.fromisoformat(row["ts"]), row["channel"], row["text"], row["language"],
        row["landmark"] or None, row["dma_id_hint"] or None, _number(row["lat"]), _number(row["lon"]),
        row["duplicate_of"] or None,
    )


def _work_order(row: dict) -> WorkOrderSnapshot:
    return WorkOrderSnapshot(
        row["wo_id"], row["dma_id"], datetime.fromisoformat(row["opened_at"]), row["type"], row["status"],
        sla_hours_remaining=_number(row["sla_hours_remaining"]),
        assignee_role=None if row["assignee_role"] in ("null", "") else row["assignee_role"],
    )


def load_demo_snapshot(
    scenarios: tuple[str, ...] = (), *, replay_at: datetime = BASE_REPLAY,
    timeline_id: str = "data-pack-demo", pack_dir: Path = PACK_DIR, generated_path: Path = DEFAULT_OUTPUT,
) -> IntelligenceSnapshot:
    """Read the synthetic files into memory and apply replay deltas without persisting them."""
    samples = pack_dir / "samples"
    metrics = [_metric(row, "starter") for row in _csv(samples / "dma_metrics.csv")]
    reports = [_report(row) for row in _csv(samples / "citizen_reports.csv")]
    orders = {order.wo_id: order for order in map(_work_order, _csv(samples / "work_orders.csv"))}
    pressure_status = "ok"
    sensor_updates = []
    quality_updates = []
    for name in scenarios:
        if name not in SCENARIO_FOLDERS:
            raise ValueError("Expected a replay ID from A to E.")
        folder = pack_dir / "scenarios" / SCENARIO_FOLDERS[name]
        if name in {"A", "B", "D"}:
            metrics.extend(_metric(row, "scenario") for row in _csv(folder / "dma_metrics_overlay.csv"))
        if name == "B":
            reports.extend(_report(row) for row in _csv(folder / "citizen_reports_burst.csv"))
        if name == "C":
            feed = _json(folder / "pressure_feed_status.json")
            effective_by_dma = {row["dma_id"]: datetime.fromisoformat(row["ts"]) for row in feed["dma_metric_overlay"]}
            batch_time = max(effective_by_dma.values())
            if batch_time <= replay_at:
                pressure_status = feed["global_ingest_status"]
            quality_updates.extend(
                MetricQualityUpdate(row["dma_id"], effective_by_dma[row["dma_id"]], tuple(row["data_quality_flags"]))
                for row in feed["dma_metric_overlay"]
            )
            sensor_updates.extend(
                SensorFeedState(
                    row["dma_id"], row["sensor_id"], row["feed_status"],
                    effective_by_dma.get(row["dma_id"], batch_time), datetime.fromisoformat(row["last_live_at"]),
                )
                for row in feed["sensors"]
            )
        if name == "E":
            metrics.extend(_metric(row, "scenario") for row in _csv(folder / "dma_metrics_normalize.csv"))
            patch = _json(folder / "work_order_update.json")
            closed_at = datetime.fromisoformat(patch["closed_at"])
            if closed_at <= replay_at:
                original = orders[patch["wo_id"]]
                orders[original.wo_id] = replace(
                    original, status=patch["status"], closed_at=closed_at, available_at=closed_at,
                    resolution_code=patch["resolution_code"], notes=patch["notes"],
                )

    geometry = _json(samples / "dma_boundaries.geojson")
    return IntelligenceSnapshot(
        timeline_id=timeline_id,
        dma_master=tuple(
            DmaRecord(row["dma_id"], row["name"], row["zone_code"], int(row["population_est"]) if row["population_est"] else None)
            for row in _csv(samples / "dma_master.csv")
        ),
        metrics=tuple(metrics),
        generated_history=GeneratedHistory.from_bundle(_json(generated_path)),
        metric_quality_updates=tuple(quality_updates),
        pressure_events=tuple(PressureEvent(
            event_id=row["event_id"], dma_id=row["dma_id"], ts_start=datetime.fromisoformat(row["ts_start"]),
            severity=row["severity"], pressure_kpa=float(row["pressure_kpa"]), ts_end=_time(row["ts_end"]),
            sensor_id=row["sensor_id"] or None, feed_status=row["feed_status"] or "unknown",
        ) for row in _csv(samples / "pressure_events.csv")),
        sensor_updates=tuple(sensor_updates),
        pressure_ingest_status=pressure_status,
        citizen_reports=tuple(reports),
        landmarks=tuple(Landmark(row["landmark_id"], row["landmark"], row["aliases"], row["dma_id"])
                        for row in _csv(samples / "landmark_gazetteer.csv")),
        boundaries=tuple(DmaBoundary(
            feature["properties"]["dma_id"],
            tuple(tuple(tuple(point) for point in ring) for ring in feature["geometry"]["coordinates"]),
        ) for feature in geometry["features"]),
        work_orders=tuple(orders.values()),
        critical_sites=tuple(CriticalSite(row["site_id"], row["dma_id"], row["name"], row["site_type"])
                             for row in _csv(samples / "critical_sites.csv")),
        crews=tuple(Crew(
            row["crew_id"], row["crew_name"], row["crew_type"], row["shift"],
            datetime.fromisoformat(row["shift_start"]), datetime.fromisoformat(row["shift_end"]),
            row["status"], row["assignee_role"] or None, row["base_zone_code"] or None,
            int(row["max_jobs_per_shift"]) if row["max_jobs_per_shift"] else None,
        ) for row in _csv(samples / "crews.csv")),
    )


def prepare_demo(scenarios: tuple[str, ...], replay_at: datetime, timeline_id: str) -> tuple[IntelligenceSnapshot, dict | None]:
    state = None
    checkpoints = []
    if "C" in scenarios:
        feed = _json(PACK_DIR / "scenarios" / SCENARIO_FOLDERS["C"] / "pressure_feed_status.json")
        applied = min(datetime.fromisoformat(row["ts"]) for row in feed["dma_metric_overlay"])
        if applied <= replay_at:
            checkpoints.append(applied - timedelta(seconds=1))
    if "E" in scenarios:
        patch = _json(PACK_DIR / "scenarios" / SCENARIO_FOLDERS["E"] / "work_order_update.json")
        closed_at = datetime.fromisoformat(patch["closed_at"])
        if closed_at < replay_at:
            checkpoints.append(closed_at)
    for instant in sorted(set(checkpoints)):
        checkpoint = load_demo_snapshot(scenarios, replay_at=instant, timeline_id=timeline_id)
        state = run_intelligence(checkpoint, instant, state)["next_assessments"]
    return load_demo_snapshot(scenarios, replay_at=replay_at, timeline_id=timeline_id), state


def summarize(result: dict) -> dict:
    return {
        "replay_at": result["replay_at"], "engine_status": result["engine_status"],
        "processing_time_ms": result["processing_time_ms"], "failed_roles": result["failed_roles"],
        "ranked_queue": [
            {**{key: row[key] for key in (
                "rank", "dma_id", "priority_score", "physical_loss_score", "service_concern_score",
                "assignment_status", "suggested_crew_id", "review_required",
            )}, "action": row["recommended_action"]["code"]}
            for row in result["ranked_queue"]
        ],
    }


def benchmark(snapshot: IntelligenceSnapshot, replay_at: datetime, previous: dict | None, count: int) -> dict:
    times = []
    errors = 0
    results_with_failures = 0
    first = run_intelligence(snapshot, replay_at, previous)
    for _ in range(count):
        try:
            result = run_intelligence(snapshot, replay_at, previous)
        except Exception:
            errors += 1
        else:
            times.append(result["processing_time_ms"])
            results_with_failures += bool(result["failed_roles"])
    ordered = sorted(times)
    return {
        "kind": "warmed_sequential_cpu_engine_benchmark",
        "python": platform.python_version(),
        "os": platform.platform(),
        "architecture": platform.machine(),
        "cpu": os.environ.get("PROCESSOR_IDENTIFIER") or platform.processor(),
        "logical_cpu_count": os.cpu_count(),
        "first_in_process_ms": first["processing_time_ms"],
        "executions": count, "completed": len(times), "exceptions": errors,
        "results_with_stage_failures": results_with_failures,
        "median_ms": median(times) if times else None,
        "p95_ms": ordered[math.ceil(0.95 * len(ordered)) - 1] if ordered else None,
        "maximum_ms": max(times) if times else None,
        "dataset_counts": first["dataset_counts"],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scenario", action="append", choices=tuple(SCENARIO_FOLDERS))
    parser.add_argument("--replay-at", help="Timezone-aware ISO 8601 replay time.")
    parser.add_argument("--input", type=Path, help="Optional JSON scenario request with scenarios, replay_at and timeline_id.")
    parser.add_argument("--summary", action="store_true", help="Display a compact projection instead of the full JSON.")
    parser.add_argument("--benchmark", type=int, metavar="N", help="Measure N sequential runs after the first in-process run.")
    args = parser.parse_args()
    if args.benchmark is not None and args.benchmark < 1:
        parser.error("Use a positive benchmark execution count.")
    request = _json(args.input) if args.input else {}
    scenarios = tuple(args.scenario if args.scenario is not None else request.get("scenarios", ()))
    if any(name not in DEFAULT_TIMES for name in scenarios):
        parser.error("Use replay IDs A through E.")
    time_text = args.replay_at or request.get("replay_at")
    replay_at = datetime.fromisoformat(time_text) if time_text else max(
        (DEFAULT_TIMES[name] for name in scenarios), default=BASE_REPLAY,
    )
    if replay_at.utcoffset() is None:
        parser.error("Use a timezone-aware --replay-at.")
    snapshot, previous = prepare_demo(scenarios, replay_at, request.get("timeline_id", "data-pack-demo"))
    if args.benchmark:
        result = benchmark(snapshot, replay_at, previous, args.benchmark)
    else:
        result = run_intelligence(snapshot, replay_at, previous)
        if args.summary:
            result = summarize(result)
    print(json.dumps(result, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
