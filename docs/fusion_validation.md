# Reliability-weighted evidence fusion validation

## What the engine does

The fusion engine takes one temporal, hydraulic and complaint assessment for the same DMA and replay clock. The physical-loss score combines eligible signals and exposes each role's contribution. The service-concern score carries the current complaint score through as a separate signal. An unusual reading, a credible service complaint and an overdue work order can coexist and lead to different operator actions.

The engine is deterministic and uses the Python standard library. It returns a recommendation for human review and a qualitative confidence label. The scores reflect evidence for screening. They do not estimate leak probability or operational priority.

## Mathematics and configured defaults

```text
physical contribution = role weight × effective reliability × relevance × physical signal
physical_loss_score   = sum of eligible contributions, with the original weights
service_concern_score = current complaint role score or explicit zero for no report activity
fresh coverage        = sum of weights for usable fresh roles
physical coverage     = sum of weights with eligible physical evidence, including measured zero
weighted coverage     = sum of fresh weight × effective reliability
```

Contributions and scores are bounded and rounded to four decimals. With no eligible current physical evidence, the physical score is null. Missing slots contribute no points and remain null in the contribution breakdown. The sum is never divided by the remaining weights.

| Role | Base weight | Default eligibility and relevance |
| --- | ---: | --- |
| Temporal | 0.50 | A fresh suspected-loss pattern uses the temporal score at relevance 1.00. A fresh temporal normal pattern supplies an explicit physical signal of zero. Billing-only, demand-only, or unclassified temporal results remain context. |
| Hydraulic | 0.30 | A usable pressure score of at least 35 with an observation at most 12 hours old uses relevance 0.65. A pressure event can support investigation while still having several possible causes. The original reading time governs freshness. |
| Citizen | 0.20 | When a fresh independent temporal loss or pressure signal exists, a reported visible-leak symptom uses relevance 0.60. Low pressure or no supply uses 0.35. Complaint-only or unrelated symptoms remain in the service lane. |

Reliability maps the role labels `moderate`, `limited`, `low`, and `unavailable` to **1.00, 0.70, 0.35, and 0.00**. A majority-generated temporal baseline has an effective factor of at most 0.60. Duplicate-heavy complaint evidence has a factor of at most 0.35, and ambiguous complaint evidence at most 0.50. Caps take the minimum and do not multiply one another. The fraction of generated history is the higher of the night-flow and apparent-loss fractions when both are supplied.

Freshness gates are **36 hours for temporal observations, 12 hours for pressure measurements, and 6 hours for complaint observations**. The stricter hydraulic fusion gate keeps a valid historical event score from counting as current corroboration. Upstream scores already contain time or persistence logic, so fusion adds no independent recency multiplier. A role snapshot must also match the fusion replay clock. Explicit stale and offline states take precedence over apparent age. The service review threshold is 20 points. Improvement requires a newer observation, a temporal score drop of at least 20, and observed drops in both night flow and signed nonnegative apparent loss.

These constants are engineering choices based on the available signal types and demo constraints. The pack has sparse and partly generated history. It does not provide the real outcomes or representative observations needed to learn the weights, estimate detection accuracy, or calibrate probabilities.

## Missing and conflicting evidence

| Situation | Score interpretation and decision |
| --- | --- |
| Fresh temporal loss-like measurements | Retain suspected physical loss. Carry gradual loss if the temporal role found it. Seek independent verification. |
| Fresh pressure concern | Retain hydraulic concern and the original event. Pressure evidence alone cannot establish the cause. |
| Reports increase while temporal readings are stable | Retain reported service concern and flag a physical-attribution mismatch. Keep measured physical zero when no eligible role adds points. Ask the control room to verify reports and obtain a fresh pressure reading. |
| Report activity with unavailable measured corroboration | Report concern remains visible. Physical score stays null if no physical input qualifies. Absence or age of corroboration is a coverage gap. |
| Billing artifact and signed negative apparent loss | Preserve the value and route it to meter or billing review. Independent hydraulic or operational concerns remain visible. |
| Demand-like increase alone | Preserve demand context. It does not add physical-loss points. |
| Demand and loss-like measurements together | Preserve both patterns. Demand does not erase sustained loss evidence. |
| Stale or offline observations | Mark degradation per DMA, withhold stale contributions, and retain earlier assessments with original timestamps. Open a verification action when historical concerns remain. |
| Missing role output, failure or invalid payload | Show role and structured reason. Continue with valid sources at fixed weights and require review. A role that ran successfully but lacked evidence is a separate state. |
| Insufficient evidence | Return null for the affected score. Report silence can yield service score zero while leaving service confidence unavailable. |
| New measurements improve | Compare with an earlier usable same-DMA temporal result. Lower suspicion when evidence supports improvement, and retain unresolved pressure or complaint evidence. Case closure is operational context. |
| Stable usable temporal measurements without a competing concern | Routine monitoring, with available source coverage and any work-order context visible. |

A reported local interruption and flat DMA aggregates measure different things. The conflict list records the mismatch for physical attribution. It does not use those readings to disprove the resident's experience. Older pressure evidence and missing inputs do not generate conflict entries.

### Confidence and fallback

Physical confidence is `high` only when all three roles support the hypothesis, all have moderate upstream reliability, no cap applies, weighted coverage is at least 0.75, and the current sources have no degradation or attribution conflict. A majority-generated baseline limits the label to `moderate`. With two or more supporting roles and weighted coverage of at least 0.45, compatible evidence can reach `moderate`. A lone supporting role, a mismatch, stale/offline/failed evidence, or retained concern without a usable current score yields `low` when some signal remains. With no support or contextual concern available, confidence is `unavailable`. A single large score cannot raise confidence on its own.

Service confidence reflects the recent complaint result. Duplicate-heavy or ambiguous reports and degraded operational evidence limit it to low. Identifiable, reliable complaint evidence can reach moderate, and fresh pressure can corroborate it. No reports or no usable report score leaves service confidence unavailable. Verification remains human-owned, including when confidence is moderate or high.

A single-role failure leaves remaining evidence available. If the fusion evaluator fails, the fallback emits null fused scores, `degraded`, `review_required`, a structured `fusion_evaluation_failed` code and the exception type. It retains the validated active work-order context for manual use. Malformed operational context and invalid improvement references also produce structured reasons.

## Actual baseline for all eight DMAs

**Dec 1, 2025 at 18:00 UTC.** Coverage is fresh source weight before reliability caps. A service value of zero with unavailable confidence indicates no recent report activity.

| DMA | Physical loss | Service concern | Physical / service confidence | Coverage | Main assessment |
| --- | ---: | ---: | --- | ---: | --- |
| DMA-BRD-005 | null | 0 | unavailable / unavailable | 0.00 | Insufficient evidence |
| DMA-DHN-003 | 0 | 0 | low / unavailable | 0.50 | Routine monitoring. The pressure event is historical. |
| DMA-GUL-014 | 28.9412 | 33.4353 | moderate / moderate | 1.00 | Gradual suspected loss with current pressure and complaint concern. |
| DMA-JTR-002 | null | 0 | unavailable / unavailable | 0.00 | Insufficient evidence. WO-9155 remains active. |
| DMA-MDP-007 | 26.0010 | 0 | low / unavailable | 0.50 | Suspected loss from temporal evidence. The pressure event is historical. |
| DMA-MDP-019 | null | 0 | unavailable / unavailable | 0.00 | Insufficient evidence |
| DMA-MOT-012 | null | 0 | unavailable / unavailable | 0.00 | Insufficient evidence |
| DMA-UTT-011 | null | 0 | unavailable / unavailable | 0.00 | Insufficient evidence |

GUL's fused physical points are **18.5730 temporal**, **8.0277 hydraulic**, and **2.3405 citizen**. The temporal score of 61.91 is scaled by 0.50 and the 0.60 synthetic cap. The hydraulic contribution uses the 58.8110 event score with 0.30 weight, 0.70 reliability and 0.65 relevance. The current complaint score contributes through its limited symptom relevance. MDP's original 69.4494 hydraulic score remains visible as historical evidence because its reading is 24 hours old.

## Actual Scenario A–E results

| Replay | Observed change and response |
| --- | --- |
| A · DMA-JTR-002 | Temporal and fused physical scores unavailable. Original apparent loss **−150 kL/day** remains in evidence. Meter and billing review are recommended. WO-9155 stays active as separate operational context. |
| B · DMA-DHN-003 | Physical score remains **0.0000** and service concern rises **0 → 71.9324** with low physical and service confidence. The ten raw reports, four explicit duplicates, six effective groups, four scorable groups and three clusters remain inspectable. Night flow **12.4 kL/h** and apparent loss **9.5 kL/day** stay stable. The hydraulic reading is **34 hours old**, so it supplies historical context only. |
| C · DMA-GUL-014 | Physical **28.9412 → null**, service **33.4353** remains visible. Both confidence labels become low. Last-known temporal score **61.91** retains Dec 1 **00:00 UTC**. Last-known hydraulic score **58.8114** retains the **142 kPa** event reading at Dec 1 **14:00 UTC**. Sensor last-live time remains **14:32 UTC** separately. |
| C · DMA-MDP-007 | Physical **26.0010 → null**. Retains temporal **86.67** observed Dec 1 **00:00 UTC** and hydraulic **69.4496** for the **128 kPa** observation at Nov 30 **18:00 UTC**. Sensor is offline, with last-live time Dec 1 **10:05 UTC**. Confidence is low and review remains required. |
| C · DMA-DHN-003 | Physical **0**, service **0**, and the confidence/status labels are unchanged. The live update at **18:00 UTC** does not replace the Nov 30 **08:00 UTC** pressure observation. |
| D · DMA-MDP-007 | Physical concern rises **26.0010 → 27.9990 → 30.0000** across baseline and Dec 2–3 readings. Dec 3 preserves demand-like growth and suspected loss. Its now-expired pressure score adds no current points. |
| E · DMA-GUL-014 | At the same Dec 1 **20:15 UTC** replay clock, closing WO-8831 leaves physical at **27.8800** while removing the active order. At Dec 2 **00:00 UTC**, the later **18.9 kL/h** night flow and **38 kL/day** apparent loss lower fused physical concern to **7.0757**. A pressure concern remains. Earlier complaints remain in historical context and no longer add recent complaint activity. |

Both **B→C** and **C→B** produced identical results for all eight DMAs. Re-importing both bundles also produced the same assessments. DHN keeps the report-driven concern and verification-first recommendation. GUL and MDP remain degraded individually with prior evidence available. The other DMAs receive no C-wide downgrade.

## Role contribution and failure checks

Independent fixtures used temporal 80, hydraulic 70, citizen 75, moderate source reliability and timely observations. In each row only the stated role changed from the full-input case.

| Fixture | Physical | Service | Fresh coverage | Physical confidence |
| --- | ---: | ---: | ---: | --- |
| All three support investigation | 58.90 | 75 | 1.00 | high |
| Temporal becomes stable | 18.90 | 75 | 1.00 | low |
| Hydraulic has no usable event | 45.25 | 75 | 0.70 | moderate |
| Citizen has no reports | 53.65 | 0 | 0.80 | moderate |
| Temporal worker fails | 18.90 | 75 | 0.50 | low |
| Hydraulic worker fails | 45.25 | 75 | 0.70 | low |
| Citizen worker fails | 53.65 | null | 0.80 | low |

The fixture contributions are 40.00 temporal, 13.65 hydraulic and 5.25 citizen. Each removal changes the result without moving its weight to another source. The all-worker failure fixture has null scores and zero coverage. A separate injected evaluator failure returns the operational work order and structured error reason, with manual review required.

## Example JSON excerpts

These show selected fields from actual B and C runs. The full result includes source values, evidence IDs and timestamps, each contribution and reliability cap, and work-order context.

```json
{
  "dma_id": "DMA-DHN-003",
  "replay_at": "2025-12-01T18:00:00Z",
  "physical_loss_score": 0.0,
  "service_concern_score": 71.9324,
  "confidence": {
    "physical_loss": "low",
    "service_concern": "low"
  },
  "evidence_coverage": {
    "fresh_roles": ["temporal", "citizen"],
    "physical_evidence_roles": ["temporal"],
    "usable_weight": 0.7,
    "physical_evidence_weight": 0.5,
    "reliability_weighted_coverage": 0.37
  },
  "data_status": "partial",
  "review_required": true,
  "recommended_action": "Verify the reports with the control room and obtain a fresh pressure reading before attributing a cause.",
  "policy_version": "evidence-fusion-v1"
}
```

```json
{
  "dma_id": "DMA-MDP-007",
  "replay_at": "2025-12-01T18:00:00Z",
  "physical_loss_score": null,
  "service_concern_score": 0.0,
  "confidence": {
    "physical_loss": "low",
    "service_concern": "unavailable"
  },
  "data_status": "degraded",
  "review_required": true,
  "policy_version": "evidence-fusion-v1"
}
```

## Validation and integration

```text
python -B -m unittest discover -s ai/tests -v
```

**115 tests passed**, comprising 89 unchanged previous tests and 26 fusion tests. Independent tests covered agreement, conflicting and missing evidence, synthetic reliability, old readings on a live feed, role failures, internal fallback, source contribution, future leakage defenses, determinism, bounds, and strict JSON. Replay tests covered all eight baseline DMAs, A–E, B+C in both orders and repeated imports, changed offline labels, and original data preservation.

Use the [backend contract](ai_contract.md) to pass same-clock role results, structured failures, separately validated work-order context, and the optional earlier temporal comparison. Obtain and persist per-DMA last-known temporal and hydraulic assessments according to each role's own contract. Preserve the original measurement time when applying C overlays. Review and ranking can consume the fusion response without recalculating or writing case state.

## Known limitations

- Reliability, relevance, freshness and confidence settings are heuristic. Sparse synthetic history and three pressure events cannot establish calibration or real-utility accuracy.
- DMA-level stable readings may miss a local service problem. Report and sensor evidence can be correlated, and the conservative relevance caps do not estimate statistical independence.
- The 12-hour pressure window uses the Phase 4 event-start proxy when the pack has no separate timestamp. Later sensor health does not update that reading.
- A stale historical score can survive only if the earlier source assessment or observation was retained upstream. Missing evidence appears explicitly and should stay visible to an operator.
- A future ranker will need SLA, impact, case status and crew feasibility. Fusion carries validated work-order context and leaves these operational decisions separate from evidence strength.
