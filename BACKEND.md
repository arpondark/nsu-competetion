# Backend spec: Water Loss Command Platform (Spring Boot)

The complete backend spec for the coding agent, in one file. It merges the intelligence engine spec with ingest, database, API, case workflow, explanations, observability, deployment and load test.
The frontend lives in `FRONTEND.md`; the contract between the two is section 13 (REST API) and section 12 (`DmaAssessment`).

Status markers used below:
- **Decided**: chosen by the team.
- **Proposed**: a recommendation; ask before adding it.
- **NOT VERIFIED**: check before relying on it.
- **Prototype-verified**: the logic was run in Python on the real Data_Pack and matched every labelled case. The Java port must give the same results.

---

## 0. Contents

1. Goals and non-goals
2. Stack and dependencies
3. Project layout
4. Configuration and secrets
5. Database schema
6. Simulated clock
7. Ingest: parsing, validation, rejects
8. Scenario replay, upload, reset
9. History generator
10. Intelligence: three modules + impact + urgency
11. Fusion and ranking
12. Output contract (`DmaAssessment`)
13. REST API
14. Case workflow
15. Explanations and DeepSeek
16. Observability
17. Resilience demos
18. Deployment (Docker Compose)
19. Load test
20. Tests
21. Build order and agent rules
22. Open decisions

---

## 1. Goals and non-goals

The backend loads the Data_Pack, cleans and stores it, and runs four intelligence steps after every ingest: temporal, hydraulic, reports, then fusion + ranking. It serves a ranked queue with evidence, runs the human case workflow, and stays observable and honest when data or modules fail.

**Must (rubric):** ≥2 source types ingested with schema validation and logged rejects; scenarios B and C replay correctly; extended history labelled; ≥3 intelligence roles that all affect rank; fusion with confidence and `review_required`; case workflow with audit; per-DMA degraded mode; fallback ranker; health, logs and metrics; a reproducible `docker compose up`; load-test results.

**Must not:** dispatch crews or change anything automatically; claim theft or illegal use; show high confidence on stale data; read `ground_truth_tag` outside tests; hard-code secrets; log personal data.

**Out of scope:** authentication (role is a request header, section 13), Redis, PostGIS, vector DB/RAG, Kafka, Kubernetes, a Python service.

---

## 2. Stack and dependencies

| Item | Choice | Status |
|---|---|---|
| Language / framework | Java + Spring Boot (Web, Actuator, Validation, JDBC) | Decided; versions open (section 22) |
| Database | PostgreSQL | Proposed (alternative: H2) |
| DB access | `JdbcTemplate` + `schema.sql` via `spring.sql.init` (no Flyway) | Proposed |
| CSV parsing | Apache Commons CSV | Proposed |
| JSON Schema validation | networknt `json-schema-validator` | Proposed; NOT VERIFIED for your Spring version |
| Stats helpers | Plain Java (median, MAD, CUSUM are ~10 lines each) | Decided; Apache Commons Math only if asked |
| HTTP client for DeepSeek | Spring `RestClient` (built in) | Proposed |
| Logs → Loki | JSON console logs + Loki Logback appender (loki4j) | Proposed; NOT VERIFIED (alternative: Grafana Alloy reading container logs) |
| Metrics | Actuator + Micrometer Prometheus registry | Proposed |
| Load test | k6 | Proposed (alternative: JMeter) |
| Optional ML (stretch) | Smile (isolation forest / random forest) | Optional; check version and licence first |

Rule: anything not marked **Decided** needs a yes before the agent adds it.

---

## 3. Project layout

```
backend/src/main/java/com/neurahack/
  NeuraHackApplication.java
  config/          AppProperties, IntelligenceProperties, ClockConfig, WebConfig
  common/          ApiError, GlobalExceptionHandler, LogEvents (structured log helper)
  data/            JDBC repositories, one per table (section 5)
  ingest/
    parse/         CsvReader, JsonReader, RowMapper per entity
    validate/      SchemaValidator, CustomChecks, RejectReason
    normalize/     FlagSplitter, NullFixer, TimeParser
    load/          SampleLoader (startup), FileIngestService (one file, any source)
    scenario/      ScenarioReplayService, ScenarioDefinitions (A–E), ResetService
    api/           IngestController
  history/         HistoryGenerator
  clock/           SimulatedClock
  intelligence/
    data/          DataSnapshot, SnapshotLoader
    role/          IntelligenceRole, RoleResult, RoleStatus, Evidence
    role/temporal/   TemporalRole, RobustStats
    role/hydraulic/  HydraulicRole
    role/reports/    ReportsRole, TextNormalizer, DmaResolver, Deduplicator
    score/         ImpactScorer, UrgencyScorer
    fusion/        FusionEngine, DecisionTable, ConfidenceCalculator
    ranking/       RankingEngine, CrewMatcher, FallbackRanker
    explain/       ExplanationTemplates (EN + BN)
    orchestrator/  IntelligenceOrchestrator, RoleToggles, LatestRankingCache
  cases/           CaseService, CaseStateMachine, AuditService, AuditCsvExporter, CaseController
  explain/         DeepSeekClient, NumberGuard, ExplanationService, ExplanationController
  api/             PrioritiesController, DmaController, SystemController, AdminController
  observability/   RoleHealthIndicator, IntelligenceHealthIndicator, metrics registration
backend/src/main/resources/
  application.yml, schema.sql, logback-spring.xml
  schemas/         copies of Data_Pack/schemas/*.json (classpath)
backend/src/test/java/...   section 20
```

The Data_Pack is **not** copied into the jar. It is mounted read-only at `/data` and its path comes from config.

---

## 4. Configuration and secrets

`application.yml` reads from environment variables; `.env` is not committed, `.env.example` is.

| Variable | Example | Purpose |
|---|---|---|
| `DB_URL`, `DB_USER`, `DB_PASSWORD` | `jdbc:postgresql://postgres:5432/neura` | database |
| `DATA_PACK_DIR` | `/data` | mounted Data_Pack |
| `SIM_CLOCK_DEFAULT` | `2025-12-01T18:00:00Z` | starting simulated time |
| `HISTORY_SEED` | `42` | generator seed |
| `DEEPSEEK_API_KEY` | (empty = LLM off) | explanation rewording |
| `DEEPSEEK_BASE_URL`, `DEEPSEEK_MODEL` | NOT VERIFIED, check DeepSeek docs | |
| `DEEPSEEK_TIMEOUT_MS` | `5000` | |
| `LOKI_URL` | `http://loki:3100` | log shipping |
| `UPLOAD_MAX_BYTES` | `5242880` | 5 MB per file |

All thresholds and weights from sections 10–11 live in `IntelligenceProperties` (`intelligence.*` in YAML), so they can be tuned without code changes.

---

## 5. Database schema (PostgreSQL)

`schema.sql`, run at startup. Every data table has `source` (`sample` | `generated` | `scenario_a`…`scenario_e` | `upload`) so reset and audits are easy.

```sql
create table dma (
  dma_id text primary key, name text not null, zone_code text not null,
  centroid_lat double precision, centroid_lon double precision,
  population_est int, pipe_km_est double precision, parent_dma_id text,
  boundary_geojson jsonb
);

create table dma_metrics (
  dma_id text not null references dma, ts timestamptz not null,
  metered_consumption_kl double precision not null, night_flow_kl_h double precision not null,
  inflow_kl double precision, apparent_loss_kl double precision,          -- computed on ingest
  data_quality_flags text[] not null, ground_truth_tag text,               -- tests only
  is_synthetic boolean not null default false, source text not null,
  ingested_at timestamptz not null default now(),
  primary key (dma_id, ts)
);

create table metric_flag_overlay (            -- Scenario C: flags without values
  dma_id text not null references dma, ts timestamptz not null,
  data_quality_flags text[] not null, source text not null,
  primary key (dma_id, ts)
);

create table feed_status (                    -- Scenario C sensors
  sensor_id text primary key, dma_id text not null references dma,
  feed_status text not null check (feed_status in ('live','stale','offline')),
  last_live_at timestamptz, source text not null
);

create table system_flags (key text primary key, value text not null); -- e.g. global_ingest_status

create table pressure_events (
  event_id text primary key, dma_id text not null references dma,
  ts_start timestamptz not null, ts_end timestamptz,
  severity text not null, pressure_kpa double precision, sensor_id text, feed_status text,
  source text not null
);

create table citizen_reports (
  report_id text primary key, ts timestamptz not null, channel text not null,
  text text not null, language text not null, landmark text, dma_id_hint text,
  lat double precision, lon double precision, duplicate_of text,
  source text not null
);  -- derived fields (resolved DMA, fixed language, theme) are computed by the Reports module, not stored here

create table work_orders (
  wo_id text primary key, dma_id text not null references dma,
  opened_at timestamptz not null, type text not null, status text not null,
  priority_hint text, sla_hours_remaining double precision, assignee_role text,
  closed_at timestamptz, resolution_code text, notes text, source text not null
);

create table critical_sites (site_id text primary key, name text, site_type text,
  dma_id text references dma, lat double precision, lon double precision);

create table crews (crew_id text primary key, crew_name text, crew_type text, assignee_role text,
  shift text, shift_start timestamptz, shift_end timestamptz, status text,
  base_zone_code text, max_jobs_per_shift int);

create table landmark_gazetteer (landmark_id text primary key, landmark text not null,
  aliases text[] not null, dma_id text references dma, lat double precision, lon double precision);

create table ingest_batch (
  batch_id uuid primary key, file_name text not null, entity text not null, source text not null,
  started_at timestamptz not null, accepted int not null, rejected int not null
);

create table ingest_rejects (
  id bigserial primary key, batch_id uuid references ingest_batch, file_name text not null,
  row_number int not null, reason_code text not null, reason_detail text not null,
  raw_row text not null, rejected_at timestamptz not null default now()
);

create table ranking_run (
  run_id uuid primary key, sim_now timestamptz not null, computed_at timestamptz not null,
  policy_version text not null, trigger text not null, fallback_used boolean not null,
  duration_ms int not null
);

create table ranking_item (
  run_id uuid references ranking_run, dma_id text references dma,
  rank int not null, priority_score double precision not null, confidence double precision not null,
  risk_type text not null, review_required boolean not null,
  assessment jsonb not null,                     -- full DmaAssessment (section 12)
  primary key (run_id, dma_id)
);

create table cases (
  case_id text primary key,                      -- e.g. CASE-0001
  dma_id text not null references dma, wo_id text references work_orders,
  status text not null,                          -- section 14
  owner_role text, assigned_crew_id text references crews, sent_to text,
  next_step text, opened_from_run uuid, created_at timestamptz not null, updated_at timestamptz not null,
  closed_at timestamptz, resolution_code text
);

create table case_audit (
  id bigserial primary key, case_id text references cases, wo_id text,
  actor_role text not null, action text not null, from_status text, to_status text,
  note text, sim_time timestamptz not null, wall_time timestamptz not null default now()
);
```

---

## 6. Simulated clock

All Data_Pack times are Nov–Dec 2025, so "now" always comes from `SimulatedClock`, never the system clock. The audit's `wall_time` is the only exception.

- Default `2025-12-01T18:00:00Z` (00:00 Dhaka, 2 Dec).
- `GET /api/v1/admin/clock`, `POST /api/v1/admin/clock {"now": "..."}`.
- Each scenario replay sets a default clock, which `?now=` can override:

| Replay | Clock |
|---|---|
| Startup, B, C | 2025-12-01T18:00:00Z |
| E | 2025-12-01T21:00:00Z (after closure at 20:15) |
| A | 2025-12-02T06:00:00Z |
| D | 2025-12-03T06:00:00Z |

When B and C are replayed together, the clock stays at 18:00Z.

---

## 7. Ingest: parsing, validation, rejects

One pipeline for every file and every source: startup samples, scenario replay and uploads.

**Steps per file**
1. Detect the entity from the file name (or the header columns for uploads): `dma_master`, `dma_metrics` (+ overlays, invalid_ingest, holdout), `citizen_reports`, `work_orders`, `pressure_events`, `critical_sites`, `crews`, `landmark_gazetteer`, `pressure_feed_status` (JSON), `work_order_update` (JSON).
2. Parse with UTF-8 (Bangla text). Each CSV row becomes a JSON object.
3. **Normalise the format only:**
   - `data_quality_flags`: split on `|` into an array.
   - `aliases`: split on `|`.
   - The literal `"null"` and empty strings become JSON null (for example `assignee_role`).
   - Numeric fields: parse as numbers; on failure keep the raw string so the schema rejects it with a clear reason.
   - Timestamps stay as strings until schema validation.
4. **Schema validation** against `schemas/<entity>.schema.json`. Turn on date-time **format** validation explicitly (some validators skip it by default; NOT VERIFIED for the chosen library).
5. **Custom checks** the schemas don't cover:
   - `EMPTY_ID`: `dma_id` (or the entity's id) is an empty string.
   - `UNKNOWN_DMA`: `dma_id` is not in the `dma` table (`dma_master` loads first).
   - `NIGHT_FLOW_ABOVE_AVG_INFLOW`: `night_flow_kl_h ≥ inflow_kl / 24`, when both are present (README rule).
6. **Store** valid rows with upsert on the natural key, so replaying twice is safe. Compute `apparent_loss_kl = inflow_kl - metered_consumption_kl` when inflow is present.
7. **Reject** invalid rows into `ingest_rejects` with `reason_code`, a human `reason_detail`, the row number and the raw row. Log `ingest_row_rejected`.
8. Write the `ingest_batch` summary, then publish `IngestCompletedEvent`. The orchestrator listens and runs the intelligence (section 11).

**Reason codes:** `PARSE_ERROR`, `SCHEMA_REQUIRED`, `SCHEMA_TYPE`, `SCHEMA_MINIMUM`, `SCHEMA_ENUM`, `SCHEMA_FORMAT`, `EMPTY_ID`, `UNKNOWN_DMA`, `NIGHT_FLOW_ABOVE_AVG_INFLOW`, `UNKNOWN_ENTITY`.

**Expected for `samples/invalid_ingest.csv` (6 rows, 0 accepted):**

| Row | Value | Reason |
|---|---|---|
| 1 | consumption −50 | `SCHEMA_MINIMUM` |
| 2 | `not-a-timestamp` | `SCHEMA_FORMAT` |
| 3 | `DMA-XXX-999` | `UNKNOWN_DMA` |
| 4 | flag `unknown_flag` | `SCHEMA_ENUM` |
| 5 | consumption `abc` | `SCHEMA_TYPE` |
| 6 | empty `dma_id` | `EMPTY_ID` |

**Startup load order:** `dma_master` → `landmark_gazetteer` → `critical_sites` → `crews` → `dma_metrics` → `pressure_events` → `work_orders` → `citizen_reports` → boundaries geojson (into `dma.boundary_geojson`) → history generator (section 9) → seed cases (section 14) → first intelligence run.
`invalid_ingest.csv` and `holdout_injection.csv` are **not** loaded at startup: the first is run from the Data screen or a test, the second only in tests.

**Ingest does no meaning work.** Language correction, DMA resolution and duplicate detection are the Reports module's job (section 10.3), so nobody builds them twice.

---

## 8. Scenario replay, upload, reset

`ScenarioReplayService.replay(id)` ingests the files below through section 7, sets the clock (section 6), then triggers a run.

| ID | Files | Special handling |
|---|---|---|
| A | `dma_metrics_overlay.csv` | normal metric rows (source `scenario_a`) |
| B | `citizen_reports_burst.csv`, `dma_metrics_overlay.csv` | reports + one intraday metric row (18:00Z, same night flow) |
| C | `pressure_feed_status.json` | upsert `feed_status` per sensor; `dma_metric_overlay` items go to `metric_flag_overlay` (flags only, **no** new metric rows; last readings keep their original timestamps); `global_ingest_status` goes to `system_flags` |
| D | `dma_metrics_overlay.csv` | normal metric rows |
| E | `work_order_update.json`, `dma_metrics_normalize.csv` | merge into the existing work order by `wo_id`: update status, `closed_at`, `resolution_code`, `notes`; **keep** `assignee_role`; write `case_audit` rows for each change (actor `system`); close the linked case; then ingest the metric row |

Scenarios stack: replay B then C (or C then B) on the same baseline and both effects hold.

**Upload:** `POST /api/v1/ingest/upload` (multipart, several files). Each file goes through section 7 with source `upload`. Limits: `UPLOAD_MAX_BYTES` per file; extensions `.csv` and `.json` only; any other file is rejected as `UNKNOWN_ENTITY`.

**Reset:** `POST /api/v1/ingest/reset` empties every data table, cases, rankings and overlays, then reruns the full startup load. The seed makes the generated history identical every time. Rejects are kept (they're the evidence log). This is the most reliable way back to baseline.

---

## 9. History generator

Runs once per startup or reset, after the sample metrics are loaded. **Prototype-verified** parameters:

- For each DMA, take its **first real row** as the healthy centre: consumption `c0`, night flow `nf0`, loss `L0 = inflow - consumption`.
- Generate the **28 days before** that row (GUL/DHN/MDP: 31 Oct – 27 Nov; the other five: 3 Nov – 30 Nov).
- Per day:
  - `c = c0 × weekly × N(1, 0.015)`; weekly = 0.97 on Friday/Saturday (Bangladesh weekend), else 1.0
  - `loss = L0 × N(1, 0.05)`
  - `inflow = c + loss`
  - `nf = nf0 × N(1, 0.02)`
- Guard: `nf < inflow / 24`; regenerate the day if not.
- `data_quality_flags = {ok}`, `is_synthetic = true`, `source = generated`, `ground_truth_tag = null`.
- `java.util.Random(HISTORY_SEED)` with a fixed DMA iteration order (sorted by `dma_id`), so output is identical every run. The Java numbers will not match Python's exactly, but the classifications must.
- Original rows are never changed.

**Data note text:** "Baselines are synthetic, centred on each DMA's first observed day with 1.5–5% noise; z-scores therefore depend on this assumed noise level."

---

## 10. Intelligence: three modules + impact + urgency

### 10.0 Shared contracts

```java
public interface IntelligenceRole {
    String name();                                   // temporal | hydraulic | reports
    RoleResult evaluate(String dmaId, EvalContext ctx);
}
public record EvalContext(Instant now, DataSnapshot data, String policyVersion) {}
public enum RoleStatus { OK, DEGRADED, UNAVAILABLE }
public record RoleResult(String role, RoleStatus status, Double score /*0-100, null if UNAVAILABLE*/,
                         String pattern, List<Evidence> evidence,
                         Map<String, Object> details, String version) {}
public record Evidence(String code, String text, String metric, Double value, Double baseline,
                       Double changePct, String unit, List<String> sourceIds, Instant observedAt) {}
```

`DataSnapshot` is an immutable in-memory copy of every table needed for one run, filtered to `ts ≤ now`. `SnapshotLoader` builds it once per run. Modules never touch the database, so they unit-test against CSV fixtures.

### 10.1 Temporal anomaly (Prototype-verified)

**Inputs**
- Current row = the latest `dma_metrics` row with `ts ≤ now`. An intraday row such as Scenario B's 18:00 one counts as that day.
- Effective flags = row flags ∪ `metric_flag_overlay` flags with `ts ≤ now`.
- Baseline = the 28 rows before the current row, **excluding** rows flagged `billing_batch`, `stale` or `estimated`, and rows a previous run classified as `suspected_leak` (so a long leak never becomes the new normal).

**Formulas**
- `AL = inflow - consumption`.
- Robust z: `z = (x - median) / s`, where `s = max(1.4826 × MAD, 0.02 × |median|, 0.5)`.
- `nf_change_pct = (nf / median_nf - 1) × 100`.
- Day-over-day: `dc` = % change in consumption vs the previous row; `di` = % change in inflow.

**Patterns (checked in order)**

| Pattern | Rule |
|---|---|
| `billing_artifact` | flag `billing_batch`, or (AL < 0 and consumption > 1.1 × previous) |
| `suspected_leak` | nf_z ≥ 3 and nf_change ≥ 10% **and** AL_z ≥ 3 |
| `suspected_leak_nf_only` | nf_z ≥ 3 and nf_change ≥ 10%, AL not confirming |
| `unusual_pattern` | nf_z ≥ 3 or AL_z ≥ 3 without the leak conditions |
| `+ demand_surge` (added to any of the above) | dc ≥ 5% and di ≥ 0.8 × dc |
| `normal` | none of the above |

**Score (0–100)**
- `strength = min(100, 12 × max(nf_z, 0))`; `volume = min(100, max(AL - median_AL, 0) / 1.5)`.
- `suspected_leak`: 0.5 × strength + 0.5 × volume.
- `suspected_leak_nf_only`: the same × 0.8.
- `unusual_pattern`: `min(50, 20 + 5 × max(nf_z, AL_z))`.
- `demand_surge` alone: 20. `billing_artifact`: 0 (suppressed; the raw numbers stay in evidence). `normal`: `min(15, 5 × max(nf_z, 0))`.

**Status:** `DEGRADED` if the effective flags include `stale` or `estimated`; `UNAVAILABLE` if there are fewer than 7 baseline rows.

**Evidence:** night flow vs baseline (value, median, %, z); loss vs baseline; CUSUM run length (optional); surge figures; flags; source row timestamps; `alternatives_considered` with why each was ruled out.

### 10.2 Hydraulic stress (NOT VERIFIED; tune in validation)

The pack has no pressure time series (3 events, one value each), so this is a rule score, not regression.

- Base from the worst event that is open or ended within 48 h: high 85, medium 60, low 30; no event 10.
- Open event lasting > 3 h: +10.
- Ended event: × `0.5^(hours_since_end / 24)`.
- Cap at 100.

| Feed (from `feed_status`, else the event's `feed_status`) | Status | Sensor reliability | Score |
|---|---|---|---|
| live | OK | 1.0 | computed |
| stale | DEGRADED | 0.6 | computed from last known events |
| offline | UNAVAILABLE | 0.0 | null |

Evidence: event id, severity, kPa, start/end, hours open, feed status and `last_live_at`.

### 10.3 Citizen reports NLP (dedup Prototype-verified; score NOT VERIFIED)

**`TextNormalizer`**
1. Lowercase; Bangla digits ০–৯ → 0–9.
2. Replace every gazetteer alias (longest first, case-insensitive) with its landmark token, e.g. `ধানমন্ডি ২৭` / `Dhanmondi 27` / `dhanmondi` → `lm-002`. Remember which landmarks matched.
3. Tokenise letters and digits, keeping the Bangla block U+0980–U+09FF. Drop tokens made only of Bangla vowel signs (left over after alias removal).
4. Map keywords to shared concepts:
   - পানি / পানির / pani / water → `water`
   - নেই / না / nai / no / dry → `none`
   - চাপ / chap / pressure → `pressure`
   - কম / kom / low / trickle → `low`
   - একদম / খুব → `very`
5. Drop stop words (e, a, the, in, near, line, wasa, help, এ) and landmark tokens before comparing.

**`DmaResolver`**, in order:
1. `dma_id_hint`, if it exists in the master list.
2. Exactly one DMA among the matched landmarks (text + `landmark` field).
3. Nearest centroid within 1.5 km, if lat/lon is present.
4. Otherwise `needs_review`.

A bare "Mirpur" / মিরপুর (two DMAs) is always `needs_review`.

**Language fix:** more Bangla letters than Latin → `bn`; Latin with Banglish markers (e, pani, kom, nai, matro, ase, na) → `banglish`; otherwise `en`. Keep the original label too.

**`Deduplicator`**
- Sort by time and keep any given `duplicate_of`.
- Otherwise compare with earlier reports in the same DMA within 60 minutes, using cosine similarity on the concept tokens.
- Similarity ≥ 0.6 → duplicate of that report's root.
- A root plus its duplicates is one **theme**.

**Score**
- Theme weight = the max channel weight in the theme + 0.1 × (members − 1), capped at 1.5. Channel weights: call_center, app, ward_booth = 1.0; social = 0.5.
- `complaint_score = min(100, 25 × Σ weights of themes in the last 6 h + 10 × Σ weights of themes from 6–72 h)`.
- Flag `viral_burst` when a theme has ≥ 5 members and ≥ 60% of them are social.
- Status `DEGRADED` if more than half of the DMA's reports are `needs_review`.

### 10.4 Impact and urgency (pure functions, NOT VERIFIED)

- **Impact:** critical sites in the DMA (hospital 35, clinic 30, school 20; summed, capped at 60) + `40 × population / max population`.
- **Urgency:** over work orders that are not closed, take the highest of: SLA hours left ≤ 24 → 100, ≤ 48 → 75, ≤ 72 → 50, else 25; plus `min(20, age_days)`; cap 100. No open work order → 0.
- `illegal_connection_review` / `meter_audit` work orders count toward urgency but are never described as findings.

---

## 11. Fusion and ranking

### 11.1 Orchestrator

Runs on every `IngestCompletedEvent`, on replay or reset, on a clock change, on a role toggle, and on `POST /api/v1/admin/intelligence/run`.

1. Build the `DataSnapshot` for `clock.now()`.
2. For each DMA (sorted), for each role: if disabled → `UNAVAILABLE`; else call it inside try/catch; an exception → `UNAVAILABLE` + `role_failed` log.
3. Impact + urgency.
4. `FusionEngine` → `DmaAssessment`; if it throws → `FallbackRanker`.
5. `RankingEngine` sorts, ranks and matches crews.
6. Persist `ranking_run` + `ranking_item`, then swap `LatestRankingCache` (an `AtomicReference`) so the queue API never waits on the database.
7. If the whole run fails (the snapshot can't load), keep the previous ranking and set the health indicator to DOWN.

Runs are serialised: one at a time; a new trigger during a run queues one rerun.

### 11.2 Decision table (`fusion-v1`, first match wins)

Levels: hydraulic high ≥ 60, medium 30–59; complaint high ≥ 50, medium 25–49.

| # | Temporal | Hydraulic | Complaints | risk_type | recommended_action |
|---|---|---|---|---|---|
| 1 | billing_artifact | any | any | `data_artifact` | Meter and billing data review (no crew) |
| 2 | leak + demand_surge | any | any | `suspected_leak_with_demand` | Acoustic survey – verify before excavation; note demand surge |
| 3 | suspected_leak / _nf_only | any | any | `suspected_leak` | Acoustic survey – verify before excavation |
| 4 | normal / demand_surge | low / unavailable | high | `report_driven_suspicion` | Field verification first; call back reporters; no excavation |
| 5 | normal / unusual | high | any | `pressure_issue` | Pressure survey |
| 6 | unusual_pattern | any | any | `unusual_pattern` | Analyst review of meter data |
| 7 | demand_surge | any | low | `demand_surge` | Monitor; no crew needed |
| 8 | normal | low | low / medium | `normal` | No action |

If temporal is `UNAVAILABLE`, decide from the remaining rows and never output `suspected_leak`.

### 11.3 Confidence (separate from priority)

`confidence = min(0.95, A × F × (0.5 + 0.5 × available_modules / 3))`

- **A (agreement):**
  - Leak types: 0.6, +0.2 if hydraulic ≥ 30, +0.2 if complaint ≥ 25.
  - `report_driven_suspicion`: 0.5.
  - `data_artifact`: 0.8.
  - `normal`: 0.9.
  - Others: 0.7.
- **F (freshness):** the lowest factor that applies — feed live 1.0, stale 0.7, offline 0.5; metric flags `stale`/`estimated` 0.7; no sensor 0.8.
- **Level:** high ≥ 0.75, medium 0.5–0.74, low < 0.5.

**`review_required = true`** if any of these hold: confidence < 0.6; risk_type is `report_driven_suspicion`, `data_artifact` or `unclassified`; a module is UNAVAILABLE; any feed is not live.

Fusion also emits `confidence_reasons`, `caveats`, `alternatives_considered`, `human_decides`, and the template explanation (section 15).

### 11.4 Priority and ranking

Suggested weights from the team plan, not organiser rules:

| Component | Weight |
|---|---|
| Water anomaly | 30% |
| Hydraulic stress | 25% |
| Critical-site impact | 20% |
| Complaints | 15% |
| WO / SLA urgency | 10% |

- If a module is UNAVAILABLE, drop its weight and renormalise the rest (caveat "gap: <role> unavailable").
- `data_artifact`: the anomaly component is 0.
- Sort by priority desc, then confidence desc, then `dma_id`.
- **Crew matcher:** action → crew type (acoustic survey and field verification → `acoustic_survey`; pressure survey → `pressure_survey`; meter review → `meter_audit`). Walk the ranked list and suggest an on-shift, `available` crew of that type until its `max_jobs_per_shift` is used (CREW-N1: 2 on the night of 1 Dec). Otherwise suggest none, with a reason. This never changes rank and never assigns.
- **Frozen rank:** stale or offline feed → `rank_basis_as_of = last_live_at`.
- **`FallbackRanker`:** priority = 0.5 × anomaly + 0.3 × complaint + 0.2 × impact over the available scores; `risk_type = unclassified`; `review_required = true`; `fallback_used = true`; action "Manual review".

---

## 12. Output contract: `DmaAssessment`

The night-flow and loss figures below come from the prototype run. The scores and confidence are illustrative only.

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
  "weights_used": { "water_anomaly": 0.30, "hydraulic": 0.25, "impact": 0.20, "complaint": 0.15, "urgency": 0.10 },
  "roles": {
    "temporal":  { "status": "OK", "pattern": "suspected_leak" },
    "hydraulic": { "status": "DEGRADED", "sensor_reliability": 0.6 },
    "reports":   { "status": "OK", "distinct_themes": 1, "total_reports": 3 }
  },
  "evidence": [
    { "code": "NIGHT_FLOW_UP", "text": "Night flow 21.5 kL/h, +17% vs 28-day median 18.4",
      "metric": "night_flow_kl_h", "value": 21.5, "baseline": 18.4, "change_pct": 17.1, "unit": "kL/h",
      "source_ids": ["dma_metrics:DMA-GUL-014:2025-12-01"], "observed_at": "2025-12-01T00:00:00Z" },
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
  "explanation_template": { "en": "...", "bn": "..." },
  "fallback_used": false,
  "policy_version": "fusion-v1",
  "computed_at": "2025-12-01T18:00:00Z"
}
```

**Wording rule:** use only "suspected", "needs verification" and "unusual pattern". Never write "theft", "illegal", "fraud" or "confirmed leak" (a unit test checks every template and enum label).

---

## 13. REST API

- Base path `/api/v1`.
- JSON in snake_case (configure Jackson globally).
- Errors use one shape: `{"error": {"code": "...", "message": "...", "details": {...}}}`.
- Role header `X-Role: coordinator | crew_lead | nrw_analyst | system` is used for audit `actor_role`. It is not security (out of scope).

| Method | Path | Request | Response |
|---|---|---|---|
| GET | `/priorities` | `?review_only=&risk_type=` | `{run_id, sim_now, computed_at, policy_version, fallback_used, global_ingest_status, items: DmaAssessment[]}` from the in-memory cache. **Load-test path.** |
| GET | `/dmas` | – | `[{dma_id, name, zone_code, centroid, has_boundary}]` |
| GET | `/dmas/{id}` | – | `{dma, latest_assessment, metrics: [{ts, nf, inflow, consumption, apparent_loss, flags, is_synthetic}], pressure_events, reports_with_themes, work_orders, feed_status}` |
| GET | `/cases` | `?status=&dma_id=` | `[Case]` |
| GET | `/cases/{id}` | – | `{case, latest_assessment, audit: [AuditEntry]}` |
| POST | `/cases` | `{dma_id, note}` | create a case from a queue item (409 if an open one exists for the DMA) |
| POST | `/cases/{id}/transition` | `{action, crew_id?, note?, resolution_code?, evidence_reviewed?}` | updated case; 422 on an illegal transition (section 14) |
| GET | `/cases/{id}/explanation` | `?lang=en\|bn` | `{text, kind: "template"\|"llm", numbers_checked: true, generated_at}` |
| GET | `/cases/audit/export` | – | `text/csv` of all audit rows |
| POST | `/ingest/upload` | multipart `files[]` | `[{file_name, entity, accepted, rejected, batch_id}]` |
| POST | `/ingest/scenario/{id}` | `?now=` | `{scenario, files: [...summary], clock, run_id}` |
| POST | `/ingest/reset` | – | `{clock, run_id}` |
| GET | `/ingest/rejects` | `?batch_id=` | `[{file_name, row_number, reason_code, reason_detail, raw_row, rejected_at}]` |
| GET | `/system/status` | – | `{sim_now, global_ingest_status, feeds: [...], roles: {name: {enabled, last_status_counts}}, fallback_used, policy_version, last_run: {run_id, computed_at, duration_ms}, llm: {enabled, last_error}}` |
| GET / POST | `/admin/clock` | `{now}` | current clock; POST triggers a run |
| POST | `/admin/roles/{role}/disable`, `/enable` | – | role toggles (resilience demo); triggers a run |
| POST | `/admin/intelligence/run` | – | `{run_id}` |
| POST | `/admin/fusion/fail-next` | – | forces the next fusion call to throw (fallback demo) |

**Input validation:** Bean Validation on request bodies; ids checked against the database (404 if unknown); upload size and extension limits; reject unknown `action` values.

---

## 14. Case workflow

**Statuses:** `OPEN` → `ASSIGNED` → `ACKNOWLEDGED` → `IN_PROGRESS` → `CLOSED`. `ESCALATED` is reachable from any non-closed status and can go back to `ASSIGNED` or to `CLOSED`.

| Action | From | To | Rules |
|---|---|---|---|
| `assign` | OPEN, ESCALATED | ASSIGNED | `crew_id` required; crew must be on shift and `available`; if the latest assessment has `review_required`, `evidence_reviewed: true` is required (else 422) |
| `acknowledge` | ASSIGNED | ACKNOWLEDGED | by crew_lead |
| `start` | ACKNOWLEDGED | IN_PROGRESS | |
| `escalate` | any except CLOSED | ESCALATED | `note` required |
| `close` | ASSIGNED, ACKNOWLEDGED, IN_PROGRESS, ESCALATED | CLOSED | `resolution_code` required (`leak_repaired`, `no_leak_found`, `data_artifact`, `duplicate`, `other`) |

Every transition writes `case_audit` (actor role, from → to, note, sim time, wall time) and updates `next_step` and `sent_to`. The linked work order's status is updated to match (`assigned`, `in_progress`, `escalated`, `closed`).

**Seed cases at startup:** one case per work order that is not closed, linked by `wo_id`. Map the status `open` → OPEN, `assigned` → ASSIGNED, and set `owner_role` from `assignee_role`. Example: GUL-014 / WO-8831 / `crew_lead_night`. This guarantees a high-priority case with visible ownership from the start.

**Scenario E:** the work order merge (section 8) closes the linked case with actor `system`, writes the WO fields to the audit, and the rerun drops GUL-014 in the queue.

**No auto-dispatch:** the engine only suggests a crew. Only `POST /cases/{id}/transition` with a human role assigns.

---

## 15. Explanations and DeepSeek

1. **Template first.** `ExplanationTemplates` builds EN and BN text only from the assessment's fields (pattern, evidence values, action, caveats, confidence level). This is always available and stored in the assessment.
2. **Optional LLM rewording.** `ExplanationService` runs on `GET /cases/{id}/explanation` (never in the queue path) and caches per `(run_id, dma_id, lang)`. If `DEEPSEEK_API_KEY` is set, it sends the template plus the evidence JSON with the instruction: "Rewrite in plain {English|Bangla}. Use only these facts. Do not add numbers."
3. **`NumberGuard`:** convert Bangla digits to ASCII, extract every number in the LLM text, and require each to appear among the evidence numbers (rounded to 1 decimal). Any mismatch → use the template.
4. **Fallback:** timeout (`DEEPSEEK_TIMEOUT_MS`), HTTP error, empty key or a guard failure → template, with `kind: "template"`. Log `llm_fallback` with the reason, never the prompt or the key.
5. The response always says which kind it is, so the UI can label it.

DeepSeek API details (base URL, model name, OpenAI-compatible format) are NOT VERIFIED. Check the current DeepSeek docs.

---

## 16. Observability

**Logs:** structured JSON to the console, shipped to Loki (section 2). Every line carries `service`, `level`, `event`, `run_id` where relevant, and `sim_now`.

| Event | Fields |
|---|---|
| `ingest_batch_completed` | file, entity, source, accepted, rejected, ms |
| `ingest_row_rejected` | file, row, reason_code (no raw text) |
| `scenario_replayed` / `data_reset` | scenario, clock |
| `intel_run_started` / `intel_run_finished` | run_id, trigger, dma_count, ms, fallback_used |
| `role_result` | dma, role, status, score |
| `role_failed` | dma, role, error_class |
| `fusion_decision` | dma, risk_type, priority, confidence, review_required, policy_version |
| `fallback_used` | dma, reason |
| `case_transition` | case_id, from, to, actor_role |
| `llm_fallback` | reason |
| `http_request` | method, path template, status, ms (from a filter) |

**Never log** report text, coordinates, free-text notes or secrets.

**Health:** `/actuator/health` with custom indicators:
- `db`
- `intelligence`: last run ok and younger than 10 min; DOWN if the last run failed
- `roles`: lists disabled or failing roles as `DEGRADED` details

**Metrics (if Prometheus is approved):** `/actuator/prometheus`, including:
- `ingest_rows_total{entity,result}`
- `intel_run_seconds`
- `role_status{role,status}`
- `fusion_decisions_total{risk_type}`
- `case_transitions_total{action}`
- HTTP latency histograms

**Grafana:** provision Loki (and Prometheus) data sources plus one dashboard in `infra/grafana/`. Panels:
- ingest accepted vs rejected
- rejects by reason
- fusion decisions by risk type
- review_required count
- role status
- case transitions
- queue API p95 latency
- log stream filtered to `event=fusion_decision`

---

## 17. Resilience demos

| Demo | Trigger | Expected |
|---|---|---|
| One role down | `POST /admin/roles/reports/disable` | Queue still served; caveat "gap: reports unavailable"; confidence lower; weights renormalised |
| Fusion fails | `POST /admin/fusion/fail-next`, then run | Fallback ranker; every item `review_required`; `fallback_used: true` |
| Stale / offline feed | Replay C | GUL-014 DEGRADED, MDP-007 UNAVAILABLE hydraulic; confidence down; `rank_basis_as_of` set |
| Invalid ingest | Upload `invalid_ingest.csv` | 6 rejects with reasons; nothing else changes |
| LLM down | Empty key or block the call | Template explanation, labelled |
| DB down | Stop postgres | Queue still served from `LatestRankingCache` (read-only); writes return 503 with a clear message; health DOWN |

---

## 18. Deployment (Docker Compose)

```
repo/
  backend/        Dockerfile (multi-stage: build with Maven/Gradle, run on a JRE image)
  frontend/       see FRONTEND.md
  infra/
    loki/         config
    grafana/      provisioning (datasources, dashboards)
    prometheus/   prometheus.yml (if approved)
  data/Data_Pack/ the organiser's pack, unchanged
  loadtest/       k6 script + results
  docs/           data note, responsible-design note, architecture, BACKEND.md, FRONTEND.md
  docker-compose.yml
  .env.example
  README.md
```

**Services:**
- `postgres`, with a healthcheck
- `backend`: depends on postgres being healthy; mounts `./data/Data_Pack:/data:ro`; healthcheck on `/actuator/health`
- `frontend`
- `loki`, `grafana`
- `prometheus` (optional)

**README must cover:**
- Prerequisites: Docker only.
- `cp .env.example .env`, then `docker compose up --build`.
- How the Data_Pack is loaded (automatically at startup).
- How to confirm health: `curl localhost:8080/actuator/health`, the UI System page, Grafana.
- How to replay B and C.
- How to run the load test.

Test on a clean machine before the demo.

---

## 19. Load test

- **Path:** `GET /api/v1/priorities`, served from the in-memory cache.
- **Tool:** k6 (proposed).
- **Stages:** 10, 25, then 50 virtual users, 60 s each, with a short ramp between.
- **Thresholds:** p95 < 300 ms and errors < 1%. These are targets to report against, not promises.
- **Output:** `loadtest/results.md` with p50/p95/p99 latency, requests/s and error rate per stage, plus machine specs and date.
- **Optional:** a second run while replaying a scenario, to show the queue keeps serving during ingest.

---

## 20. Tests

Unit tests use CSV fixtures through an in-memory `DataSnapshot` builder; integration tests use a Postgres test container or a disposable compose database.

**Ingest**
- [ ] `invalid_ingest.csv` → exactly the 6 reason codes in section 7
- [ ] `"null"` assignee becomes null; flag strings split; Bangla text intact
- [ ] Replaying a scenario twice changes nothing the second time
- [ ] Scenario C writes overlays and feed status, but no new metric rows
- [ ] Scenario E keeps `assignee_role`, writes the audit and closes the case
- [ ] Reset returns identical rankings to a fresh start

**Generator**
- [ ] 28 rows per DMA, `is_synthetic`, night-flow guard, same output with the same seed, originals untouched

**Temporal (Prototype-verified expectations)**

| Case | Expect |
|---|---|
| GUL-014, 1 Dec | suspected_leak (nf ≈ +17%) |
| GUL-014, 29–30 Nov | unusual_pattern |
| MDP-007, 30 Nov – 2 Dec | suspected_leak |
| MDP-007, 29 Nov | demand_surge |
| MDP-007, 3 Dec (D) | suspected_leak + demand_surge |
| DHN-003, 30 Nov | billing_artifact |
| JTR-002, 2 Dec (A) | billing_artifact |
| BRD-005, 2 Dec (holdout) | suspected_leak_nf_only |
| UTT-011, 2 Dec (holdout) | normal |
| all other DMA-days | normal |

**Reports (Prototype-verified expectations)**
- [ ] Scenario B: 10 reports → 2 themes (8 "no water", 2 "low pressure"); B-0005/7/9 resolved to DHN-003; RPT-1002 linked to RPT-1001 (EN ↔ BN)
- [ ] Language: RPT-1010 and RPT-1020 → `banglish`; RPT-1003 → `bn`
- [ ] A bare "Mirpur" → `needs_review`

**Fusion / ranking (to verify)**
- [ ] B: DHN-003 → `report_driven_suspicion`, review_required, confidence ≤ 0.6, verification action
- [ ] C: GUL-014 and MDP-007 confidence drops, DHN-003 unchanged, `rank_basis_as_of` set
- [ ] A: JTR-002 → `data_artifact`; D: MDP-007 → `suspected_leak_with_demand`; E: GUL-014 drops
- [ ] Baseline: GUL-014 and MDP-007 in the top 2; CREW-N1 suggested for at most 2 items
- [ ] Each role disabled: ranking still produced, gap shown; fusion failure → fallback
- [ ] B + C together on one baseline: both behaviours hold

**Safety**
- [ ] No production class reads `ground_truth_tag` (grep test)
- [ ] Banned-word test over templates and labels
- [ ] NumberGuard rejects an LLM text with an invented number, including Bangla digits
- [ ] Assign on a `review_required` case without `evidence_reviewed` → 422

---

## 21. Build order and agent rules

Each stage ends with its tests passing. Stages 1–8 are the critical path for the B and C demos.

1. **Skeleton:** Spring Boot app, config, `schema.sql`, Docker Compose with postgres + backend, `/actuator/health` green.
2. **Ingest core:** CSV/JSON parsing, normalisation, schema validation, custom checks, rejects, startup load. Test with `invalid_ingest.csv`.
3. **Clock + history generator.**
4. **Intelligence contracts + `DataSnapshot`**, with an in-memory fixture builder.
5. **Temporal module.**
6. **Reports module.**
7. **Hydraulic + impact + urgency.**
8. **Fusion + ranking + crew matcher + fallback + orchestrator + cache**, then `GET /priorities`.
9. **Scenario replay A–E + reset + upload endpoints.**
10. **Cases:** state machine, seed cases, transitions, audit, CSV export.
11. **Explanations:** templates, then the DeepSeek client + NumberGuard + fallback.
12. **Observability:** JSON logs → Loki, health indicators, metrics, Grafana provisioning.
13. **Admin + resilience endpoints:** role toggles, fusion fail-next, clock.
14. **Load test + results; README; clean-machine run.**
15. **Stretch only:** isolation forest / random forest as a second opinion inside the temporal module.

**Rules for the coding agent**
- Never stage, commit or push. Suggest a commit message at the end of each stage.
- Add no dependency marked Proposed or Optional without asking first.
- Never read the system clock for business logic: always `SimulatedClock`.
- Never read `ground_truth_tag` outside tests.
- Keep all thresholds and weights in `IntelligenceProperties`.
- Use only the soft wording in section 12.
- Never log report text, coordinates, notes or secrets.
- Keep Data_Pack files unchanged; never write into `/data`.

**Reference:** `temporal_check.py` and `reports_check.py` are the Python prototypes behind the Prototype-verified sections. Port their logic and match their classifications. Don't ship them.

---

## 22. Open decisions

- [ ] Java and Spring Boot versions
- [ ] PostgreSQL or H2
- [ ] Approve the Proposed libraries (Commons CSV, json-schema-validator, loki4j, Micrometer Prometheus, k6)
- [ ] Priority weights, and whether GUL-014 or MDP-007 should rank first on the baseline
- [ ] Clock defaults per scenario (section 6)
- [ ] Whether `illegal_connection_review` appears anywhere in the UI or stays backend-only
- [ ] Stretch ML model in or out
