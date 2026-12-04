# Temporal NRW validation

## What the role does

The temporal role asks whether a DMA's current night flow and water balance are unusual for that DMA. It uses the point-in-time `MetricFeatures` from Phase 2. It has no fitted model and requires only the Python standard library. The rolling median is less sensitive to outliers than a mean. The median absolute deviation (MAD) provides a transparent comparison with the spread of earlier readings. Showing both raw measurements and deviations helps an operator distinguish a balance artifact, parallel demand growth, a one-day deviation and a sustained loss signal.

A temporal score measures **anomaly strength on a 0–100 scale**. Reliability measures evidence quality and coverage. Neither establishes the probability or cause of a leak.

## Mathematics and thresholds

Phase 2 selects eligible prior daily observations within 28 UTC calendar days and requires at least seven samples per measure. It excludes scenario observations from calibration. Generated records contribute only when all anchors are strictly earlier than the target UTC day. Phase 3 consumes those features and does not recompute these windows.

```text
apparent loss = inflow − metered consumption                  [kL/day]
apparent loss % = 100 × apparent loss / inflow               [when inflow > 0]
MAD = median(|historical value − historical median|)
robust Z = (current value − historical median) / max(1.4826 × MAD, scale floor)
anomaly component = 100 × (clamp(robust Z, 2, 20) − 2) / 18
persistence component = 100 × clamp(elevated days − 1, 0, 3) / 3
temporal risk = sum(weight × component) / sum(weights of available components)
```

| Setting | Default | Decision |
| --- | ---: | --- |
| Night-flow weight | 45% | Use the signed deviation of overnight minimum flow. The first two robust units contribute zero, and the contribution saturates at 20 units. |
| Apparent-loss weight | 35% | Use the signed deviation of the measured balance. Apply the same transformation. |
| Persistence weight | 20% | The first elevated day adds no persistence credit. Days two through four add credit in equal steps. The current day counts only if it is an observed daily row. |
| Positive pattern threshold | Both Z scores ≥ 3, night flow ≥ 5% above median, positive apparent loss | Require agreement between two measures and a minimum percentage uplift to identify `suspected_physical_loss`. |
| Gradual pattern | Suspected loss, ≥ 2 rising day-to-day steps, ≥ 2 elevated days, uplift ≤ 30% | Label a moderate rising sequence `gradual_loss_increase`. Both day counts use Phase 2's observed series. |
| Sustained demand and loss | Phase 2 demand indicator plus suspected loss and ≥ 2 elevated days | Emit `demand_like_increase`, `suspected_physical_loss` and `combined_stress` together. Demand changes the explanation and action. The loss score stays intact. |
| Normal pattern | Both absolute Z scores < 3, eligible evidence, no demand indication | Interpret as within temporal screening bounds for that observation. A small positive score is possible between two and three robust units. |
| Age limit | Older than 36 hours or explicitly stale | Withhold the current score and require human review. This gives a daily feed time to update. A stale flag takes precedence even for a younger reading. |

The two anomaly channels and persistence are the only score components. Uplift percentage, raw loss, loss percentage and rising steps provide guards, pattern context or evidence. They do not add extra points for the same underlying readings. A lone unusually high or low reading can trigger review with an empty pattern list when it lacks corroboration. It is still visible in the component scores and evidence. Negative Z scores contribute zero to physical-loss strength, while a sufficiently large negative deviation can still warrant checking. Unflagged negative balances are treated as degraded readings and kept for meter review.

Both anomaly channels are required for a score. An intraday observation lacks daily persistence, so its remaining weights are rescaled over the available 80%. It cannot extend a rising or elevated daily sequence. The policy constants are configurable screening choices. Raw finite Z scores stay in evidence at their original magnitude. The transformation clamps them before arithmetic, so even a finite value of `1e308` produces a valid component. Scores are rounded to two decimals after weighting.

## Missing data, stale data and reliability

| Condition | Current output |
| --- | --- |
| Too little eligible history | `insufficient_history`, with a null score and visible coverage. A demand indication can coexist if the adjacent observed readings support it. |
| Missing inflow or an unavailable required anomaly statistic | `degraded_data` and a null score. Any available reading remains visible. |
| Billing quality flag | `billing_artifact` and a null physical-loss score. Signed loss and loss percentage, if available, remain visible. Review billing and meter totals. |
| Stale age, stale quality flag, or other unusable quality | `degraded_data` and a null current score. Show the original observation timestamp and any stored last valid result separately. Require human review. |
| No available observation | `degraded_data`, null observation timestamp, null score and `unavailable` reliability. Preserve a last-known assessment when supplied. |

`moderate` means currently usable required evidence and at most half generated observations in either baseline. `limited` means at least one baseline has a generated majority. `low` covers stale, partial and billing data. `unavailable` covers absent observations or insufficient baseline history. These are qualitative policy labels. There is no high-confidence tier. A cached result retains its original reliability label inside the historical snapshot, while the top-level reliability reflects the current degradation.

## Observed baseline results for all eight DMAs

Latest starter observation for each DMA, **Dec 1, 2025 at 00:00 UTC**, evaluated at **18:00 UTC**. Coverage is eligible night-flow samples with generated samples in parentheses. Apparent-loss baseline counts match on these eight calls. The actions are abbreviated from the assessment.

| DMA | Temporal risk | Detected patterns | Reliability | Coverage | Recommended action |
| --- | ---: | --- | --- | ---: | --- |
| DMA-BRD-005 | null | `insufficient_history` | unavailable | 0 (0) | Collect clean daily history. |
| DMA-DHN-003 | 0.00 | `normal` | limited | 27 (25) | Monitor metrics and verify open issues separately. |
| DMA-GUL-014 | 61.91 | `suspected_physical_loss`, `gradual_loss_increase` | limited | 28 (25) | Verify the sustained signal with field and meter evidence. |
| DMA-JTR-002 | null | `insufficient_history` | unavailable | 0 (0) | Collect clean daily history. |
| DMA-MDP-007 | 86.67 | `suspected_physical_loss` | limited | 28 (25) | Verify the sustained signal with field and meter evidence. |
| DMA-MDP-019 | null | `insufficient_history` | unavailable | 0 (0) | Collect clean daily history. |
| DMA-MOT-012 | null | `insufficient_history` | unavailable | 0 (0) | Collect clean daily history. |
| DMA-UTT-011 | null | `insufficient_history` | unavailable | 0 (0) | Collect clean daily history. |

GUL's observed series rose from 18.2 to 21.5 kL/h at night and from 35 to 72 kL/day in apparent loss. The screening score uses three elevated days and both current deviations. MDP's Dec 1 values were 23.4 kL/h and 160 kL/day. Its raw Z scores were 30.39 and 74.98, which saturated the two measurement components. Its observed two-day persistence yielded 33.33 persistence points and the total was 86.67. DHN's 12.4 kL/h and 9.5 kL/day were close to its medians. The five single-observation DMAs retain their raw readings while point-in-time gating blocks an assessment fitted to the same day.

## Observed replay results

Each individual run begins with the same saved baseline. Times are UTC. Scenario C additionally captures each last valid score before applying the quality overlay.

| Replay and DMA | Before | After | Supporting evidence and action |
| --- | --- | --- | --- |
| A · DMA-JTR-002 | Dec 1, null, insufficient history | Dec 2 00:00, null, billing artifact, low reliability | Night flow stayed at 14.1 kL/h. Signed apparent loss moved from +15 to −150 kL/day with the billing flag. Review the batch and reconcile meters. |
| B · DMA-DHN-003 | Dec 1 00:00 daily reading, 0.00, normal | Dec 1 18:00 intraday check, 0.00, normal, limited reliability | Night flow 12.4 kL/h and apparent loss 9.5 kL/day in both readings. The supplied burst of 10 reports is outside this role. Persistence stays null for the check. |
| C · DMA-GUL-014 | 61.91, gradual and suspected loss, limited | Current null, stale, low. Last known 61.91. | The 21.5 kL/h and 72 kL/day readings retain Dec 1 00:00 observation timestamps. Require review and obtain a valid reading. |
| C · DMA-MDP-007 | 86.67, suspected loss, limited | Current null, stale, low. Last known 86.67. | The 23.4 kL/h and 160 kL/day readings retain Dec 1 00:00 observation timestamps. Require review and obtain a valid reading. |
| C · DMA-DHN-003 | 0.00, normal, limited | 0.00, normal, limited | No DMA-specific metric overlay applies. The live pressure label supplies no new pressure reading to the temporal role. |
| D · DMA-MDP-007 | Dec 1, 86.67, suspected loss | Dec 2 00:00, 93.33, suspected loss. Dec 3 00:00, 100.00, combined stress with sustained suspected loss and demand-like growth. Reliability stays limited. | Apparent loss moved 160 → 163 → 167 kL/day. On Dec 3, inflow grew 40 kL/day and metered consumption grew 36 kL/day while night flow moved just 0.2 kL/h. Observed persistence reaches four days. Verify both signatures. |
| E · DMA-GUL-014 | 61.91 at baseline and at the Dec 1 20:15 work-order closure | Dec 2 00:00, 1.07, normal temporal range, limited reliability | After the later reading arrived, night flow fell from 21.5 to 18.9 kL/h and loss from 72 to 38 kL/day. Continue monitoring and verify any open operational issues separately. |

For combined B+C, the back-to-back inputs yielded the same temporal results in both application orders. DHN's intraday score stayed 0.00, and GUL and MDP retained the same historical assessments with null current scores. Scenario C uses the exact effective DMA metric flags from the JSON. Sensor last-live times remain separate from the original metric observations.

## Example JSON excerpts

These excerpts select fields from the actual results. Full output includes the evidence array used by the patterns, units, both observation and replay timestamps, sample counts, policy version, and human-readable next steps.

**B · Intraday check with an available score**

```json
{
  "dma_id": "DMA-DHN-003",
  "role": "temporal_nrw",
  "observed_at": "2025-12-01T18:00:00Z",
  "replay_at": "2025-12-01T18:00:00Z",
  "risk_score": 0.0,
  "component_scores": {
    "night_flow_anomaly": 0.0,
    "apparent_loss_anomaly": 0.0,
    "persistence": null
  },
  "baseline_sample_count": 27,
  "synthetic_baseline_count": 25,
  "reliability": "limited",
  "data_status": "current",
  "review_required": false,
  "last_known_assessment": null,
  "policy_version": "temporal-nrw-v1"
}
```

**C · Stale observation and separately timestamped last-known assessment**

```json
{
  "dma_id": "DMA-GUL-014",
  "role": "temporal_nrw",
  "observed_at": "2025-12-01T00:00:00Z",
  "replay_at": "2025-12-01T18:00:00Z",
  "risk_score": null,
  "reliability": "low",
  "data_status": "stale",
  "review_required": true,
  "last_known_assessment": {
    "observed_at": "2025-12-01T00:00:00Z",
    "replay_at": "2025-12-01T17:59:59Z",
    "risk_score": 61.91,
    "evidence": [
      {
        "measurement": "night_flow_kl_h",
        "value": 21.5,
        "unit": "kL/h",
        "observed_at": "2025-12-01T00:00:00Z",
        "description": "Recorded overnight minimum flow."
      }
    ]
  },
  "policy_version": "temporal-nrw-v1"
}
```

## Validation and integration

Run the combined suite from the workspace root.

```text
python -B -m unittest discover -s ai/tests -v
```

**Result: 37 tests passed**. This includes all 15 unmodified Phase 2 tests and 22 Phase 3 tests. Independent fixtures covered normal, abrupt, gradual, persistent and temporary signals, demand, billing, missing data, zero MAD, extreme Z, bounds and repeatability. The supplied files covered all eight baseline DMAs, A–E, and B+C. Strict JSON encoding, evidence timestamps, offline-label independence, future-data filtering, and source preservation were verified. The Data Pack files, original PDF, prior Python modules, Phase 2 tests and generated history matched their pre-change hashes.

For the backend, follow the [Python contract](ai_contract.md). Compute point-in-time features using validated records and effective per-DMA flags. Call `assess_temporal` with the feature object and optionally the last valid result. Persist each last valid `current` result with a non-null score per DMA and replay branch, and keep it across degraded submissions. Pass an explicit replay clock and DMA even when features are unavailable. Display stale snapshots as historical, while leaving the fresh score unavailable. Preserve operational case ownership and actions outside temporal scoring.

## Limits and known failure cases

- The eligible reference is predominantly generated for the scored supplied DMAs. The assumed variance is narrow, particularly for single-anchor generation. A large Z score or a 100-point result can follow from that narrow baseline. These fixtures provide no estimate of general detection accuracy or real-world false-positive rates.
- A sustained meter bias, operational change, or unflagged billing problem can affect both screening measures. A real leak can leave only one visible signal or change too slowly to stand out in a rolling window. The temporary-spike check shows that a one-day dual-channel anomaly warrants verification even if it clears later.
- A longer positive trend eventually enters the rolling baseline and can become harder to detect. Gradual classification uses a rising night-flow streak and a current balance comparison. It does not reconstruct a slope for apparent loss from independent historical measurements.
- The existing feature interface carries the demand indicator and current readings. The previous day's raw inflow and consumption used to derive that indicator stay in backend source records. The frontend should resolve them by DMA and timestamp if detailed day-on-day volumes are needed.
- Preserving the historical score under degradation requires storage or reproducible replay of the last valid assessment. The temporal role cannot recreate one from absent anomaly statistics. Long gaps, provenance quality, initial calibration on real utility data, and cross-feed corroboration remain unresolved by this role.
