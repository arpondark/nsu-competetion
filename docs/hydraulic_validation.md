# Hydraulic and operational stress validation

## What the role does

The scorer turns a pressure event into a screening score using its reported severity, how long the event lasted, and how recently it occurred. It carries the pressure reading and source timestamp as evidence. It uses feed health and observation age to decide whether the event is usable now. It returns active work orders, their ages, supplied SLA hours and assignees in a separate operational section. Opening a work order or shortening an SLA cannot increase hydraulic stress.

The pack contains **three pressure events** and supplies no continuous pressure-demand series, verified reference pressures, or training labels for hydraulic outcomes. These inputs support auditable rules. A pressure-demand regression, supervised classifier, or universal kPa threshold would require information the pack lacks. The 0–100 score represents event-based hydraulic concern. Reliability is a separate evidence label.

## Mathematics and defaults

```text
observation age = replay time − measurement time
recorded duration = end time − start time
open-event elapsed time = replay time − start time
recency = replay time − (end time for an ended event, start time otherwise)

severity score = 25 for low, 60 for medium, 100 for high
duration score = 100 × min(credited duration hours / 8, 1)
recency score = 100 × 2^(−recency hours / 12)
event stress = 0.50 × severity + 0.20 × duration + 0.30 × recency
DMA stress = maximum stress of the usable events, or null if none qualify
```

| Configurable setting | Default | Why it matters |
| --- | ---: | --- |
| Severity, duration, recency weights | 50%, 20%, 30% | Treat the source severity as the strongest input. Duration and recency temper the interpretation. |
| Low, medium and high severity scores | 25, 60, 100 | Convert the source's ordered categories to points. Raw kPa stays visible without imposing a common network threshold. |
| Full duration credit | 8 hours | Stops long events from dominating the other components. |
| Open duration credit cap | 2 hours | With no end time, report elapsed time since start and cap its contribution. A missing closure supplies no proof that the same pressure persisted. |
| Recency half-life | 12 hours | A 12-hour-old recency reference earns 50 points for that component, and a 24-hour-old reference earns 25. The timestamp changes with real event boundaries. An open event's recency decays from its start. |
| Measurement age limit | 48 hours | Older event readings remain historical, even if the sensor reports live. This is a replay-screening window, not a utility sampling SLA. |
| Fresh measurement for moderate reliability | 6 hours | Moderate reliability requires an explicit measurement timestamp, age within six hours, live coverage, and usable evidence. An event-start proxy or older usable reading limits reliability. |
| Review threshold | 40 points | Ongoing events, incomplete sensor coverage, or missing usable evidence also require review regardless of score. |

All values are heuristic defaults. The event score uses unrounded components and is rounded to four decimals. Select the highest usable event across the DMA, with newer observation time and then event ID as tie-breakers. Repeated copies of the same event ID collapse, and distinct overlapping events remain visible without adding together. This makes duplicate, overlapping and multi-sensor inputs conservative. Conflicting versions of one as-of ID need resolution upstream.

## The clocks and evidence states

1. **Measurement time** comes from an explicit source field when available. The supplied events have none, so the role labels their event start as `event_start_proxy`. The sensor's last-live time and the event end never replace this timestamp.
2. **Event start and end** describe the incident. The role withholds future closures in earlier replays. A blank or not-yet-effective end yields `ongoing` and elapsed time, not a measured duration of uninterrupted low pressure.
3. **Feed state and last-live time** describe the sensor. Use the latest effective per-sensor update at replay, or the latest attributed event's reported state when no health update is supplied. Missing sensor ID or missing feed information leaves attribution unknown. Last-live age stays null if the source supplied no last-live time.
4. **Overlay application time** is when a health update takes effect. In C, use Dec 1 18:00 UTC for the batch. That is separate from the time of the pressure event. Keep the global degraded banner outside per-sensor scoring.
5. **Replay time** controls visibility and elapsed-time calculations. Drop future events, future measurements and events whose known arrival is later than replay. As-of versions are supplied by the backend.

A stale feed keeps past readings and severity with `low` reliability, while an offline feed makes current evidence `unavailable`. Both withhold the current score and require review. An old reading from a live sensor becomes historical after the age limit. Missing evidence yields null rather than a normal-pressure inference. If one sensor is healthy and usable while another is stale, offline or unknown, score the usable event and mark coverage `partial`, with `limited` reliability and required review. If available, the backend can supply a prior valid assessment to preserve its historical score and original timestamps. Historical events remain inspectable from the source records even without a prior score.

For cases, work-order age is the replay time minus the original opening time. The supplied SLA value is shown as given because its snapshot time and deadline are absent from the pack. Closed orders drop out of active context. Operational urgency can be high even if hydraulic evidence is unavailable.

## Observed baseline at Dec 1, 2025 18:00 UTC

| DMA | Source event and severity | Pressure and reading age | Event duration or elapsed time | Hydraulic stress | Reliability | Active work order and supplied SLA |
| --- | --- | --- | --- | ---: | --- | --- |
| DMA-BRD-005 | No supplied event | Unavailable | Unavailable | null | unavailable | None |
| DMA-DHN-003 | PE-4403, low | 155 kPa, 34 h | Ended, 2 h | 22.2247 | limited | WO-9100, open meter audit, 120 h |
| DMA-GUL-014 | PE-4401, medium | 142 kPa, 4 h | Ongoing, 4 h elapsed | 58.8110 | limited | WO-8831, open suspected leak, 36 h |
| DMA-JTR-002 | No supplied event | Unavailable | Unavailable | null | unavailable | WO-9155, open suspected leak, 48 h |
| DMA-MDP-007 | PE-4402, high | 128 kPa, 24 h | Ended, 4 h | 69.4494 | limited | WO-9012, assigned pressure survey, 72 h |
| DMA-MDP-019 | No supplied event | Unavailable | Unavailable | null | unavailable | None |
| DMA-MOT-012 | No supplied event | Unavailable | Unavailable | null | unavailable | None |
| DMA-UTT-011 | No supplied event | Unavailable | Unavailable | null | unavailable | None |

At baseline, GUL's 4 hours of elapsed time receive 2 hours of duration credit. MDP's event ended 20 hours before replay, while its pressure observation is 24 hours old. DHN's event ended 32 hours before replay, while its pressure observation is 34 hours old. The role uses both respective times and does not turn closure into a reading. Five DMAs have no pressure coverage in this pack. JTR still has useful SLA context.

## Scenario C and combined B+C

The last usable scores below were captured at **17:59:59 UTC**, one second before C. This explains the small recency difference from the baseline table evaluated at exactly 18:00. The C payload supplied no pressure reading.

| DMA | Before C | After C | Measurement timestamp retained | Sensor last-live time and age at replay |
| --- | --- | --- | --- | --- |
| DMA-GUL-014 | 58.8114, limited, event feed reported live | Current null, stale, low reliability, review required. Last known 58.8114. | Dec 1 14:00 UTC, 142 kPa, medium severity | Dec 1 14:32 UTC, 3 h 28 min |
| DMA-MDP-007 | 69.4496, limited, event feed reported live | Current null, offline, unavailable reliability, review required. Last known 69.4496. | Nov 30 18:00 UTC, 128 kPa, high severity | Dec 1 10:05 UTC, 7 h 55 min |
| DMA-DHN-003 | 22.2248, limited, event feed reported live | 22.2247, live, limited. The slight score change is time decay across one second. | Nov 30 08:00 UTC, 155 kPa, low severity, 34 h old at replay | Dec 1 18:00 UTC, 0 s |
| Remaining five DMAs | No supplied event or sensor update | Same null score and unknown pressure coverage. Work-order context remains available where present. | Unavailable | Unavailable |

In B→C and C→B at 18:00 UTC, the complete hydraulic results were identical. B's 10 reports and DHN intraday metric check supply no pressure event. GUL and MDP kept the separate stale and offline states, and DHN retained its original pressure event alongside the live status. As a separate case-workflow check, applying E's supplied closure removed WO-8831 from active context while the pressure evidence and score stayed the same at that replay time.

## Example JSON excerpt

Selected fields from the C result for DMA-GUL-014. The full output includes per-event and per-sensor evidence, the work-order context, limitations and the earlier assessment.

```json
{
  "dma_id": "DMA-GUL-014",
  "role": "hydraulic_stress",
  "replay_at": "2025-12-01T18:00:00Z",
  "observed_at": "2025-12-01T14:00:00Z",
  "observation_age_seconds": 14400.0,
  "last_live_at": "2025-12-01T14:32:00Z",
  "last_live_age_seconds": 12480.0,
  "risk_score": null,
  "data_status": "stale",
  "evidence_availability": "historical_only",
  "reliability": "low",
  "review_required": true,
  "evidence": [
    {
      "source_type": "pressure_event",
      "source_id": "PE-4401",
      "measurement": "pressure_kpa",
      "value": 142.0,
      "unit": "kPa",
      "observed_at": "2025-12-01T14:00:00Z",
      "description": "Recorded pressure at the measurement time or event-start proxy."
    }
  ],
  "last_known_assessment": {
    "risk_score": 58.8114,
    "observed_at": "2025-12-01T14:00:00Z",
    "replay_at": "2025-12-01T17:59:59Z"
  },
  "policy_version": "hydraulic-stress-v1"
}
```

## Tests and integration

```text
python -B -m unittest discover -s ai/tests -v
```

**60 tests passed**, comprising 37 unchanged Phase 2 and 3 tests and 23 new hydraulic tests. The independent fixtures covered ordered severity, duration, recency, known and unknown status, late inputs, overlapping readings, mixed coverage, case context, score bounds and strict JSON encoding. The supplied fixtures covered all eight baseline DMAs, Scenario C and B+C in both orders, and the E work-order closure. File hashes verified source preservation.

The [backend contract](ai_contract.md) shows normalized inputs and how to store the last usable assessment. Future fusion can consume the selected pressure concern and its reliability, time, sensor status and event evidence as a hydraulic corroboration signal. A null value leaves a visible coverage gap. Future ranking can use active work-order urgency and SLA separately so a case deadline cannot manufacture a pressure anomaly.

## Known limits

- Source severity categories are accepted as reported. The three event records cannot establish normal pressure for each DMA, model demand effects, estimate failure rates, or validate accuracy on real systems.
- Event start is a time proxy and open duration is elapsed workflow time. Exact sampling timestamps, continuous readings, feed heartbeats, and pressure recovery are absent from the pack.
- The maximum-event aggregation reduces repeated and overlapping contributions. It does not estimate affected area, count independent hydraulic incidents, or infer how widespread the stress is.
- Reported health is effective until superseded. Last-live age remains visible, and a separate operational feed policy may later define when health updates themselves expire. Observations older than the configured age limit already lose score eligibility.
- Retaining a prior score requires the backend to retain or replay the last usable assessment for the same DMA and branch. A newly queried historical reading cannot reconstruct what the prior system knew without that state.
