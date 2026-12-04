"""Point-in-time metric features for normalized observations."""

from dataclasses import dataclass
from datetime import datetime, time, timedelta, timezone
from statistics import median
from typing import Iterable, Literal

Source = Literal["starter", "generated", "scenario"]
DAY = timedelta(days=1)


def _utc(value: datetime) -> datetime:
    if value.utcoffset() is None:
        raise ValueError("An explicit timezone is required.")
    return value.astimezone(timezone.utc)


@dataclass(frozen=True)
class MetricObservation:
    dma_id: str
    ts: datetime
    metered_consumption_kl: float
    night_flow_kl_h: float
    data_quality_flags: tuple[str, ...]
    inflow_kl: float | None = None
    source: Source = "starter"
    anchor_cutoff_at: datetime | None = None
    available_at: datetime | None = None

    def __post_init__(self) -> None:
        object.__setattr__(self, "ts", _utc(self.ts))
        if self.available_at is not None:
            object.__setattr__(self, "available_at", _utc(self.available_at))
            if self.available_at < self.ts:
                raise ValueError("available_at cannot precede the observation.")
        if self.source == "generated" and self.anchor_cutoff_at is None:
            raise ValueError("Generated observations require anchor_cutoff_at.")
        if self.anchor_cutoff_at is not None:
            object.__setattr__(self, "anchor_cutoff_at", _utc(self.anchor_cutoff_at))


@dataclass(frozen=True)
class FeatureConfig:
    window_days: int = 28
    min_history: int = 7
    night_flow_scale_floor: float = 0.25
    apparent_loss_scale_floor: float = 2.0
    elevated_robust_z: float = 3.0
    demand_increase_fraction: float = 0.05
    demand_loss_tolerance_kl: float = 5.0
    demand_loss_tolerance_fraction: float = 0.10
    demand_night_flow_tolerance_kl_h: float = 0.5

    def __post_init__(self) -> None:
        if not 1 <= self.min_history <= self.window_days:
            raise ValueError("Minimum history must be within the window.")
        if min(self.night_flow_scale_floor, self.apparent_loss_scale_floor) <= 0:
            raise ValueError("Robust-scale floors must be positive.")


@dataclass(frozen=True)
class BaselineStats:
    count: int
    generated_count: int
    median: float | None
    mad: float | None
    robust_scale: float | None


@dataclass(frozen=True)
class MetricFeatures:
    dma_id: str
    observed_at: datetime
    replay_at: datetime
    observation_age_seconds: float
    source: Source
    data_quality_flags: tuple[str, ...]
    is_daily: bool
    inflow_kl: float | None
    metered_consumption_kl: float
    night_flow_kl_h: float
    apparent_loss_kl: float | None
    apparent_loss_pct: float | None
    night_flow_baseline: BaselineStats
    apparent_loss_baseline: BaselineStats
    night_flow_vs_median_pct: float | None
    night_flow_day_over_day_pct: float | None
    night_flow_robust_z: float | None
    apparent_loss_robust_z: float | None
    consecutive_rising_night_flow_steps: int | None
    consecutive_elevated_night_flow_days: int | None
    billing_artifact: bool
    demand_like_increase: bool | None


def apparent_loss_kl(row: MetricObservation) -> float | None:
    if row.inflow_kl is None:
        return None
    return row.inflow_kl - row.metered_consumption_kl


def _percent(value: float | None, denominator: float | None) -> float | None:
    if value is None or denominator is None or denominator == 0:
        return None
    return 100 * value / denominator


def _day_start(ts: datetime) -> datetime:
    return datetime.combine(ts.date(), time.min, timezone.utc)


def _available_by(row: MetricObservation, cutoff: datetime) -> bool:
    return (row.available_at or row.ts) <= cutoff


def _usable_observed(row: MetricObservation) -> bool:
    return row.source != "generated" and set(row.data_quality_flags) == {"ok"}


def _baseline_rows(
    daily: dict[datetime, MetricObservation], cutoff: datetime, window_days: int
) -> list[MetricObservation]:
    eligible = []
    for offset in range(1, window_days + 1):
        row = daily.get(cutoff - offset * DAY)
        if row is None or not _available_by(row, cutoff):
            continue
        if row.source == "starter" and _usable_observed(row):
            eligible.append(row)
        elif (
            row.source == "generated"
            and set(row.data_quality_flags) == {"estimated"}
            and row.anchor_cutoff_at is not None
            and row.anchor_cutoff_at < cutoff
        ):
            eligible.append(row)
    return eligible


def _stats(samples: list[tuple[float, Source]], minimum: int, floor: float) -> BaselineStats:
    generated_count = sum(source == "generated" for _, source in samples)
    if len(samples) < minimum:
        return BaselineStats(len(samples), generated_count, None, None, None)
    values = [value for value, _ in samples]
    center = median(values)
    mad = median(abs(value - center) for value in values)
    return BaselineStats(len(samples), generated_count, center, mad, max(1.4826 * mad, floor))


def _night_stats(rows: list[MetricObservation], config: FeatureConfig) -> BaselineStats:
    return _stats(
        [(row.night_flow_kl_h, row.source) for row in rows],
        config.min_history,
        config.night_flow_scale_floor,
    )


def _robust_z(value: float | None, stats: BaselineStats) -> float | None:
    if value is None or stats.median is None or stats.robust_scale is None:
        return None
    return (value - stats.median) / stats.robust_scale


def _previous_day(
    row: MetricObservation, daily: dict[datetime, MetricObservation]
) -> MetricObservation | None:
    previous = daily.get(row.ts - DAY)
    return previous if previous is not None and _usable_observed(previous) else None


def _rising_steps(
    current: MetricObservation, previous: MetricObservation | None, daily: dict[datetime, MetricObservation]
) -> int | None:
    if previous is None:
        return None
    steps = 0
    while previous is not None and current.night_flow_kl_h > previous.night_flow_kl_h:
        steps += 1
        current = previous
        previous = _previous_day(current, daily)
    return steps


def _elevated_days(
    current: MetricObservation,
    current_z: float | None,
    daily: dict[datetime, MetricObservation],
    config: FeatureConfig,
) -> int | None:
    if current_z is None:
        return None
    days = 0
    z = current_z
    while z is not None and z >= config.elevated_robust_z:
        days += 1
        previous = _previous_day(current, daily)
        if previous is None:
            break
        current = previous
        samples = _baseline_rows(daily, current.ts, config.window_days)
        z = _robust_z(current.night_flow_kl_h, _night_stats(samples, config))
    return days


def _demand_like(
    current: MetricObservation, previous: MetricObservation | None, config: FeatureConfig
) -> bool | None:
    if previous is None or previous.inflow_kl is None or current.inflow_kl is None:
        return None
    if previous.inflow_kl == 0 or previous.metered_consumption_kl == 0:
        return None
    if current.inflow_kl < current.metered_consumption_kl or previous.inflow_kl < previous.metered_consumption_kl:
        return None
    inflow_change = current.inflow_kl - previous.inflow_kl
    metered_change = current.metered_consumption_kl - previous.metered_consumption_kl
    allowed_balance_change = max(
        config.demand_loss_tolerance_kl,
        config.demand_loss_tolerance_fraction * max(inflow_change, metered_change),
    )
    return (
        inflow_change / previous.inflow_kl >= config.demand_increase_fraction
        and metered_change / previous.metered_consumption_kl >= config.demand_increase_fraction
        and abs(inflow_change - metered_change) <= allowed_balance_change
        and abs(current.night_flow_kl_h - previous.night_flow_kl_h) <= config.demand_night_flow_tolerance_kl_h
    )


def calculate_features(
    current: MetricObservation,
    history: Iterable[MetricObservation],
    *,
    replay_at: datetime,
    config: FeatureConfig = FeatureConfig(),
) -> MetricFeatures | None:
    """Evaluate one observed row and exclude future, same-day and replay rows from calibration."""
    replay_at = _utc(replay_at)
    if current.source == "generated" or not _available_by(current, replay_at):
        return None

    cutoff = _day_start(current.ts)
    daily: dict[datetime, MetricObservation] = {}
    for row in history:
        if (
            row.dma_id != current.dma_id
            or row.ts >= cutoff
            or row.ts != _day_start(row.ts)
            or not _available_by(row, replay_at)
        ):
            continue
        if row.ts in daily and row != daily[row.ts]:
            raise ValueError(f"Conflicting daily observations: {row.dma_id} at {row.ts.isoformat()}")
        daily[row.ts] = row

    samples = _baseline_rows(daily, cutoff, config.window_days)
    night_stats = _night_stats(samples, config)
    loss_stats = _stats(
        [
            (loss, row.source)
            for row in samples
            if (loss := apparent_loss_kl(row)) is not None and loss >= 0
        ],
        config.min_history,
        config.apparent_loss_scale_floor,
    )
    loss = apparent_loss_kl(current)
    is_daily = current.ts == cutoff
    usable = _usable_observed(current)
    night_z = _robust_z(current.night_flow_kl_h, night_stats) if usable else None
    loss_z = _robust_z(loss, loss_stats) if usable else None
    previous = _previous_day(current, daily) if is_daily and usable else None

    return MetricFeatures(
        dma_id=current.dma_id,
        observed_at=current.ts,
        replay_at=replay_at,
        observation_age_seconds=(replay_at - current.ts).total_seconds(),
        source=current.source,
        data_quality_flags=current.data_quality_flags,
        is_daily=is_daily,
        inflow_kl=current.inflow_kl,
        metered_consumption_kl=current.metered_consumption_kl,
        night_flow_kl_h=current.night_flow_kl_h,
        apparent_loss_kl=loss,
        apparent_loss_pct=_percent(loss, current.inflow_kl),
        night_flow_baseline=night_stats,
        apparent_loss_baseline=loss_stats,
        night_flow_vs_median_pct=(
            _percent(current.night_flow_kl_h - night_stats.median, night_stats.median)
            if usable and night_stats.median is not None
            else None
        ),
        night_flow_day_over_day_pct=(
            _percent(current.night_flow_kl_h - previous.night_flow_kl_h, previous.night_flow_kl_h)
            if previous is not None
            else None
        ),
        night_flow_robust_z=night_z,
        apparent_loss_robust_z=loss_z,
        consecutive_rising_night_flow_steps=_rising_steps(current, previous, daily),
        consecutive_elevated_night_flow_days=_elevated_days(current, night_z, daily, config) if is_daily else None,
        billing_artifact="billing_batch" in current.data_quality_flags,
        demand_like_increase=_demand_like(current, previous, config),
    )
