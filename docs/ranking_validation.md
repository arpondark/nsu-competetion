# Operational priority and crew validation

## Why there are two decisions

The queue answers **what should we investigate first?** The crew pass answers **who could help with that action at this replay time?** A serious issue can stay near the top even when a pressure or acoustic team is unavailable. Priority is an operational screening score. Physical-loss suspicion, reported service concern, confidence, evidence coverage and existing case ownership remain separate fields.

The engine consumes the Phase 6 result. It does not refit, recalibrate or recompute the intelligence roles. It uses CPU-only arithmetic and a deterministic crew pass. The weights and thresholds are engineering assumptions for the demo.

## MCDA formulas

```text
priority = 0.55 × action urgency + 0.25 × work-order urgency + 0.20 × potential impact
SLA points = clamp(100 × (1 − supplied SLA hours / 120), 0, 100)
age points = clamp(100 × order age hours / 336, 0, 100)
work-order urgency = maximum active-order score
active-order score = 0.70 × SLA points + 0.20 × age points + 0.10 × status points
potential impact = 0.55 × critical-site exposure + 0.25 × population context + 0.20 × observed imbalance context
```

The main weights make investigation evidence the largest driver while still allowing case workload and possible impact to separate similar investigations. Use status points of **50 open, 45 assigned, 60 in progress, and 100 escalated**. Age saturates at 14 days. The maximum active order supplies workload points. Other active orders and closure history remain visible without adding multiple urgency points for the same DMA. The SLA snapshot is used as supplied, including an overdue negative value, without calculating a deadline or decrementing remaining hours. Case closure removes workload points without changing the physical-loss score.

All components are bounded to 0–100. Scores and weighted contributions are shown to four decimal places. The engine adds available contributions under fixed weights and leaves missing contributions explicitly null. An authoritative empty work-order list is a known zero. A missing work-order feed stays unknown unless a validated fusion result supplies active work. Missing intelligence, sites, or an eligible water balance does not increase the weight of available terms. The reported priority is based on available points, so a low value with missing inputs can reflect poor coverage. Bands are **critical ≥80, high ≥60, medium ≥35, otherwise low**. Sort by descending displayed priority, descending action urgency, descending workload, then ascending DMA ID.

### Action-specific urgency

The strongest applicable action wins. Alternatives remain in the score trace. On tied action scores, prefer the policy order in the table. Use only current source scores for current action branches.

| Action | Rule and urgency |
| --- | --- |
| Investigate suspected physical loss | Fused loss pattern. `55 + 0.35 × max(current temporal score, fused physical score)`. The maximum chooses one strength instead of adding two correlated anomaly signals. |
| Combined demand and loss investigation | Both patterns supported. `60 + 0.40 ×` the same maximum. A strong sustained temporal pattern keeps the job urgent even when confidence or the fused physical score is low. |
| Verify reported service | Report-driven pattern. `30 + 0.65 × current service score`. Pressure verification is the action even when temporal readings are stable. |
| Obtain fresh pressure measurements | Current hydraulic concern. `35 + 0.50 × current hydraulic score`. |
| Meter and billing review | Billing artifact. Fixed **45** urgency. The signed balance stays visible but does not make the case a physical repair. |
| Check demand context | Demand-like growth without combined stress. Fixed **35** urgency. |
| Degraded-data verification | Unresolved historical concern with qualifying evidence up to 72 hours old. `45 + 0.40 × strongest eligible historical score`. That basis remains labeled historical, and unavailable current scores stay null. |
| Routine monitoring or manual assessment | Routine monitoring contributes a known zero. Insufficient evidence or fusion failure yields null intelligence urgency and a manual action. |

Confidence and evidence coverage describe how safely an operator can act. Low confidence, thin coverage, or degraded data can add a verification-first flag without reducing urgency. Historical measurements contribute only through the dedicated verification branch, which never labels them current loss evidence.

### Exposure and magnitude

- **Critical sites.** Consider the highest listed site type in the DMA: hospital 100, clinic 70, school 50, other 25. Using the highest type avoids stacking nearby or overlapping exposure. A known empty listing contributes zero and a missing feed stays null. Listed sites represent potential exposure.
- **Population.** Scale the DMA population estimate linearly to 100 at 60,000 and cap it there. This describes the area, with no inference about who lost service.
- **Water balance.** Scale the current positive apparent imbalance linearly to 100 at 160 kL/day, only if the temporal source is usable and has a suspected-loss pattern. The raw balance provides absolute magnitude here. The urgency branch uses the relative anomaly signal, while the absolute balance is counted once in impact. Because these signals can still correlate, imbalance is limited to 20% of impact, or four points of the total. Billing, historical or otherwise noneligible balances are context only. No site outage, leak location, distance or confirmed loss volume is inferred.

## Crew recommendation

Process the sorted queue greedily. Acoustic survey matches suspected physical loss and combined stress. Pressure survey matches service or pressure verification and degraded-data verification. Meter audit matches billing review. Desk assessment, demand review and monitoring use no field skill. The role asks for an investigation capability and does not turn a suspected loss into an excavation job.

For every field action, require a matching skill, an available status, and a current shift using `shift_start ≤ replay time < shift_end`. Overnight shifts use their actual dates. Filter out occupied crews, exhausted capacity, and crews provisionally reserved for a higher-ranked immediate task. When a count exists, remaining capacity is `max(0, shift limit − committed jobs − provisional suggestions)`. A single immediate suggestion per crew avoids assuming that two visits fit into an unobserved schedule. Missing commitment data yields a conditional candidate. Prefer known available capacity, then an existing-owner role match, then a matching base zone, then stable crew ID. A base zone is coarse context.

No future shift is inferred from a past roster. Missing, incompatible or occupied crews leave the rank intact and return a reason for waiting or asking the control room to escalate. Suggestions leave the case owner unchanged. Conflicting crew snapshots return an invalid-roster status and preserve the ranking.

## Observed baseline queue

Replay **Dec 1, 2025 at 18:00 UTC**. The three columns before priority are **weighted points**, so they add directly to each final score.

| Rank | DMA | Action points | Work points | Impact points | Priority | Suggested action / crew |
| ---: | --- | ---: | ---: | ---: | ---: | --- |
| 1 | DMA-GUL-014 | 42.1677 | 18.2917 | 13.0000 | **73.4594 high** | Acoustic investigation / CREW-N1 conditional |
| 2 | DMA-MDP-007 | 46.9340 | 10.3869 | 14.0833 | **71.4042 high** | Acoustic investigation / no suitable unreserved crew |
| 3 | DMA-JTR-002 | unavailable | 12.2857 | 14.9167 | 27.2024 low | Manual assessment of the active work |
| 4 | DMA-DHN-003 | 0 | 2.0238 | 10.2833 | 12.3071 low | Routine monitoring and follow up the meter audit separately |
| 5 | DMA-MDP-019 | unavailable | 0 | 5.0000 | 5.0000 low | Manual assessment |
| 6 | DMA-UTT-011 | unavailable | 0 | 3.1667 | 3.1667 low | Manual assessment |
| 7 | DMA-BRD-005 | unavailable | 0 | 2.4167 | 2.4167 low | Manual assessment |
| 8 | DMA-MOT-012 | unavailable | 0 | 1.0000 | 1.0000 low | Manual assessment |

GUL has gradual suspected loss, a 36-hour SLA snapshot, a clinic and school, 42,000 estimated residents and 72 kL/day observed apparent imbalance. The output preserves owner `crew_lead_night`. MDP has a stronger temporal anomaly and 160 kL/day observed apparent imbalance, plus a school and 72-hour SLA snapshot. Its operational score remains high at low physical-loss confidence. Owner `zone_engineer_mirpur` stays attached to WO-9012. The sole available acoustic team is already provisionally suggested for GUL when the greedy pass reaches MDP. The repair team shares GUL's role label but lacks the investigation skill and is busy.

## Observed scenario comparisons

Comparisons use the same replay clock with and without the scenario when possible. E also isolates closure and the later measurement step.

| Replay and DMA | Rank and score before | Rank and score after | Decision |
| --- | --- | --- | --- |
| A · DMA-JTR-002 at Dec 2 00:00 UTC | #3, 27.2917 | #3, **52.0417** | Meter review. Preserved −150 kL/day as a billing artifact and WO-9155 as independent active work. No compatible meter crew was available. |
| B · DMA-DHN-003 at Dec 1 18:00 UTC | #4, 12.3071 | #3, **54.5230** | Service verification with concern 71.9324 and physical score 0. Current pressure verification is needed. No pressure crew was on shift. |
| C · DMA-GUL-014 at Dec 1 18:00 UTC | #1, 73.4594 | #1, **67.8619** | Stale pressure, low confidence and null current physical score. Historical temporal score 61.91 supports verification. |
| C · DMA-MDP-007 at Dec 1 18:00 UTC | #2, 71.4042 | #2, **64.2876** | Offline pressure, low confidence and null current physical score. Historical temporal score 86.67 supports verification. |
| C · DMA-DHN-003 at Dec 1 18:00 UTC | #4, 12.3071 | #4, **12.3071** | No global downgrade. The live feed status supplied no new pressure measurement. |
| D · DMA-MDP-007 at Dec 3 00:00 UTC | #3, 20.9166 without the replay's observations | #1, **79.9166** | Temporal 100, fused physical 30, combined investigation with urgency 100. The supplied roster has no shift covering Dec 3. |
| E · DMA-GUL-014 at Dec 1 20:15 and Dec 2 00:00 UTC | #1, 73.4929 before closure | #2, **55.1677** at closure, then #2, **44.7051** on the later reading | Closure removes workload points while physical stays 27.88. Normalization lowers physical to 7.0757. The unresolved pressure concern still calls for a fresh pressure measurement. |

Combined B+C produced identical queues and crew outputs for both replay orders and repeated imports. The first four were **GUL-014 67.8619**, **MDP-007 64.2876**, **DHN-003 54.5230**, and **JTR-002 27.2024**. The remaining four retained baseline order. In E, the closed WO-8831 retains its source owner, closure time, resolution and notes. Older complaint evidence remains inspectable after its recent window expires.

## Contribution, capacity and resilience checks

Each independent perturbation below changes only one role from the same quiet test DMA. Its area population and operational context stay fixed.

| Fixture | Before | After | New action |
| --- | ---: | ---: | --- |
| Add temporal investigation evidence | 3.5000 | 51.1500 | Acoustic verification |
| Add hydraulic pressure concern | 3.5000 | 42.0000 | Fresh pressure measurement |
| Add citizen service concern with temporal unchanged | 3.5000 | 46.8125 | Verify reported service |

At baseline, the night acoustic crew has a two-job shift cap and no validated commitment count. The first suggestion is conditional, and no second simultaneous task is assigned to it. A fixture with one committed slot out of two showed one remaining before the suggestion and zero after. A full, occupied or provisionally reserved crew was excluded. Missing or conflicting rosters produced no suggestion and retained the same priority. The supplied night shift remains valid across midnight until 02:00 UTC on Dec 2.

A hydraulic role failure kept the available service evidence and required review. A core fusion failure and an absent fusion result produced the same workload-and-exposure priority on an independent fixture, with null intelligence urgency. Missing sites and orders stayed explicitly unavailable. Replay tests verified data preservation, future-data exclusion and independence from offline labels.

## Example queue excerpt

Selected fields from baseline rank 1. The full result also carries the crew eligibility audit, work-order context, confidence and source evidence.

```json
{
  "rank": 1,
  "dma_id": "DMA-GUL-014",
  "priority_score": 73.4594,
  "priority_level": "high",
  "physical_loss_score": 28.9412,
  "service_concern_score": 33.4353,
  "priority_components": {
    "intelligence_urgency": {"score": 76.6685, "weight": 0.55, "contribution": 42.1677},
    "work_order_urgency": {"score": 73.1667, "weight": 0.25, "contribution": 18.2917},
    "potential_impact": {"score": 65.0, "weight": 0.20, "contribution": 13.0}
  },
  "existing_owner": "crew_lead_night",
  "suggested_crew_id": "CREW-N1",
  "suggested_assignee_role": "crew_lead_night",
  "assignment_status": "conditional",
  "review_required": true,
  "replay_at": "2025-12-01T18:00:00Z",
  "policy_version": "operational-ranking-v1"
}
```

## Tests, integration and limitations

```text
python -B -m unittest discover -s ai/tests -v
```

**151 tests passed**, comprising 115 unchanged prior tests and 36 new ranking and crew tests. The [backend contract](ai_contract.md) describes how to pass normalized work orders, explicit roster shifts, optional commitments, and same-clock fusion responses. Revalidate any recommendation when an operator acts. The queue calculation itself reserves nothing outside its current run.

The pack does not give confirmed affected population, site outcomes, job durations, travel time, actual crew commitments, or independently validated operational labels. SLA hours lack a reference timestamp. The ranker uses conservative exposure proxies and the roster's explicit time bounds. The thresholds and priority bands need field validation before operational deployment.
