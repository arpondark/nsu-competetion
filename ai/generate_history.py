"""Generate a reproducible, separate history bundle from the supplied starter pack."""

import argparse
import csv
import hashlib
import json
import math
import random
import tempfile
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parents[1]
PACK_DIR = ROOT / "Data_Pack"
DEFAULT_OUTPUT = ROOT / "ai" / "history" / "generated_history.json"
SEED = 2026
DAYS = 28

# Reviewed from the readings and quality flags. Other DMAs have a single starter day.
MULTI_DAY_ANCHORS = {
    "DMA-GUL-014": ("2025-11-28",),
    "DMA-DHN-003": ("2025-11-28", "2025-11-29"),
    "DMA-MDP-007": ("2025-11-28",),
}


def _utc_midnight(day: date) -> str:
    return datetime.combine(day, time.min, timezone.utc).isoformat().replace("+00:00", "Z")


def _centers(rows: list[dict]) -> dict[str, float]:
    balances = []
    consumption = []
    night_flow = []
    for row in rows:
        metered = float(row["metered_consumption_kl"])
        inflow = float(row["inflow_kl"])
        night = float(row["night_flow_kl_h"])
        if (
            row["data_quality_flags"] != "ok"
            or not all(math.isfinite(value) for value in (metered, inflow, night))
            or not 0 <= metered <= inflow
            or not 0 <= night < inflow / 24
        ):
            raise ValueError(f"Unsuitable anchor: {row['dma_id']} at {row['ts']}")
        balances.append(inflow - metered)
        consumption.append(metered)
        night_flow.append(night)
    return {
        "metered_consumption_kl": median(consumption),
        "apparent_loss_kl": median(balances),
        "night_flow_kl_h": median(night_flow),
    }


def _generate_day(dma_id: str, day: date, centers: dict[str, float], rng: random.Random) -> dict:
    demand_change = rng.uniform(-0.03, 0.03)
    loss_change = rng.uniform(-0.10, 0.10)
    independent_night_change = rng.uniform(-0.02, 0.02)
    consumption = round(centers["metered_consumption_kl"] * (1 + demand_change), 2)
    loss = round(centers["apparent_loss_kl"] * (1 + loss_change), 2)
    inflow = round(consumption + loss, 2)
    night = centers["night_flow_kl_h"] * (1 + 0.2 * loss_change + independent_night_change)
    night = round(min(night, 0.95 * inflow / 24), 2)
    if not 0 <= night < inflow / 24:
        raise ValueError(f"Cannot generate physical reading for {dma_id} on {day}")
    return {
        "dma_id": dma_id,
        "ts": _utc_midnight(day),
        "metered_consumption_kl": consumption,
        "night_flow_kl_h": night,
        "inflow_kl": inflow,
        "data_quality_flags": ["estimated"],
    }


def build_history(pack_dir: Path = PACK_DIR) -> dict:
    """Return schema-shaped observation objects and separate generation provenance."""
    samples = pack_dir / "samples"
    sources = [samples / "dma_master.csv", samples / "dma_metrics.csv"]
    with sources[0].open(encoding="utf-8-sig", newline="") as stream:
        dma_ids = sorted(row["dma_id"] for row in csv.DictReader(stream))

    observations: dict[str, dict[str, dict]] = {dma_id: {} for dma_id in dma_ids}
    with sources[1].open(encoding="utf-8-sig", newline="") as stream:
        for row in csv.DictReader(stream):
            timestamp = row["ts"]
            day = date.fromisoformat(timestamp[:10])
            if timestamp != _utc_midnight(day):
                raise ValueError(f"Expected a starter daily observation: {timestamp}")
            dma_rows = observations[row["dma_id"]]
            if timestamp in dma_rows:
                raise ValueError(f"Duplicate starter key: {row['dma_id']} at {timestamp}")
            dma_rows[timestamp] = row

    generated = []
    per_dma = {}
    rng = random.Random(SEED)
    for dma_id, rows in observations.items():
        first_timestamp = min(rows)
        first_day = date.fromisoformat(first_timestamp[:10])
        reviewed = MULTI_DAY_ANCHORS.get(dma_id)
        if reviewed is None and len(rows) != 1:
            raise ValueError(f"Normal anchor review required for {dma_id}")
        anchor_timestamps = [first_timestamp]
        if reviewed:
            anchor_timestamps = [_utc_midnight(date.fromisoformat(day)) for day in reviewed]
        centers = _centers([rows[timestamp] for timestamp in anchor_timestamps])

        for offset in range(DAYS, 0, -1):
            generated.append(_generate_day(dma_id, first_day - timedelta(days=offset), centers, rng))
        per_dma[dma_id] = {
            "first_generated_at": _utc_midnight(first_day - timedelta(days=DAYS)),
            "last_generated_at": _utc_midnight(first_day - timedelta(days=1)),
            "anchor_timestamps": anchor_timestamps,
            "anchor_cutoff_at": max(anchor_timestamps),
            "anchor_count": len(anchor_timestamps),
            "starter_observation_count": len(rows),
            "normal_centers": centers,
        }

    return {
        "provenance": {
            "source": "generated",
            "method_version": "1",
            "seed": SEED,
            "days_per_dma": DAYS,
            "input_sha256": {
                source.relative_to(pack_dir).as_posix(): hashlib.sha256(source.read_bytes()).hexdigest()
                for source in sources
            },
            "per_dma": per_dma,
        },
        "observations": generated,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    output = parser.parse_args().output.resolve()
    if output.suffix != ".json" or output.is_relative_to(PACK_DIR):
        parser.error("Choose a .json output outside the original Data_Pack.")

    bundle = build_history()
    output.parent.mkdir(parents=True, exist_ok=True)
    # Publish a complete bundle in one step so its provenance cannot get out of sync.
    stream = tempfile.NamedTemporaryFile(
        mode="w", encoding="utf-8", newline="\n", dir=output.parent, delete=False
    )
    temporary = Path(stream.name)
    try:
        with stream:
            json.dump(bundle, stream, indent=2, allow_nan=False)
            stream.write("\n")
        temporary.replace(output)
    finally:
        temporary.unlink(missing_ok=True)
    print(f"Wrote {len(bundle['observations'])} generated observations to {output}")


if __name__ == "__main__":
    main()
