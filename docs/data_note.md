# Historical data and feature methodology

## Generated dataset

The [generated history bundle](../ai/history/generated_history.json) contains **224 daily observations**, with 28 for each of the eight DMAs. Its `observations` array uses the [supplied metric schema](../Data_Pack/schemas/dma_metrics.schema.json) for each entry. Its separate `provenance` object records method version, source type, fixed seed **2026**, input file hashes, per-DMA UTC date range, anchor timestamps and count, and baseline centers. All generated observation rows use the schema’s `estimated` flag. The original 17 readings remain in the source CSV. Together the original and generated rows have 241 distinct DMA/timestamp keys.

| DMAs | Generated UTC range, inclusive | Starter anchors and rationale |
| --- | --- | --- |
| DMA-GUL-014 | Oct 31–Nov 27, 2025 | Nov 28. Later starter readings show a sustained rise in night flow and apparent balance. The earliest row is a provisional reference. |
| DMA-MDP-007 | Oct 31–Nov 27, 2025 | Nov 28. Nov 29 has joint inflow/consumption growth. Nov 30 and Dec 1 have much higher night flow and wider balance. |
| DMA-DHN-003 | Oct 31–Nov 27, 2025 | Nov 28 and 29. These give two low-variation pre-artifact readings. Nov 30 is flagged `billing_batch`, and Dec 1 is later than the pre-artifact anchors. |
| DMA-BRD-005, DMA-JTR-002, DMA-MDP-019, DMA-MOT-012, DMA-UTT-011 | Nov 3–30, 2025 | Dec 1 is each DMA’s only starter reading and supplies a provisional center. |

Anchor selection is a small documented allowlist for the multi-day DMAs. It uses readings and quality flags. Only `samples/dma_master.csv` and `samples/dma_metrics.csv` are read by the generator. The offline tag values have no role in the selection or the generated measurements.

### How values were generated

1. For each DMA, take the median anchor consumption, night flow, and signed balance (inflow minus consumption). Reviewed anchor rows must have `ok` quality and plausible physical values.
2. For each earlier day, perturb consumption by up to ±3% and the anchor balance by up to ±10%, with reproducible uniform draws. Calculate inflow as generated consumption plus generated balance. This keeps the two daily volumes related.
3. Multiply night flow by one plus 20% of that day’s relative balance perturbation and a separate ±2% draw. Cap the result at 95% of average hourly inflow and round all measurements to two decimal places. The generator checks that rounded night flow stays strictly below inflow divided by 24.
4. Visit DMAs in sorted ID order and dates from oldest to newest so a fixed seed reproduces the same sequence. The generator publishes observation rows and provenance together as one JSON file.

### What the history can support

The modelled spread is an engineering assumption. A single reading supplies no observed daily variation, weekly seasonality, weather response, or proof of normal conditions. Even the other DMA histories are too sparse to infer those properties. The generator creates plausible demonstrations for the supplied pack and does not simulate real hydraulics, onset events, sensors, or real-world leak rates. Large standardized deviations can reflect the deliberately narrow synthetic spread. Treat them as descriptive features, with sample counts and provenance attached.

The generated dates precede the starter dates, but the values were derived from later anchors. The feature engine therefore uses generated rows only when **every anchor is earlier than the UTC day of the observation being evaluated**. This also stops an observation from acting as its own baseline. For the five one-day DMAs, baseline statistics are unavailable on Dec 1. The raw readings and balance remain available. If a later observed day is evaluated and the sliding window still includes the generated records, the synthetic history can contribute with provenance and counts visible.

## Feature choices

- **Apparent loss** is inflow minus metered consumption. Percentage divides that difference by inflow. A reading of zero inflow can still produce a signed difference; the percentage is unavailable. Missing inflow makes both unavailable. A flagged billing batch keeps its observed negative balance.
- **Historical level and spread** use the preceding 28 UTC calendar days and at least seven qualifying samples per measure. MAD is the median of the absolute distances from the median. Robust deviation is the current value minus the median, divided by the larger of `1.4826 × MAD` and a floor. Floors of 0.25 kL/h for night flow and 2.0 kL/day for apparent loss produce finite deviations when MAD is zero. Exclude known bad quality, scenario and holdout data from calibration, and exclude negative balances from the apparent-loss calibration sample. Intraday rows never enter the daily history.
- **Daily trend** counts adjacent increases in the actual observed series. Persistence counts adjacent elevated observed days, using an engineering cutoff of three robust units and each day's own eligible history. Billing or stale rows and gaps break continuity. Generated values are never counted as days in a rising or elevated observed streak.
- **Demand-like increase** requires both inflow and consumption to rise at least 5% from the previous clean observed day, a change in balance within the larger of 5 kL/day and 10% of the larger volume increase, and a night-flow change within 0.5 kL/h. This describes near-parallel growth and supplies no evidence about weather causes. These thresholds and the robust floors are configurable demonstration defaults. They were not fitted or selected by searching scenario or holdout outcomes.

## Responsible use

Treat suspected loss and service concern as investigation hypotheses. A billing batch can mimic a loss anomaly, a demand surge can elevate flow, and duplicated complaints can inflate apparent severity. Check the evidence, separate the observation time from the replay clock, and obtain a new reading when the feed is stale or offline. The operator retains responsibility for assignment and case closure. A crew suggestion is conditional on the reported roster and known work, and requires a human confirmation. The application uses synthetic data for the demo and does not issue punitive, billing or physical-control decisions.

## Reproducing and checking

Run from the repository root with Python 3.11 or newer.

```text
python -B -m ai.generate_history
python -B -m unittest discover -s ai/tests -v
```

The generator defaults to the bundle path above and accepts `--output` for a separate JSON destination. Schema checks use the supplied metric schema’s required fields, properties, types, format, bounds and allowed quality flags. The tests also check shape, coverage, reproducibility, source preservation, timestamp leakage including backfill provenance, feature edge cases and offline label independence.

### Example generated rows

These are the first emitted rows for the three requested DMAs. All dates are **Oct 31, 2025 00:00Z** and all flags are `["estimated"]`.

| DMA | Inflow kL/day | Metered kL/day | Night flow kL/h |
| --- | ---: | ---: | ---: |
| DMA-GUL-014 | 735.36 | 700.82 | 18.03 |
| DMA-MDP-007 | 531.93 | 521.08 | 15.50 |
| DMA-DHN-003 | 394.34 | 384.15 | 12.38 |

### Example calculated features

These values come from the **Dec 1, 2025 00:00Z** starter readings, evaluated at **18:00Z**. Each observation is 18 hours old. Values shown are rounded.

| DMA | Apparent loss kL/day | Loss % | Historical loss median kL/day | Historical night median kL/h | Night-flow MAD kL/h | Night flow vs median | Rising steps | Elevated days |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| DMA-GUL-014 | 72.00 | 9.25% | 35.025 | 18.180 | 0.200 | +18.26% | 3 | 3 |
| DMA-MDP-007 | 160.00 | 22.38% | 10.03 | 15.065 | 0.185 | +55.33% | 3 | 2 |
| DMA-DHN-003 | 9.50 | 2.42% | 10.17 | 12.370 | 0.120 | +0.24% | unavailable | 0 |

GUL and MDP each use 25 generated and three starter baseline rows. DHN uses 25 generated and two starter rows. Its Nov 30 row keeps **−129.3 kL/day** and the billing indicator is true. Its affected anomaly deviations are unavailable, and the row also breaks Dec 1’s day-to-day trend. MDP’s Nov 29 starter observation has the demand-like indicator set, with unchanged apparent loss and nearly flat night flow. Scenario B’s evening DHN check retains the same 9.5 kL/day balance and is evaluated without daily trend fields.
