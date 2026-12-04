# NeuraHack 2026 – Water Loss Command Platform (backend)

This Spring Boot service is the backend of the platform. It loads the Data_Pack, validates and stores
the data, and runs the intelligence engine after every change. It serves a **ranked queue of DMAs**,
each with evidence, a confidence level and a recommended action, and it runs the **human case
workflow** with a full audit trail.

The engine only *recommends*. It never dispatches a crew or changes anything by itself. A person
always confirms.

- Spec this implements: [`../BACKEND.md`](../BACKEND.md) and [`../Intelligence Engine – Implementation Spec (Spring Boot).md`](<../Intelligence Engine – Implementation Spec (Spring Boot).md>)
- Frontend contract: section 13 (REST API) and section 12 (`DmaAssessment`) of BACKEND.md

---

## 1. Quick start

### What you need

| Tool | Version | Why |
|---|---|---|
| JDK | 21 | build and run (`pom.xml` targets Java 21) |
| PostgreSQL | any 15+ | your own, or `docker compose up -d postgres` from the repo root |
| Maven | optional | `mvnw` / `mvnw.cmd` is included |

The Data_Pack must sit next to this folder as `../Data_Pack`, which is already the case in this repo.

### Run it (local development)

```bash
cd NeuraHack2026
cp .env.example .env          # then paste your DeepSeek key into .env (optional)
./mvnw spring-boot:run        # Windows: mvnw.cmd spring-boot:run
```

What happens on start:

1. The app connects to PostgreSQL at `DB_URL` (default `jdbc:postgresql://localhost:5432/nsu`, user/password
   `neura`). To use the Docker database instead, run `docker compose up -d postgres` from the repo root and set
   `DB_URL=jdbc:postgresql://localhost:5433/neura` in `.env`.
2. `schema.sql` creates the tables.
3. The Data_Pack samples are loaded, the 28-day history is generated, and cases are seeded.
4. The first ranking is computed.

The API is at **http://localhost:8080**. Check it with:

```bash
curl localhost:8080/actuator/health          # db, intelligence, roles -> UP
curl localhost:8080/api/v1/priorities        # the ranked queue
```

### Run the whole platform in Docker (no JDK or Node needed)

From the **repo root** (`nsu-competetion/`), the root `docker-compose.yml` starts everything:

```bash
docker compose up --build      # first time / after code changes
docker compose down            # stop; saved data is kept
docker compose down -v         # stop AND delete all saved data
```

| Service | URL / port | Notes |
|---|---|---|
| frontend (`drac`, Next.js) | http://localhost:3000 | proxies `/api/*` to the backend container |
| backend (this app) | http://localhost:8080 | DeepSeek key read from `NeuraHack2026/.env` |
| postgres | localhost:**5433** → 5432 inside | data in the `pgdata` volume |
| Grafana | http://localhost:3030 | dashboards for backend metrics and logs |
| Prometheus | http://localhost:9090 | scrapes backend `/actuator/prometheus` |
| Loki | http://localhost:3100 | backend container logs |

Change host ports with a root `.env` (`POSTGRES_PORT`, `BACKEND_PORT`, `FRONTEND_PORT`, `PROMETHEUS_PORT`; see `../.env.example`).
If you already run `next dev` on 3000, use `FRONTEND_PORT=3001 docker compose up -d`.

**Your data is saved.** Uploads, scenario replays, cases, the audit trail and the simulated clock are
stored in Postgres (the `pgdata` volume). On restart the backend **restores from the database**
instead of reloading the samples. Only `POST /api/v1/ingest/reset` (or `docker compose down -v`) goes
back to the plain Data_Pack. Set `RELOAD_SAMPLES_ON_STARTUP=true` to always start from the samples.

The Data_Pack (`../Data_Pack`) is mounted read-only at `/data` and is never modified. Backend logs
are one JSON object per line (profile `json`), ready for Loki or Grafana Alloy.

The backend does **not** use Spring Boot's Docker Compose integration, so running it from IntelliJ never
starts containers by itself. It works from either the repo root or `NeuraHack2026/`: the Data_Pack
(`../Data_Pack` or `./Data_Pack`) and `.env` (`.env` or `NeuraHack2026/.env`) are found automatically.

### Run the tests

```bash
./mvnw test
```

There are **48 tests**. Most are plain unit tests with no Spring and no database.
`NeuraHack2026ApplicationTests` is the end-to-end test against a real Postgres at `DB_URL`; it is
skipped automatically when no database is reachable. It resets the database, so don't point it at data you want to keep.

---

## 2. Configuration and secrets (`.env`)

Every setting comes from an environment variable or from the **`.env` file** in this folder.
`application.yaml` imports it with `spring.config.import: optional:file:.env[.properties]`.

- `.env` is git-ignored and holds your real key.
- `.env.example` is the committed template.

| Variable | Default | Purpose |
|---|---|---|
| `DEEPSEEK_API_KEY` | *(empty = LLM off)* | DeepSeek key for rewording explanations |
| `DEEPSEEK_BASE_URL` | `https://api.deepseek.com` | |
| `DEEPSEEK_MODEL` | `deepseek-chat` | |
| `DEEPSEEK_TIMEOUT_MS` | `5000` | after this, fall back to the template |
| `DB_URL` / `DB_USER` / `DB_PASSWORD` | `jdbc:postgresql://localhost:5432/nsu`, `neura`, `neura` | your PostgreSQL |
| `DATA_PACK_DIR` | auto: `../Data_Pack` or `./Data_Pack` (`/data` in Docker) | Data_Pack location; it is never modified |
| `SIM_CLOCK_DEFAULT` | `2025-12-01T18:00:00Z` | starting simulated time |
| `HISTORY_SEED` | `42` | seed for the history generator |
| `UPLOAD_MAX_BYTES` | `5242880` | 5 MB per uploaded file |
| `CORS_ORIGINS` | `http://localhost:3000` | the Next.js frontend |

**Why the DeepSeek client is built by hand:** the Spring AI auto-configuration refuses to start when
the key is empty. It is switched off (`spring.ai.model.chat: none`), and `DeepSeekClient` builds the
model **only if a key is present**. With no key the app still runs; explanations are simply
template-only. The key is never logged.

All engine thresholds and weights live in `IntelligenceProperties` under the `intelligence.*` prefix.
You can tune them in `application.yaml` without touching code.

---

## 3. The big picture

```
   Data_Pack files ──► INGEST ──► DataStore (memory) ──► SnapshotLoader ──► INTELLIGENCE ENGINE
   (samples, A–E,      parse,       + PostgreSQL          "what was known    temporal / hydraulic /
    uploads)           validate,    (every change         at sim-now"        reports → impact, urgency
                       reject log   is written)                              → fusion → ranking
                                                                                    │
   REST API  ◄── LatestRanking cache (memory) ◄── persisted ranking_run/item ◄──────┘
   /api/v1        │
                  ├─► Case workflow (cases + case_audit) ── human assigns crews
                  └─► Explanations (template → optional DeepSeek → NumberGuard)
```

Every data change (startup, scenario replay, upload, reset, case transition, clock change, role
toggle) publishes a `DataChangedEvent`. The intelligence service then reruns the whole engine and
swaps in the new ranking.

---

## 4. The parts, and why they are separate

The code is split so that **each part has one job, can be tested alone, and can fail without taking
the others down**. Base package: `com.shazan.NeuraHack2026`.

### 4.1 `intelligence/`: the engine (plain Java, no Spring, no database)

**Why separate:** this is the part that has to be *right*. Keeping it free of Spring and SQL means
every rule runs in a millisecond unit test against the real Data_Pack CSVs. That is how the
prototype's results are checked. The engine never sees `ground_truth_tag` and never reads the system
clock; a test greps the source to enforce both.

| Package | Job |
|---|---|
| `clock/SimulatedClock` | The only source of "now". All data is from Nov–Dec 2025, so system time is never used. |
| `data/` | `Records` (typed rows), `RawData`, `DataSnapshot` (read-only view filtered to `ts ≤ now`), `SnapshotLoader` |
| `history/HistoryGenerator` | 28 synthetic days before each DMA's first real row, seed 42, labelled `is_synthetic`, `source=generated` |
| `role/temporal/` | **Module 1.** Robust z-scores (median/MAD) of night flow and apparent loss vs the DMA's own baseline. Names the pattern: billing artifact, suspected leak, leak with night flow only, unusual pattern, demand surge, normal. Leak days are kept out of later baselines. |
| `role/hydraulic/` | **Module 2.** Rule score over recent pressure events. Feed status drives role status: live = OK, stale = DEGRADED, offline = UNAVAILABLE. |
| `role/reports/` | **Module 3.** Bangla/English/Banglish normalisation, gazetteer DMA resolution (a bare "Mirpur" is never guessed), language fix, dedup by cosine similarity. Scores **distinct** complaints, so a viral social burst can't outweigh the meters. |
| `score/` | `ImpactScorer` (critical sites + population), `UrgencyScorer` (work-order SLA + age) |
| `fusion/` | `DecisionTable` (risk type + action), `ConfidenceCalculator` (agreement × freshness × completeness), `PriorityCalculator` (weighted, renormalised when a module is missing), `FusionEngine` |
| `ranking/` | `RankingEngine` (sort + rank), `CrewMatcher` (suggests an on-shift crew; never changes rank), `FallbackRanker` (used if fusion throws) |
| `explain/` | `ExplanationTemplates` (EN + BN, built **only** from evidence text, so every number is traceable) |
| `orchestrator/` | Runs every role for every DMA inside try/catch, so one failing role marks only itself UNAVAILABLE. `RoleToggles` drives the resilience demos. |
| `api/` | Output DTOs: `DmaAssessment`, `RankedItem` |

**Priority vs confidence:** these are computed separately and never multiplied. An urgent but
uncertain DMA still rises in the queue, and its action becomes "verify first".

### 4.2 `backend/ingest/`: getting data in

**Why separate:** ingest does **format** work only (types, enums, `|` flag lists, `"null"` → null,
rejects). Meaning work (language, DMA resolution, duplicates) belongs to the reports module, so
nobody builds it twice.

- `CsvParser`, `DataPackReader`: parse and validate each entity. A bad row becomes an `IngestReject`
  with a reason code: `PARSE_ERROR`, `SCHEMA_REQUIRED`, `SCHEMA_TYPE`, `SCHEMA_MINIMUM`, `SCHEMA_ENUM`,
  `SCHEMA_FORMAT`, `EMPTY_ID`, `UNKNOWN_DMA`, `NIGHT_FLOW_ABOVE_AVG_INFLOW`, `UNKNOWN_ENTITY`.
- `FileIngestor`: **one pipeline for every file**, whether it comes from startup, replay or upload.
  It detects the entity from the file name or the header, then upserts on the natural key, so
  replaying twice changes nothing.
- `IngestService`: startup load, replay, upload and reset. It writes `ingest_batch` and
  `ingest_rejects`, syncs the DB, seeds cases and triggers a run.

### 4.3 `backend/store/`: the working data set

**Why separate:** the engine needs a consistent, instant copy of everything. `DataStore` holds it in
memory, so a run never waits on the database and the queue still works if Postgres is down. Every
change is also written to Postgres.

- `DataPackLoader`: startup load order: `dma_master` → gazetteer → sites → crews → metrics → pressure
  events → work orders → reports → boundaries → history.
- `ScenarioReplayer`: Scenario A–E plus the holdout self-test. Replays stack until a reset.

### 4.4 `backend/persistence/`: PostgreSQL (`JdbcTemplate` + `schema.sql`)

**Why separate:** SQL in one place, plain repositories, no ORM magic.

| Repository | Tables |
|---|---|
| `DataTablesRepository` | `dma`, `dma_metrics`, `metric_flag_overlay`, `feed_status`, `system_flags`, `pressure_events`, `citizen_reports`, `work_orders`, `critical_sites`, `crews`, `landmark_gazetteer` (each row keeps its `source`) |
| `IngestLogRepository` | `ingest_batch`, `ingest_rejects` (kept across resets: they are the evidence log) |
| `RankingRepository` | `ranking_run`, `ranking_item` (full `DmaAssessment` as `jsonb`) |
| `CaseRepository` | `cases`, `case_audit` |

### 4.5 `backend/intel/`: running the engine

- `IntelligenceService` runs the engine on every `DataChangedEvent`. Runs are serialised.
- It keeps the **latest ranking in memory** (an `AtomicReference`), persists each run, and exposes
  health.
- If the snapshot can't be built, the previous ranking stays published.
- `FailableFusionEngine` lets `POST /admin/fusion/fail-next` force the fallback ranker for the demo.

### 4.6 `backend/cases/`: the human workflow

**Why separate:** recommendations come from the engine; **decisions come from people**. This part
records who decided what, and when.

- Statuses: `OPEN → ASSIGNED → ACKNOWLEDGED → IN_PROGRESS → CLOSED`. `ESCALATED` is reachable from
  any open status.
- Rules:
  - `assign` needs an on-shift, available crew.
  - If the assessment is `review_required`, `assign` also needs `evidence_reviewed: true`; otherwise
    it returns 422.
  - `acknowledge` is done by `crew_lead`.
  - `escalate` needs a note.
  - `close` needs a resolution code.
- Every transition writes `case_audit` with the actor (from the `X-Role` header), sim time and wall
  time. The linked work order follows the case.
- At startup, one case is seeded per open work order. Scenario E closes GUL-014's case as `system`.

### 4.7 `backend/explain/`: explanations and DeepSeek

1. The **template** text (EN + BN) is always there.
2. If `DEEPSEEK_API_KEY` is set, DeepSeek may reword it. This runs only on the explanation endpoint,
   never on the queue path, and results are cached per run, DMA and language.
3. **`NumberGuard`** rejects any LLM text that contains a number not found in the evidence (Bangla
   digits included) or a banned word (theft, illegal, fraud, confirmed leak). On rejection, a
   timeout or an error, the template is used.
4. The response always says `kind: "template" | "llm"`.

### 4.8 `backend/common/`, `backend/observability/`, `backend/api/`

- One error shape everywhere: `{"error": {"code", "message", "details"}}`. A database outage
  returns **503** while the queue keeps serving from memory.
- Logs are structured key/value lines (JSON with profile `json`): `intel_run_started/finished`,
  `role_failed`, `fusion_decision`, `fallback_used`, `ingest_batch_completed`, `ingest_row_rejected`,
  `scenario_replayed`, `data_reset`, `case_transition`, `llm_fallback`, `http_request`.
  **No report text, coordinates, notes or secrets are logged.**
- `/actuator/health` covers `db`, `intelligence` (last run OK?) and `roles` (disabled or degraded
  roles).
- `/actuator/metrics` covers `intel_run_seconds`, `fusion_decisions_total{risk_type}`,
  `role_status_total`, `ingest_rows_total{entity,result}` and `case_transitions_total{action}`.
- `/actuator/prometheus` exposes these application metrics plus HTTP request counters and latency
  histograms for Prometheus scraping. Grafana's **Spring Boot Observability** dashboard shows the
  request metrics from Prometheus and backend logs from Loki.

---

## 5. REST API (`/api/v1`, JSON in snake_case)

`X-Role: coordinator | crew_lead | nrw_analyst | system` names the actor in the audit. It defaults to
`coordinator` and is **not** security; authentication is out of scope.

| Method | Path | What it does |
|---|---|---|
| GET | `/priorities?review_only=&risk_type=` | Ranked queue (`items: DmaAssessment[]`), from memory. **Load-test path.** |
| GET | `/dmas` | DMA list with centroid and `has_boundary` |
| GET | `/dmas/{id}` | DMA detail: latest assessment, metrics (synthetic flagged), events, feeds, work orders, reports with themes |
| GET | `/dmas/{id}/explanation?lang=en\|bn` | Explanation for a DMA |
| GET | `/cases?status=&dma_id=` | Case list |
| GET | `/cases/{id}` | Case + latest assessment + audit |
| POST | `/cases` | `{"dma_id","note"}`; returns 409 if an open case already exists |
| POST | `/cases/{id}/transition` | `{"action","crew_id","note","resolution_code","evidence_reviewed"}` |
| GET | `/cases/{id}/explanation?lang=` | `{text, kind, numbers_checked, template, fallback_reason}` |
| GET | `/cases/audit/export` | CSV of all audit rows |
| GET | `/ingest/scenarios` | Available replay scenarios and their affected DMAs |
| POST | `/ingest/upload` | multipart `files` (`.csv` / `.json`) → per-file accepted/rejected |
| POST | `/ingest/scenario/{a\|b\|c\|d\|e\|holdout}?now=` | Replay a scenario (sets the clock, reruns) |
| POST | `/ingest/reset` | Back to the baseline (rejects kept) |
| GET | `/ingest/rejects?batch_id=` · `/ingest/batches` | Reject log and batch log |
| GET | `/system/status` · `/system/runs` | Clock, feeds, roles, last run, LLM state, counts; run history |
| GET/POST | `/admin/clock` | `{"now": "..."}`; POST reruns |
| POST | `/admin/roles/{role}/disable\|enable` | Role toggles (temporal, hydraulic, reports) |
| POST | `/admin/intelligence/run` | Manual run |
| POST | `/admin/fusion/fail-next` | Next run uses the fallback ranker |

---

## 6. Demo script (copy and paste)

```bash
B=http://localhost:8080/api/v1

curl -s $B/priorities                                   # baseline: GUL-014 and MDP-007 on top
curl -s -X POST $B/ingest/scenario/b                    # report flood -> DHN-003 report_driven_suspicion
curl -s -X POST $B/ingest/scenario/c                    # stale/offline feeds -> confidence drops, rank_basis_as_of set
curl -s "$B/priorities?review_only=true"
curl -s -F "files=@../Data_Pack/samples/invalid_ingest.csv" $B/ingest/upload   # 6 rejects with reasons
curl -s -X POST $B/admin/roles/reports/disable          # queue still served, caveat "gap: reports unavailable"
curl -s -X POST $B/admin/fusion/fail-next && curl -s -X POST $B/admin/intelligence/run   # fallback ranker
curl -s -X POST -H "X-Role: coordinator" -H "Content-Type: application/json" \
     -d '{"action":"assign","crew_id":"CREW-N1","evidence_reviewed":true}' $B/cases/CASE-0001/transition
curl -s "$B/cases/CASE-0001/explanation?lang=bn"
curl -s -X POST $B/ingest/reset                         # back to baseline
```

Scenario default clocks:

| Replay | Clock |
|---|---|
| Startup, B, C | `2025-12-01T18:00Z` |
| A | `2025-12-02T06:00Z` |
| D | `2025-12-03T06:00Z` |
| E | `2025-12-02T00:00Z` (see section 8) |
| holdout | `2025-12-02T06:00Z` |

Override any of them with `?now=`.

---

## 7. Load test

```bash
k6 run loadtest/priorities.js      # 10 → 25 → 50 virtual users, 60 s each; targets p95 < 300 ms, errors < 1%
```

Write the results (p50/p95/p99, req/s, error rate per stage, machine, date) into
`loadtest/results.md`. The test has **not been run yet**.

---

## 8. Results checked, and deviations from the spec

**Verified by tests on the real Data_Pack:**

- All prototype temporal cases match: GUL leak onset (nf +18%, z 6.4; the prototype had +17%,
  z 6.3), early warning, MDP leak/heat/leak+heat, both billing artifacts, holdout BRD-005 nf-only,
  UTT-011 normal, and all other DMA-days normal.
- Reports: Scenario B gives 2 themes (8 "no water", 2 "low pressure"), with 4 links from
  `duplicate_of` and 4 from similarity. B-0005/7/9 resolve to DHN-003, and the language fixes match.
- Fusion checklist A–E, B+C together, each role disabled, forced fusion failure, explanation numbers
  ⊂ evidence, no banned words, and the ground-truth / system-clock grep.
- Ingest: `invalid_ingest.csv` gives exactly the 6 reason codes, replay is idempotent, Scenario C adds
  no metric rows, and Scenario E keeps `assignee_role` and closes the case.

**Deliberate deviations (open decisions for the team):**

1. **Scenario E clock** is `2025-12-02T00:00Z`, not the spec's `21:00Z on 1 Dec`. The normalised
   metric row is stamped 2 Dec 00:00Z, so at 21:00 it isn't visible yet. At 00:00 GUL-014 falls from
   priority ~61 to ~36. Pass `?now=2025-12-01T21:00:00Z` for the spec value.
2. **Baseline order:** GUL-014 (61.6) and MDP-007 (~60) are a near tie, so their order depends on the
   weights. This is an open team decision.
3. **Scenario C side effect:** when MDP-007's hydraulic module goes offline, its weight is
   renormalised as the spec says. Its *priority* rises slightly (its hydraulic score was low), while
   its *confidence* drops to 0.25.
4. **Proposed libraries were not added** (Commons CSV, json-schema-validator, loki4j, Prometheus
   registry, k6 in the build). Validation is hand-written against the schemas, logs are JSON on stdout
   (ship them with Grafana Alloy), and metrics use the built-in `/actuator/metrics`.
5. **Data access:** the engine reads the in-memory `DataStore`, and Postgres mirrors it (every change
   is upserted). On the first start the samples are loaded; on later starts the store is restored from
   Postgres, so uploads and replays survive restarts.
6. Package is `com.shazan.NeuraHack2026.*` (the existing project), not `com.neurahack.*`.
7. The `intelligence` health check is DOWN only when the last run failed; idle time doesn't count.
   The spec's "younger than 10 min" would turn health DOWN whenever nobody changes data.

---

## 9. Folder map

```
NeuraHack2026/
  pom.xml, Dockerfile, .env.example, .env (yours, git-ignored)
  loadtest/priorities.js
  src/main/resources/application.yaml, application-json.yaml, schema.sql
  src/main/java/com/shazan/NeuraHack2026/
    intelligence/   engine (plain Java)       backend/ingest/   parse, validate, reject, pipeline
    backend/store/  in-memory data set        backend/persistence/  JDBC repositories
    backend/intel/  run + cache               backend/cases/    workflow + audit
    backend/explain/ templates → DeepSeek     backend/api/      REST controllers
    backend/common/ errors, events, logging   backend/observability/ health
  src/test/java/... 48 tests (engine, ingest, guard, end-to-end with Postgres)
```
