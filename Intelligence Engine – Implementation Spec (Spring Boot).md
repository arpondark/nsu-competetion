# Intelligence Engine – Implementation Spec (Spring Boot)

Dec 4, 2026 · @fatin

## 1. Scope and boundaries

The intelligence engine is a set of plain Java modules inside the Spring Boot app. After each ingest it reads clean rows from the database and returns one **DmaAssessment** per DMA plus a ranked list. It never writes source data and never dispatches crews.

| Owner | Owns |
| --- | --- |
| Backend engineer | File parsing, schema validation, reject log, DB tables, REST API, cases + audit, scenario replay endpoints |
| AI/ML engineer (this spec) | History generator, simulated clock rules, 3 intelligence modules + impact/urgency scorers, fusion, ranking, fallback ranker, explanation templates, validation tests |
| Shared contract | `DataSnapshot` (input) and `DmaAssessment` JSON (output) — section 9 |

Agreed split for cleaning: ingest does **format** cleaning (types, flags list, `"null"`, rejects). The Reports module does **meaning** work (language fix, DMA resolution, duplicates), so nobody implements it twice.

**What has been checked so far:** the temporal rules (section 4) and the report dedup (section 6) were prototyped in Python against the real Data\_Pack and matched every labelled case (section 10). Hydraulic, impact, fusion confidence and ranking numbers are **NOT VERIFIED** yet — they are reasoned starting points to tune during validation.

## 2. Code structure

One interface for every role, one read-only data snapshot per run, and one orchestrator that isolates failures. Every class is unit-testable without Spring or a database.

```
com.neurahack.intelligence/
  clock/        SimulatedClock
  data/         DataSnapshot, SnapshotLoader (reads repositories once per run)
  history/      HistoryGenerator
  role/         IntelligenceRole, RoleResult, RoleStatus, Evidence
  role/temporal/   TemporalRole, RobustStats
  role/hydraulic/  HydraulicRole
  role/reports/    ReportsRole, TextNormalizer, DmaResolver, Deduplicator
  score/        ImpactScorer, UrgencyScorer
  fusion/       FusionEngine, ConfidenceCalculator, DecisionTable
  ranking/      RankingEngine, CrewMatcher, FallbackRanker
  explain/      ExplanationTemplates (EN + BN)
  orchestrator/ IntelligenceOrchestrator, RoleToggles
  api/          DmaAssessment, RankedItem (output DTOs)
```

```java
public interface IntelligenceRole {
    String name();                                   // temporal | hydraulic | reports
    RoleResult evaluate(String dmaId, EvalContext ctx);
}

public record EvalContext(Instant now, DataSnapshot data, String policyVersion) {}

public enum RoleStatus { OK, DEGRADED, UNAVAILABLE }

public record RoleResult(String role, RoleStatus status, Double score,   // 0-100, null if UNAVAILABLE
                         String pattern, List<Evidence> evidence,
                         Map<String, Object> details, String version) {}

public record Evidence(String code, String text, String metric, Double value,
                       Double baseline, Double changePct, String unit,
                       List<String> sourceIds, Instant observedAt) {}
```

**Orchestrator flow (one run):**

1. Triggered after every ingest, scenario replay or reset (event from the backend), plus a manual `run()` for tests.
2. `SnapshotLoader` builds a `DataSnapshot` for `clock.now()`: metrics (real + synthetic), flag overlays, feed status, pressure events, reports, work orders, sites, crews, gazetteer, DMA master.
3. For each DMA and each role: if the role is disabled in `RoleToggles` → `UNAVAILABLE`; otherwise call it inside try/catch; an exception → `UNAVAILABLE` + `role_failed` log.
4. `ImpactScorer` and `UrgencyScorer` run per DMA (pure functions, no external data).
5. `FusionEngine` turns the results into a `DmaAssessment`; if it throws, `FallbackRanker` produces one instead and marks it.
6. `RankingEngine` sorts, numbers ranks and runs `CrewMatcher`.
7. The backend persists the list as one ranking snapshot (`as_of`, `policy_version`).

## 3. Simulated clock and history generator

**Clock.** All data is from Nov–Dec 2025, so every "now" comes from `SimulatedClock`, never the system time. Default `2025-12-01T18:00:00Z` (00:00 Dhaka). Suggested defaults per replay, overridable with `?now=`:

| Replay | Clock |
| --- | --- |
| Baseline, B, C | 2025-12-01T18:00:00Z |
| E | 2025-12-01T21:00:00Z (after closure at 20:15) |
| A | 2025-12-02T06:00:00Z |
| D | 2025-12-03T06:00:00Z |

**History generator** (runs once at startup, before the first run; prototype parameters):

- For each DMA, take its **first real row** as the healthy centre: consumption `c0`, night flow `nf0`, loss `L0 = inflow - consumption`.
- Generate the **28 days before** that row (GUL/DHN/MDP: 31 Oct – 27 Nov; others: 3 Nov – 30 Nov).
- Per day: `c = c0 × weekly × N(1, 0.015)`, weekly = 0.97 on Friday/Saturday (Bangladesh weekend) else 1.0; `loss = L0 × N(1, 0.05)`; `inflow = c + loss`; `nf = nf0 × N(1, 0.02)`.
- Guard: `nf < inflow / 24` (README rule); regenerate the day if not.
- `data_quality_flags = [ok]`, `is_synthetic = true`, `source = generated`, `ground_truth_tag = null`.
- Fixed seed (42) so every run and every teammate gets identical data.
- Original rows are never changed.

**Data note line:** "Baselines are synthetic, centred on each DMA's first observed day with 1.5–5% noise; z-scores therefore depend on this assumed noise level." This is an honest limitation to state.

## 4. Module 1 — Temporal anomaly (prototype-verified)

For each DMA, compare the latest metric row at or before `now` with that DMA's own previous 28 rows, using robust statistics, then name the pattern.

**Inputs.** Current row = latest `dma_metrics` row with `ts ≤ now` (an intraday overlay such as Scenario B's 18:00 row counts as that day). Baseline window = the 28 rows before it, **excluding** rows flagged `billing_batch`, `stale` or `estimated`, and rows a previous run classified as `suspected_leak` (so a long leak never becomes the new normal).

**Formulas.**

- Apparent loss `AL = inflow_kl - metered_consumption_kl`.
- Robust z: `z = (x - median) / s`, where `s = max(1.4826 × MAD, 0.02 × |median|, 0.5)`. The floor stops tiny synthetic noise from producing huge z values.
- `nf_change_pct = (nf / median_nf - 1) × 100`.
- Day-over-day: `dc = % change in consumption vs previous row`, `di = % change in inflow`.

**Pattern rules (checked in this order):**

| Pattern | Rule |
| --- | --- |
| `billing_artifact` | flag `billing_batch`, or (AL < 0 and consumption > 1.1 × previous) |
| `suspected_leak` | nf\_z ≥ 3 and nf\_change ≥ 10% **and** AL\_z ≥ 3 |
| `suspected_leak_nf_only` | nf\_z ≥ 3 and nf\_change ≥ 10%, AL not confirming (e.g. holdout with night flow only) |
| `unusual_pattern` | nf\_z ≥ 3 or AL\_z ≥ 3 without the leak conditions (early warning, possible metering issue) |
| `+ demand_surge` (added to any of the above) | dc ≥ 5% and di ≥ 0.8 × dc |
| `normal` | none of the above |

**Score (0–100).**

- `strength = min(100, 12 × max(nf_z, 0))`; `volume = min(100, max(AL - median_AL, 0) / 1.5)` (150 kL/day excess = 100).
- `suspected_leak`: `0.5 × strength + 0.5 × volume`; `_nf_only`: same × 0.8.
- `unusual_pattern`: `min(50, 20 + 5 × max(nf_z, AL_z))`.
- `demand_surge` alone: 20. `billing_artifact`: 0 (suppressed; the raw numbers stay in evidence). `normal`: `min(15, 5 × max(nf_z, 0))`.

**Status.** `OK`; `DEGRADED` if the current row or an active flag overlay carries `stale` or `estimated` (Scenario C) — values kept, `observedAt` = original timestamp; `UNAVAILABLE` if fewer than 7 baseline rows.

**Evidence emitted.** Night flow vs baseline (value, median, % change, z), apparent loss vs baseline (kL/day), CUSUM run length (days in a row above the median; optional), consumption/inflow change for surge, flag names, source row timestamps. Also `alternatives_considered`, e.g. `["physical_leak", "billing_artifact", "demand_surge"]` with which were ruled out and why.

## 5. Module 2 — Hydraulic stress, plus impact and urgency scores

The pack has no pressure time series (only 3 pressure events, one value each), so regression is not possible. Hydraulic stress is a rule score over recent events, weighted by how reliable the sensor feed is.

**Hydraulic score (NOT VERIFIED, tune in validation):**

- Base by the worst relevant event in the DMA: open, or ended within 48 h. Severity high = 85, medium = 60, low = 30; no event = 10.
- Open event lasting > 3 h: +10. Ended event: × `0.5^(hours_since_end / 24)` (half-life one day).
- Cap at 100.

**Feed status → role status** (from `feed_status`, Scenario C JSON, else the event's `feed_status`):

| Feed | Role status | Sensor reliability | Score |
| --- | --- | --- | --- |
| live | OK | 1.0 | as computed |
| stale | DEGRADED | 0.6 | computed from last known events; evidence "stale since `last_live_at`" |
| offline | UNAVAILABLE | 0.0 | null; evidence "offline since `last_live_at`" |

Evidence: event id, severity, kPa, start/end, hours open, feed status and `last_live_at`.

**Impact score (pure function, 0–100):** critical sites in the DMA — hospital 35, clinic 30, school 20, summed and capped at 60 — plus `40 × population / max population`. Evidence names each site.

**Urgency score (pure function, 0–100):** over the DMA's work orders that are not closed, take the highest of: SLA hours left ≤ 24 → 100, ≤ 48 → 75, ≤ 72 → 50, else 25; plus `min(20, age_days)`; cap 100. No open work order → 0. Evidence: WO id, type, status, age, SLA hours, assignee role. A `meter_audit` or `illegal_connection_review` work order adds urgency but is never described as a finding.

## 6. Module 3 — Citizen report NLP (dedup prototype-verified)

Each report is normalised, placed in a DMA, given a corrected language label and linked to its earliest similar report. The score counts **distinct** complaints, weighted by channel, so a copied social post cannot outweigh the meters.

**Normalisation (`TextNormalizer`):**

1. Lowercase; Bangla digits ০–৯ → 0–9.
2. Replace every gazetteer alias (longest first, case-insensitive, Bangla and Latin) with the landmark id token, e.g. `ধানমন্ডি ২৭` / `Dhanmondi 27` / `dhanmondi` → `lm-002`. Remember which landmarks matched.
3. Tokenise on letters/digits (keep the Bangla block U+0980–U+09FF); drop tokens that are only Bangla vowel signs left over after alias removal.
4. Keyword map to shared concepts: পানি / পানির / pani / water → `water`; নেই / না / nai / no / dry → `none`; চাপ / chap / pressure → `pressure`; কম / kom / low / trickle → `low`; একদম / খুব → `very`. Extend as needed.
5. Stop words: e, a, the, in, near, line, wasa, help, এ. Landmark tokens are removed before comparing (they decide the DMA, not similarity).

**DMA resolution (`DmaResolver`):** `dma_id_hint` if it exists in the master list → else exactly one DMA among matched landmarks (text + `landmark` field) → else nearest DMA centroid within 1.5 km if lat/lon present → else `needs_review`. A bare "Mirpur" / মিরপুর (two DMAs) is always `needs_review`, never guessed.

**Language fix:** more Bangla letters than Latin → `bn`; Latin with Banglish markers (e, pani, kom, nai, matro, ase, na) → `banglish`; else `en`. Keep the original label alongside.

**Dedup (`Deduplicator`):** sort by time. A given `duplicate_of` is kept. Otherwise compare with earlier reports in the **same DMA within 60 minutes** using cosine similarity on the concept tokens (TF or TF-IDF); similarity ≥ 0.6 → duplicate of that report's root. Each root plus its duplicates is one **complaint theme**.

**Score (NOT VERIFIED weights):** for each theme, `weight = max channel weight in the theme + 0.1 × (members - 1)`, capped at 1.5; channel weights: call\_center, app, ward\_booth = 1.0, social = 0.5. `complaint_score = min(100, 25 × Σ weights of themes in the last 6 h + 10 × Σ weights of themes from 6–72 h)`. Flag `viral_burst` when a theme has ≥ 5 members and ≥ 60% come from social.

**Evidence:** total reports, distinct themes, duplicates, channels, time span, resolved landmarks, `needs_review` count, `viral_burst`. Status `OK`, or `DEGRADED` if more than half the DMA's reports need review.

## 7. Fusion — decision, confidence, review

Fusion picks one risk type and one recommended action from the three modules, then calculates confidence separately from priority. Version the rules as `fusion-v1` and return the version with every result.

**Levels used below:** temporal pattern from section 4; hydraulic high ≥ 60, medium 30–59; complaint high ≥ 50, medium 25–49.

**Decision table (first matching row wins):**

| # | Temporal | Hydraulic | Complaints | risk\_type | recommended\_action |
| --- | --- | --- | --- | --- | --- |
| 1 | billing\_artifact | any | any | `data_artifact` | Meter and billing data review (no crew) |
| 2 | suspected\_leak + demand\_surge | any | any | `suspected_leak_with_demand` | Acoustic survey – verify before excavation; note demand surge |
| 3 | suspected\_leak / \_nf\_only | any | any | `suspected_leak` | Acoustic survey – verify before excavation |
| 4 | normal / demand\_surge | low / unavailable | high | `report_driven_suspicion` | Field verification first; call back reporters; no excavation |
| 5 | normal / unusual | high | any | `pressure_issue` | Pressure survey |
| 6 | unusual\_pattern | any | any | `unusual_pattern` | Analyst review of meter data |
| 7 | demand\_surge | any | low | `demand_surge` | Monitor; no crew needed |
| 8 | normal | low | low / medium | `normal` | No action |
| — | temporal UNAVAILABLE | — | — | decide from the remaining rows; never `suspected_leak` | — |

**Confidence (0–1) = agreement × freshness × completeness factor, capped at 0.95:**

- **Agreement A.** For a leak-type decision: 0.6, +0.2 if hydraulic ≥ 30, +0.2 if complaint ≥ 25 (max 1.0). For `report_driven_suspicion` (reports vs flat meters disagree): 0.5. For `data_artifact`: 0.8 (clear signature). For `normal`: 0.9. Other types: 0.7.
- **Freshness F** = the lowest factor that applies to the DMA: feed live 1.0, stale 0.7, offline 0.5; metric flags `stale`/`estimated` 0.7; no sensor 0.8.
- **Completeness factor** = 0.5 + 0.5 × (available modules / 3).
- Level: high ≥ 0.75, medium 0.5–0.74, low < 0.5.

**review\_required = true** when any of these hold: confidence < 0.6; risk\_type is `report_driven_suspicion`, `data_artifact` or `unclassified`; a module is UNAVAILABLE; any feed is not live. The engine never assigns a crew. A human always confirms.

**Also produced by fusion:**

- `confidence_reasons`, e.g. "pressure feed stale since 14:32 (×0.7)" or "reports high but night flow normal (signals disagree)".
- `caveats`, `alternatives_considered` (from the temporal module) and `human_decides` (e.g. "whether to excavate after the acoustic result").
- Explanation text from `ExplanationTemplates` (EN + BN), filled only from evidence fields. DeepSeek may rephrase it later, but only the backend calls DeepSeek.

## 8. Ranking, crew fit and failure handling

Priority answers "how urgent", confidence answers "how sure". They are calculated separately and never multiplied together, so an urgent but uncertain item still rises, with verification as its action.

**Priority score (0–100), suggested weights from the team plan (not organiser rules):**

| Component | Weight |
| --- | --- |
| Water anomaly (temporal score) | 30% |
| Hydraulic stress | 25% |
| Critical-site impact | 20% |
| Citizen complaints | 15% |
| Work order / SLA urgency | 10% |

- If a module is UNAVAILABLE, drop its weight and renormalise the rest to 100% (the gap goes into `caveats`).
- `data_artifact`: anomaly component = 0.
- Sort by priority (desc), then confidence (desc), then `dma_id`. Ranks start at 1.
- Expected outcome on the baseline: GUL-014 and MDP-007 in the top two. Their order depends on the weights (GUL has an active pressure event, clinic and SLA 36 h; MDP has a far larger loss but its work order is already assigned). **The team decides; NOT VERIFIED.**

**Crew fit (`CrewMatcher`):** map each action to a crew type — acoustic survey → `acoustic_survey`, pressure survey → `pressure_survey`, meter review → `meter_audit`, field verification → `acoustic_survey`. Walk the ranked list and suggest an on-shift, `available` crew of that type until its `max_jobs_per_shift` is used up (CREW-N1: 2 jobs on the night of 1 Dec). Otherwise `crew_suggestion = null` with a reason ("no meter-audit crew on shift until 02:00Z"). This is a suggestion only and never changes the rank.

**Frozen rank:** when a DMA's feed is stale or offline, still compute, but set `rank_basis_as_of = last_live_at` so the UI can say "rank based on data up to 14:32".

**Fallback ranker (`FallbackRanker`):** used when fusion throws. Priority = 0.5 × anomaly + 0.3 × complaint + 0.2 × impact over the available scores, `risk_type = unclassified`, `review_required = true`, `fallback_used = true`, action "Manual review".

**Failure handling:**

| Failure | Behaviour |
| --- | --- |
| Role throws or is disabled | Role UNAVAILABLE; fuse the rest; caveat "gap: \<role> unavailable"; confidence drops |
| Fusion throws | Fallback ranker for that DMA |
| Snapshot cannot load | Run aborts; backend keeps the last published ranking snapshot |

**Log events (structured JSON → Loki):** `intel_run_started` / `intel_run_finished` (run id, now, duration, DMA count), `role_result` (dma, role, status, score), `role_failed` (dma, role, error class), `fusion_decision` (dma, risk\_type, priority, confidence, review\_required, policy\_version), `fallback_used`. No report text or personal data in logs.

## 9. Output contract for the backend

The engine returns this object per DMA, as a Java record serialised by Spring. It extends the team's draft with the fields the UI, the explanation and the rubric need. The night-flow and loss figures below come from the prototype run. The scores and confidence are **illustrative only**.

```json
{
  "dma_id": "DMA-GUL-014",
  "rank": 1,
  "priority_score": 63,
  "confidence": 0.67,
  "confidence_level": "medium",
  "confidence_reasons": ["pressure feed stale since 2025-12-01T14:32:00Z (x0.7)"],
  "risk_type": "suspected_leak",
  "review_required": true,
  "recommended_action": "Acoustic survey - verify before excavation",
  "crew_suggestion": { "crew_id": "CREW-N1", "reason": "acoustic crew on night shift, 2 jobs free" },
  "scores": { "water_anomaly": 50, "hydraulic": 70, "complaint": 30, "impact": 77, "urgency": 88 },
  "roles": {
    "temporal":  { "status": "OK",       "pattern": "suspected_leak" },
    "hydraulic": { "status": "DEGRADED", "sensor_reliability": 0.6 },
    "reports":   { "status": "OK",       "distinct_themes": 1, "total_reports": 3 }
  },
  "evidence": [
    { "code": "NIGHT_FLOW_UP", "text": "Night flow 21.5 kL/h, +17% vs 28-day median 18.4",
      "metric": "night_flow_kl_h", "value": 21.5, "baseline": 18.4, "change_pct": 17.1,
      "unit": "kL/h", "source_ids": ["dma_metrics:DMA-GUL-014:2025-12-01"], "observed_at": "2025-12-01T00:00:00Z" },
    { "code": "LOSS_UP", "text": "Apparent loss 72 kL/day vs baseline about 35", "metric": "apparent_loss_kl",
      "value": 72, "baseline": 35, "unit": "kL/day" },
    { "code": "PRESSURE_EVENT", "text": "PE-4401 medium, 142 kPa, open since 14:00Z", "source_ids": ["PE-4401"] },
    { "code": "REPORT_CLUSTER", "text": "3 reports, 1 distinct complaint (2 duplicates), social + app",
      "source_ids": ["RPT-1001", "RPT-1002", "RPT-1003"] },
    { "code": "WO_OPEN", "text": "WO-8831 suspected_leak open 13 days, 36 SLA hours left", "source_ids": ["WO-8831"] },
    { "code": "CRITICAL_SITES", "text": "Clinic and primary school in DMA", "source_ids": ["SITE-001", "SITE-002"] }
  ],
  "alternatives_considered": [
    { "type": "billing_artifact", "ruled_out": "inflow rose with consumption flat; no billing_batch flag" },
    { "type": "demand_surge", "ruled_out": "consumption change below 5%" }
  ],
  "caveats": ["Pressure feed stale since 14:32Z; rank based on data up to then"],
  "human_decides": ["Whether to excavate after the acoustic result"],
  "data_freshness": { "metrics_observed_at": "2025-12-01T00:00:00Z", "pressure_feed": "stale",
                       "pressure_last_live_at": "2025-12-01T14:32:00Z" },
  "rank_basis_as_of": "2025-12-01T14:32:00Z",
  "explanation": { "en": "...template text...", "bn": "...template text..." },
  "fallback_used": false,
  "policy_version": "fusion-v1",
  "computed_at": "2025-12-01T18:00:00Z"
}
```

Rules: every number in `explanation` must also appear in `evidence`. Use only the soft wording "suspected", "needs verification" and "unusual pattern". Never write "theft", "illegal" or "confirmed leak".

## 10. Test cases

Each row below becomes a JUnit test. The first group passed in the Python prototype on the real Data\_Pack. The Java port must give the same results, and the second group still needs to be checked once fusion and ranking exist.

**Passed in prototype (temporal module, seed 42):**

| Case | Data | Got | Label |
| --- | --- | --- | --- |
| Leak onset | GUL-014, 1 Dec | suspected\_leak (nf +17%, z 6.3) | physical\_leak\_onset |
| Early warning | GUL-014, 29–30 Nov | unusual\_pattern | (none) |
| Leak | MDP-007, 30 Nov – 2 Dec | suspected\_leak (nf +51–59%) | physical\_leak\_onset |
| Heat | MDP-007, 29 Nov | demand\_surge | heat\_demand\_surge |
| Leak + heat (D) | MDP-007, 3 Dec | suspected\_leak + demand\_surge | heat\_demand\_surge (leak ongoing) |
| Billing | DHN-003, 30 Nov | billing\_artifact (AL −129) | billing\_batch\_artifact |
| Billing (A) | JTR-002, 2 Dec | billing\_artifact (AL −150) | billing\_batch\_artifact |
| Holdout leak | BRD-005, 2 Dec | suspected\_leak\_nf\_only (nf +68%) | physical\_leak\_onset |
| Holdout negative | UTT-011, 2 Dec | normal | ok |
| All other DMA-days | 10 rows | normal | (none) |

**Passed in prototype (reports module):**

- Scenario B: 10 reports → **2 distinct themes** ("no water": 8 reports; "low pressure": 2 reports). 4 links came from `duplicate_of`, 4 found by similarity, including the English ↔ Bangla pair.
- RPT-B-0005/7/9 (no `dma_id_hint`) resolved to DHN-003 through the gazetteer.
- Language fixed: RPT-1010 and RPT-1020 `en` → `banglish`; RPT-1003 `mixed` → `bn`.
- RPT-1002 (English) linked to RPT-1001 (Bangla) by similarity 0.63.

**To verify once fusion and ranking are built:**

- [ ] Scenario B: DHN-003 → `report_driven_suspicion`, review\_required, confidence ≤ 0.6, action = verification, no excavation
- [ ] Scenario C: GUL-014 and MDP-007 confidence drops (stale / offline), DHN-003 unchanged; `rank_basis_as_of` set; values keep their original timestamps
- [ ] Scenario A: JTR-002 → `data_artifact`, low priority, meter review
- [ ] Scenario D: MDP-007 → `suspected_leak_with_demand`, both causes in evidence
- [ ] Scenario E: after closure + normalised metrics, GUL-014 → normal or unusual, drops in rank
- [ ] Baseline: GUL-014 and MDP-007 in the top two; CREW-N1 suggested for at most 2 items
- [ ] Role disabled (each of the three): ranking still produced, caveat shows the gap, confidence lower
- [ ] Fusion forced to throw: fallback ranker used, all review\_required
- [ ] B + C replayed together on one baseline: both behaviours hold
- [ ] `ground_truth_tag` never read by any module (grep test)

## 11. Build order for the coding agent

Give the agent this spec and one stage at a time. Each stage ends with passing tests before the next one starts. Stages 1–6 are the critical path for Scenarios B and C.

1. **Contracts** — records and interfaces from section 2, plus the output DTO from section 9. Add an in-memory `DataSnapshot` builder that loads the Data\_Pack CSVs directly for tests, so you don't wait for the backend.
2. **Clock + history generator** — section 3. Test: 28 rows per DMA, `is_synthetic`, the night-flow guard, identical output with the same seed, originals untouched.
3. **Temporal module** — section 4. Test: every row of the first table in section 10.
4. **Reports module** — section 6. Test: the Scenario B and language results in section 10.
5. **Hydraulic module + impact + urgency** — section 5. Test: Scenario C statuses (GUL-014 DEGRADED, MDP-007 UNAVAILABLE, DHN-003 OK).
6. **Fusion + ranking + crew matcher + fallback** — sections 7–8. Test: the checklist in section 10.
7. **Orchestrator + toggles + log events** — wire it to the backend's after-ingest event; role-disable test.
8. **Explanation templates (EN + BN)** — filled only from evidence; test that every number in the text exists in the evidence.
9. **Stretch only:** isolation forest or random forest as a second opinion inside Temporal (library to be confirmed).

**Rules for the agent:**

- Never stage, commit or push. Suggest a commit message at the end of each stage instead.
- Add no dependency that this spec doesn't name without asking first. Plain Java is preferred; Apache Commons Math only if it really saves time.
- Never read `ground_truth_tag` outside tests.
- No system time anywhere: always `SimulatedClock`.
- Keep thresholds and weights in one config class (`IntelligenceProperties`) so they can be tuned without code changes.
- Use soft wording only (section 9).

**Open decisions (yours or the team's):**

- [ ] Priority weights and whether GUL-014 or MDP-007 should rank first on the baseline
- [ ] Clock defaults per scenario (section 3)
- [ ] Java and Spring Boot versions; allow Apache Commons Math or not
- [ ] Stretch model in or out
- [ ] Who on the backend side emits the after-ingest event and persists the ranking snapshot
