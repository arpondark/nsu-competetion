# Water Loss & Leak Prioritization Command Platform

A decision-support platform for the operations centre of a city water utility (modelled on WASA in
Bangladesh). It helps control-room and field staff see non-revenue water (NRW) risk per **DMA**
(District Metered Area), combine meter, pressure, work-order and citizen-report signals, decide what to
investigate first when crews are limited, and track each investigation as a case with an owner and an
audit trail.

> **The platform recommends. People decide.** It never dispatches a crew, changes billing, controls
> valves, or says that someone is stealing water. Every alert carries evidence and a statement of
> uncertainty.

This document describes the whole system: what each part does, the rules it follows, and how to run it.
Deeper references:

- [`NeuraHack2026/README.md`](NeuraHack2026/README.md): backend setup, configuration, API and tests
- [`BACKEND.md`](BACKEND.md): backend specification
- [`FRONTEND.md`](FRONTEND.md): operator console specification
- [`Intelligence Engine – Implementation Spec (Spring Boot).md`](Intelligence%20Engine%20%E2%80%93%20Implementation%20Spec%20(Spring%20Boot).md): engine specification
- [`Data_Pack/README.md`](Data_Pack/README.md): data units, conventions and quirks

---

## 1. System at a glance

```mermaid
flowchart LR
    %% ---------- inputs ----------
    subgraph IN["Inputs"]
        DP["Data_Pack<br/>samples · schemas"]
        SC["Scenarios A–E<br/>+ uploaded scenarios (U1, U2…)"]
        UP["File uploads<br/>CSV / JSON / GeoJSON"]
    end

    %% ---------- Spring Boot backend ----------
    subgraph BE["Spring Boot backend (NeuraHack2026/)"]
        direction LR
        ING["Ingest<br/>schema validation<br/>bad rows rejected + logged"]
        STORE[("Working data set<br/>in memory + PostgreSQL<br/>+ 28-day synthetic history")]

        subgraph ENG["Intelligence engine"]
            direction TB
            T["Temporal / NRW role<br/>night-flow baseline, z-score"]
            H["Hydraulic role<br/>pressure events, feed freshness"]
            R["Citizen-reports role<br/>dedup, landmark → DMA, BN/EN"]
            IU["Impact + urgency scorers<br/>critical sites, population, SLA"]
            F{"Fusion policy<br/>conflict handling,<br/>confidence, review_required"}
            FB["Fallback ranker<br/>if fusion fails"]
            RK["Ranked queue<br/>+ crew suggestions<br/>(live crew load)"]
            T --> F
            H --> F
            R --> F
            IU --> F
            F --> RK
            FB -.-> RK
        end

        CASES["Case workflow + audit<br/>assign → acknowledge → start → close / escalate<br/>crew freed on close"]
        EXP["Explanations<br/>template → DeepSeek (optional) → NumberGuard"]
        API["REST API /api/v1<br/>priorities · dmas · cases · crews<br/>ingest · scenarios · system/events"]
        ACT["Activity log<br/>live event feed"]
    end

    %% ---------- people ----------
    subgraph UI["Operator console (Next.js, drac/)"]
        Q["Queue · Map · DMA detail"]
        CW["Cases · Crews"]
        RP["Scenario replay · Data & sensors<br/>(live replay / upload log)"]
        SYS["System health"]
    end
    OP(["Coordinator · Crew lead · NRW analyst<br/>people decide, nothing is auto-dispatched"])

    %% ---------- observability ----------
    subgraph OBS["Observability (Docker Compose)"]
        AL["Alloy<br/>ships container logs"] --> LK[("Loki<br/>logs")]
        PR[("Prometheus<br/>metrics")]
        GF["Grafana :3030<br/>System & Load · Water Loss dashboards"]
        K6["k6 load test<br/>(--profile loadtest)"]
        LK --> GF
        PR --> GF
    end

    DP --> ING
    SC --> ING
    UP --> ING
    ING --> STORE --> ENG
    RK --> API
    CASES <--> API
    EXP <--> API
    CASES -. "crew load" .-> RK
    ACT --> API
    API <--> UI
    UI --- OP

    BE -. "JSON logs" .-> AL
    BE -. "/actuator/prometheus" .-> PR
    K6 -- "HTTP load" --> API
    K6 -. "remote write" .-> PR
```

| Part | Folder | Language | Role |
|---|---|---|---|
| Data pack | `Data_Pack/` | CSV, JSON | Synthetic input data, scenarios and schemas. Never modified. |
| Backend | `NeuraHack2026/` | Java 21, Spring Boot | Ingest, engine, ranking, cases, explanations, API |
| Operator console | `drac/` | TypeScript, Next.js | The screens the staff use |
| Infrastructure | `docker-compose.yml`, `infra/` | Docker, Prometheus, Grafana, Loki | Deploy, health, metrics, logs |
| Load test | `NeuraHack2026/loadtest/` | k6 | Latency and error check on the queue API and console traffic (results in `loadtest/results.md`) |

---

## 2. Who uses it

| User | Needs | Main screens |
|---|---|---|
| Control-room coordinator | Ranked priorities, confidence, assign cases | Queue, Cases |
| Crew / leak-detection lead | Why this site, where, update status | Cases, Crews |
| NRW analyst | Check signals, record false positives | DMA detail, Data, System |

Roles are simplified. The `X-Role` header names the actor in the audit trail. It is **not** a login
system; authentication is out of scope.

---

## 3. Operator console (screens)

| Screen | Route | What it shows |
|---|---|---|
| Queue | `/queue` | Summary cards (monitored DMAs, high-priority count, water-balance discrepancy, open work orders), the ranked investigations table, a map and a details panel |
| DMA detail | `/dma/:id` | Each role's status and score, night flow against the baseline, complaint themes, pressure events, work orders |
| Cases | `/cases`, `/cases/:id` | Owner, crew, next step, status, evidence, caveats, alternatives, what humans decide, explanation (EN/BN), actions, audit timeline |
| Crews | `/crews` | Crew roster, shifts and job limits |
| Scenario replay | `/replay` | Buttons for scenarios A–E, reset baseline, before/after comparison |
| Data | `/data` | Upload CSV/JSON files, accepted vs rejected counts, reject reasons |
| System | `/system` | Feed status, role status, fallback state, policy version, simulated clock, role toggles |
| Map | `/map` | DMAs on a map (optional in the spec) |

### 3.1 Queue table columns

| Column | Meaning | Comes from |
|---|---|---|
| Rank | Position in the queue (1 = most urgent) | Sorted by priority |
| DMA | Area name and id | DMA master list |
| Detected pattern | Plain label, e.g. "Suspected leak", "Reports need verification" | Decision table |
| Priority | 0–100 score | Weighted sum (section 5.3) |
| Confidence | 0–100 % | Agreement × freshness × completeness (section 5.4) |
| Recommended action | Next step, e.g. "Field verification first", "Acoustic survey" | Decision table |
| Data status | Live, stale or offline feeds | Feed status |

### 3.2 Other components

- **Confidence meter:** a bar plus a word (high / medium / low), so colour is never the only signal.
- **Factor breakdown:** the five weighted parts of the priority, so the rank can be explained.
- **Review tag:** "Needs review", with the reason on hover.
- **Crew suggestion:** a suggested on-shift crew, or the reason none fits.
- **Assign dialog:** when a case needs review, the person must tick "I've read the evidence and caveats".
- **Explanation panel:** English and Bangla tabs. Template text is labelled "Template"; AI-reworded text is
  labelled as such.
- **Degraded banner:** shown when feeds are stale or a role is down, naming the affected DMAs.
- **Activity feed:** live list of ingest, replay and engine events.

### 3.3 Console rules

- **Safe wording:** only approved labels (`drac/lib/wording.ts`), e.g. "Suspected leak", "Needs verification",
  "Likely data artifact". Raw enum names are never shown. A build check fails if the UI contains theft,
  illegal, fraud, confirmed leak or culprit.
- **No auto-assignment:** every assignment is a person clicking through the dialog.
- **Stale data is never shown as certain:** the backend's confidence is displayed as sent, with the
  freshness badge and the "rank based on data up to" time.
- **Simulated time:** "now" is the simulated clock from the backend, not the browser clock. Times display
  in Dhaka time (UTC+6); UTC on hover.
- **States:** every data view has loading, empty and error states. If the queue request fails, the last good
  ranking stays on screen with a "stale view" notice (read-only degradation).
- **Accessibility:** keyboard navigation, visible focus, status as words and icons, `lang="bn"` on Bangla text.

---

## 4. Data

### 4.1 Inputs

| Source | Files | Used for |
|---|---|---|
| DMA master | `dma_master.csv`, `dma_boundaries.geojson` | Area list, names, population, map shape |
| Metrics | `dma_metrics.csv` | Night flow, inflow, metered consumption, apparent loss, quality flags |
| Citizen reports | `citizen_reports.csv` | Complaints in Bangla, English or Banglish |
| Work orders | `work_orders.csv` | Open tasks, SLA hours, age |
| Pressure events | `pressure_events.csv`, feed status JSON | Pressure problems and sensor health |
| Critical sites | `critical_sites.csv` | Hospitals, clinics, schools (impact) |
| Crews | `crews.csv` | Shifts, availability, job limits |
| Landmarks | `landmark_gazetteer.csv` | Landmark → DMA mapping for reports without a DMA id |

Units and conventions are in `Data_Pack/README.md`. Key ones:

- All timestamps are UTC (`Z`). Bangladesh time is UTC+6.
- Values are synthetic. Change is measured against **each DMA's own baseline**, not absolute levels.
- `ground_truth_tag` is for offline validation only. The engine never reads it.
- **Apparent loss** = `inflow_kl − metered_consumption_kl`. A `billing_batch` row raises metered
  consumption but not inflow, so apparent loss goes negative. That signature is a billing artifact, not a leak.

### 4.2 Data quirks handled at ingest

- `data_quality_flags` is a string in CSV (pipe-separated tokens such as `stale|estimated`) but an array in the schema.
- Some duplicate reports have `duplicate_of`; others must be found by text and time similarity.
- Language labels are not always right (some Banglish reports are labelled `en`). Some reports lack coordinates
  or a DMA hint.
- A missing `assignee_role` is written as the literal string `null`.
- Scenario C overlays carry flags but no metric values.

### 4.3 Scenario data

Replay files live in `Data_Pack/scenarios/` and are read by the backend (no upload needed).

| ID | Condition | Expected behaviour |
|---|---|---|
| A | Billing-cycle consumption spike (JTR-002) | Separate billing artifact from physical loss; adjust confidence |
| B | Many duplicate reports, stable meters (DHN-003) | Report-driven suspicion; verification first; deduplicate |
| C | Stale / offline pressure feeds (GUL-014 stale, MDP-007 offline) | Degraded mode; keep last known readings with original timestamps; lower confidence |
| D | Heat demand plus a real leak (MDP-007) | Multi-cause explanation |
| E | Work order closed; metrics normalise (GUL-014) | Case closed in the audit trail; ranking refreshes |

Replays stack until **Reset**. Judges may ask for B and C to be replayed together on the same baseline.

### 4.4 Synthetic history

The starter data covers only a few days, too short for a baseline. The engine generates 28 synthetic days
before each DMA's first real row (seed 42), marked `is_synthetic` and `source = generated`. Original rows are
never changed. The UI shows generated points in a different style with a "generated baseline" legend.

### 4.5 Ingest pipeline

1. A file is read and its entity type is detected from the name or header.
2. Each row is validated against the schema. Bad rows are **rejected**, not silently dropped, with a reason code:
   `PARSE_ERROR`, `SCHEMA_REQUIRED`, `SCHEMA_TYPE`, `SCHEMA_MINIMUM`, `SCHEMA_ENUM`, `SCHEMA_FORMAT`,
   `EMPTY_ID`, `UNKNOWN_DMA`, `NIGHT_FLOW_ABOVE_AVG_INFLOW`, `UNKNOWN_ENTITY`.
3. Valid rows are **upserted** on their natural key, so replaying the same file twice changes nothing.
4. The batch is logged (`ingest_batch`, `ingest_rejects`). Reject logs survive a reset.
5. The engine reruns.

Uploads: `.csv` and `.json` only, up to 5 MB per file (`UPLOAD_MAX_BYTES`).

---

## 5. Intelligence engine (the rules)

The engine is plain Java with no database access and no system clock. It sees only data at or before the
simulated "now". For each DMA it runs three roles, the impact and urgency scorers, the fusion policy, and then
ranks all DMAs. **It is rule-based statistics, not a trained machine-learning model.** The thresholds and
weights were set by hand and are marked as not yet validated.

### 5.1 Role 1: Temporal (night-flow and apparent-loss anomaly)

- Baseline: up to 28 prior readings for the same DMA, excluding leak days and flagged rows. At least 7 are needed.
- Robust z-score: `z = (value − median) / scale`, where `scale = 1.4826 × MAD`, with floors (2 % relative, 0.5 absolute).
- Leak signal: night flow z ≥ 3 **and** at least 10 % above the median.
- Billing artifact: billing-batch flag, or negative apparent loss alongside a consumption jump.
- Demand surge: consumption up ≥ 5 % and inflow up ≥ 0.8 × that rise.
- Score: suspected leak = `0.5 × strength + 0.5 × volume`, where `strength = min(100, 12 × z)` and
  `volume = excess apparent loss / 1.5`. Night-flow-only leaks × 0.8. Unusual pattern = `20 + 5 × z`, capped at 50.
- Output: a pattern (billing artifact, suspected leak, night-flow-only anomaly, unusual pattern, demand surge, normal).

### 5.2 Role 2: Hydraulic (pressure stress)

- Each pressure event gets a base score by severity: **high 85, medium 60, low 30**.
- Open event longer than 3 hours: +10.
- Ended event: score halves every 24 hours; events ended more than 48 hours ago are ignored.
- Role score = the highest event score. No recent event = 10.
- Feed status sets the role status: live = OK; stale = DEGRADED; offline = UNAVAILABLE.

### 5.3 Role 3: Reports (citizen complaints)

- Normalise Bangla, English and Banglish text; resolve the DMA from a landmark or text. A bare place name such as
  "Mirpur" is never guessed.
- Group near-identical reports into **themes**: text similarity ≥ 0.6, within 60 minutes, within 1.5 km.
- Each theme's weight: `min(1.5, channel weight + 0.1 × extra members)`. Social channel = 0.5; other channels = 1.0.
- A **viral burst** is flagged when a theme has ≥ 5 members and ≥ 60 % come from social media.
- Score = `min(100, 25 × Σ recent themes + 10 × Σ older themes)`. Recent = within 6 h; older = within 72 h.
- Only **distinct** complaints count, so a copied post cannot outweigh the meters.

### 5.4 Impact and urgency

- **Impact (0–100):** critical sites (hospital 35, clinic 30, school 20, other 0; capped at 60) plus population
  share (40 × DMA population / largest population). Capped at 100.
- **Urgency (0–100):** the best open work order. Tier by SLA hours left: ≤ 24 h → 100, ≤ 48 h → 75,
  ≤ 72 h → 50, later → 25. Plus up to 20 for age in days. Closed work orders are listed but do not score.

### 5.5 Fusion: risk type and action (first matching row wins)

| # | Condition | Risk type | Recommended action |
|---|---|---|---|
| 1 | Billing artifact | Likely data artifact | Meter review |
| 2 | Leak with demand surge | Suspected leak with demand surge | Acoustic test plus demand check |
| 3 | Leak | Suspected leak | Acoustic survey, verify before excavation |
| 4 | No meter signal (or surge only), hydraulics low/unavailable, complaints high | Reports need verification | Field verification first; call back reporters; no excavation |
| 5 | No meter signal or unusual pattern, hydraulics high | Pressure issue | Pressure survey |
| 6 | Unusual pattern | Unusual pattern | Analyst review |
| 7 | Surge only, complaints low | Demand surge | Monitor |
| 8 | Normal, hydraulics low, complaints low/medium | Normal | None |
| 0 | No rule matched | Unclassified | Manual review |

Each DMA also gets a `human_decides` list, e.g. "Whether to excavate after the acoustic result".

### 5.6 Priority (0–100)

`priority = (0.30·anomaly + 0.25·hydraulic + 0.20·impact + 0.15·complaints + 0.10·urgency) ÷ (sum of weights used)`

If a module is unavailable, its component is dropped and the remaining weights are renormalised to 100 %.
Data-artifact DMAs have their anomaly component set to 0. The weights are in `application.yaml` under `intelligence.ranking`.

### 5.7 Confidence (0–1, capped at 0.95)

`confidence = agreement × freshness × completeness`

- **Agreement:** leak types start at 0.6, +0.2 if hydraulics agree, +0.2 if complaints agree. Reports-vs-meters
  conflict = 0.5. Data artifact = 0.8. Normal = 0.9. Other = 0.7.
- **Freshness** (lowest factor applies): stale feed ×0.7; offline ×0.5; no sensor ×0.8; flagged metrics ×0.7.
- **Completeness:** `0.5 + 0.5 × (available modules ÷ 3)`.
- Level: ≥ 0.75 high, ≥ 0.5 medium, otherwise low.

### 5.8 Review flag

`review_required` is set when **any** of these hold:

- confidence < 0.6;
- the risk type is always-review;
- any module is unavailable;
- the pressure feed is stale or offline.

### 5.9 Ranking

1. Sort by priority (highest first); ties by confidence (highest first); then by DMA id.
2. Number the list from 1.
3. Crew matching suggests a crew that is on shift, available and below its job limit. **Crew suggestions never change the rank.**

Priority and confidence are computed separately and never multiplied. An urgent but uncertain DMA still rises in
the queue, and its action becomes "verify first".

### 5.10 Fallback

If fusion throws an error for a DMA, `FallbackRanker` gives a simple score
(0.5 × temporal + 0.3 × complaints + 0.2 × impact), marks the risk type **unclassified**, sets
`review_required`, and adds a caveat. If one role fails, the others still run and the gap is shown as a caveat.

### 5.11 Scenario expectations

Scenario B example (DHN-003, verified on the real data): 10 reports become 2 distinct complaints; the pattern
changes from Normal to "Reports need verification"; confidence falls from 90 % to 50 %; rank moves from 4 to 3;
action = field verification first, no excavation.

---

## 6. Human case workflow

Recommendations come from the engine. **Decisions come from people.**

- **Statuses:** `OPEN → ASSIGNED → ACKNOWLEDGED → IN_PROGRESS → CLOSED`. `ESCALATED` is reachable from any open status.
- **Rules:**
  - Assign needs an on-shift, available crew.
  - If the assessment needs review, assign also needs `evidence_reviewed: true`; otherwise the API returns 422.
  - Acknowledge is for the `crew_lead` role.
  - Escalate needs a note.
  - Close needs a resolution code.
- **Audit:** every transition writes the actor (from `X-Role`), simulated time and wall time. Export: `/cases/audit/export` (CSV).
- **Linked work order** follows the case.
- Startup seeds one case per open work order. Scenario E closes the GUL-014 case as `system`.

---

## 7. Explanations and the DeepSeek API

1. A **template** explanation (English and Bangla) is always produced from the evidence text, so every number traces to data.
2. If `DEEPSEEK_API_KEY` is set, DeepSeek (`deepseek-chat` by default, temperature 0.2) may reword it into plainer
   language. It is called only from the explanation endpoint, never from the queue. Successful results are cached per run,
   DMA and language; failed calls are retried on the next request. The timeout is 15 seconds.
3. **NumberGuard** rejects the reworded text if it contains a number that is not in the evidence (Bangla digits
   converted first), or a banned word (theft, illegal, fraud, confirmed leak). On rejection, timeout or error,
   the template is used.
4. Every response says `kind: "template"` or `"llm"`, plus `fallback_reason` when it fell back.
5. With no key, the system runs fully; explanations are template-only. The key is never logged.

DeepSeek is **not** used for scoring, classification, ranking or crew matching.

---

## 8. Resilience and safe behaviour

| Failure | What the system does |
|---|---|
| Stale or offline pressure feed | Role marked DEGRADED or UNAVAILABLE; confidence lowered; "rank based on data up to…" shown |
| A role fails or is disabled | Others still fuse; the gap is listed as a caveat |
| Fusion fails for a DMA | Fallback ranker, unclassified, always reviewed |
| Invalid ingest rows | Rejected, logged with reason code, not used |
| Low confidence | Review required; assign needs evidence confirmation |
| LLM unavailable, slow or unsafe | Template explanation; fallback reason recorded |
| Database down | Queue keeps serving from memory; API returns 503 for DB-dependent calls; last good ranking stays published |
| Ingest or engine error | Previous ranking stays published |

Hard limits, as required by the brief:

- No proof of illegal use or theft. Only "suspected loss", "needs verification", "unusual pattern".
- No automatic billing or service change. No control of physical valves. No automatic crew dispatch.
- No high-confidence display for stale or missing data.
- No report text, coordinates, notes or secrets in logs.

---

## 9. Observability

- **Health:** `/actuator/health` checks the database, the engine (last run OK?) and role status.
- **Metrics:** `/actuator/prometheus` (scraped by Prometheus). Includes engine run time, fusion decisions by risk type,
  role status counts, ingest rows by result, case transitions, and HTTP latency.
- **Logs:** structured events such as `intel_run_started`, `fusion_decision`, `fallback_used`, `role_failed`,
  `ingest_row_rejected`, `scenario_replayed`, `case_transition`, `llm_fallback`. JSON in the `json` profile, shipped to Loki.
- **Dashboards:** Grafana at port 3030.

---

## 10. Setup

### 10.1 Requirements

- Docker Desktop (for the full stack), **or**
- JDK 21 + PostgreSQL 15+ (backend only), Node/Bun (console only).

### 10.2 Full stack with Docker

```powershell
Copy-Item .env.example .env          # set POSTGRES_DB, POSTGRES_USER, POSTGRES_PASSWORD
docker compose --env-file .env -f docker-compose.yml up --build -d
```

| Service | URL |
|---|---|
| Operator console | http://localhost:3000 |
| Backend API | http://localhost:8080/api/v1/priorities |
| Health | http://localhost:8080/actuator/health |
| Grafana | http://localhost:3030 |
| Prometheus | http://localhost:9090 |
| PostgreSQL | localhost:5433 (inside Docker: 5432) |

Stop: `docker compose --env-file .env -f docker-compose.yml down`. Delete data too: add `-v`.

### 10.3 Backend only (development)

```powershell
cd NeuraHack2026
Copy-Item .env.example .env          # optional: add DEEPSEEK_API_KEY
.\mvnw.cmd spring-boot:run
```

The Data_Pack must sit at `../Data_Pack` (already the case in this repo).

### 10.4 Tests

```powershell
cd NeuraHack2026
.\mvnw.cmd test
```

There are 48 tests. Most are unit tests with no database. The end-to-end test needs a reachable PostgreSQL and
**resets its database**, so do not point it at data you want to keep.

### 10.5 Demo script (API)

```bash
B=http://localhost:8080/api/v1
curl -s $B/priorities                                   # baseline ranking
curl -s -X POST $B/ingest/scenario/b                    # report flood
curl -s -X POST $B/ingest/scenario/c                    # stale / offline feeds
curl -s "$B/priorities?review_only=true"
curl -s -F "files=@../Data_Pack/samples/invalid_ingest.csv" $B/ingest/upload   # 6 rejects
curl -s -X POST $B/admin/roles/reports/disable          # one role down, queue still served
curl -s -X POST $B/admin/roles/reports/enable
curl -s -X POST $B/ingest/reset                         # back to baseline
```

---

## 11. API summary

All paths under `/api/v1`, JSON in snake_case. Actor is set with `X-Role: coordinator | crew_lead | nrw_analyst | system`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/priorities` | Ranked queue (filters: `review_only`, `risk_type`) |
| GET | `/dmas`, `/dmas/{id}` | DMA list and detail |
| GET | `/dmas/{id}/explanation?lang=en\|bn` | Explanation |
| GET / POST | `/cases`, `/cases/{id}` | List, detail, create |
| POST | `/cases/{id}/transition` | Assign, acknowledge, escalate, close |
| GET | `/cases/{id}/explanation` | Case explanation |
| GET | `/cases/audit/export` | Audit CSV |
| GET | `/ingest/scenarios` | Scenario list |
| POST | `/ingest/scenario/{a\|b\|c\|d\|e\|holdout}` | Replay (optional `?now=`) |
| POST | `/ingest/upload` | Upload CSV/JSON files |
| POST | `/ingest/reset` | Reset to baseline |
| GET | `/ingest/rejects`, `/ingest/batches` | Reject and batch logs |
| GET | `/system/status`, `/system/runs` | System state and run history |
| GET / POST | `/admin/clock` | Simulated clock |
| POST | `/admin/roles/{role}/disable\|enable` | Role toggles |
| POST | `/admin/intelligence/run` | Manual run |
| POST | `/admin/fusion/fail-next` | Force fallback on next run |

---

## 12. Compliance with the brief

| Requirement | Where it is met |
|---|---|
| ≥ 2 ingest source types, schema validation, rejects logged | Section 4.5; `invalid_ingest.csv` gives the 6 expected reason codes |
| ≥ 2 risk pattern types with evidence | Section 5.5 (9 risk types, each with evidence) |
| Ranked queue with explicit factors | Sections 3.1, 3.2, 5.6, 5.9 |
| Lower confidence / safe fallback on missing, late or conflicting data | Sections 5.7, 5.8, 5.10, 8 |
| Case workflow: assign → act → resolve/escalate, visible status, audit | Section 6 |
| Operator-facing application | Section 3 (Next.js console) |
| ≥ 3 intelligence roles that all affect rank | Section 5.1–5.3 (temporal, hydraulic, reports) |
| Fusion handles conflict | Section 5.5 (e.g. reports high, night flow normal → verification first) |
| Scenarios B and C replay | Section 4.3 |
| Extended history labelled | Section 4.4 |
| Deploy, observability, resilience demo | Sections 8, 9, 10 |
| Load test | Section 13 |
| Data note and responsible-design note | Sections 4.4, 8; the full data note is still to be written (see 14) |

---

## 13. Load test

Tool: **k6**, run in a container from the Compose file (no local install). Results stream live into
Prometheus and Grafana (**NeuraHack – System & Load** → *Load test (k6)*). Full method and numbers:
[`NeuraHack2026/loadtest/results.md`](NeuraHack2026/loadtest/results.md).

```bash
docker compose --profile loadtest run --rm k6 run loadtest/priorities.js   # documented path: GET /priorities
docker compose --profile loadtest run --rm k6                              # console traffic, PROFILE=load
#   -e PROFILE=smoke | load | stress | spike      -e WRITE=1 adds engine re-runs
```

**Results (4 Dec 2026, full Docker stack on one laptop, baseline data):**

| Test | Load | Requests | Errors | p95 latency | Target |
|---|---|---|---|---|---|
| `GET /api/v1/priorities` (`priorities.js`) | 10 → 25 → 50 users, no pause, 3 min 40 s | 249,005 (1,132 req/s) | **0.00 %** | **54 ms** (median 13 ms) | p95 < 300 ms, errors < 1 % ✅ |
| Console traffic (`platform.js`, load) | 20 → 50 users, 0.5–3 s think time, 5 min 30 s | 17,842 (53 req/s) | **0.00 %** | **4 ms** (all API calls) | p95 < 500 ms, errors < 1 % ✅ |

During both runs the backend JVM peaked at 32 % CPU and 144 MiB heap. At most 1 database connection was
in use and none waited for one. The limit that showed up was Tomcat's 20 worker threads, all busy in the
no-pause test.

## 14. Known limits and open decisions

- **Not a trained ML model.** Weights and thresholds are hand-set and not yet validated against labelled cases.
  The brief allows statistical and rule-based methods, but this should be stated plainly in the demo.
- **Synthetic data.** Baseline history is generated; results are only as good as that assumption.
- **Near tie in the baseline:** GUL-014 (≈ 61.6) and MDP-007 (≈ 60) are close, so their order depends on the weights. This is a team decision.
- **Scenario E clock** defaults to 2025-12-02 00:00Z rather than the brief's 1 Dec 21:00Z. Pass `?now=2025-12-01T21:00:00Z` for the brief's value.
- **Scenario C side effect:** when MDP-007's hydraulic module goes offline, its priority rises slightly while its confidence drops to 0.25.
- **Auth is not implemented.** `X-Role` is a label for the audit trail, not a security control.
- **Proposed libraries not added** (e.g. Commons CSV, json-schema-validator, Micrometer Prometheus registry). Validation is hand-written; metrics use Spring's built-in actuator.
- **Data note** (required deliverable) and **architecture diagram** still need to be written up as separate documents.
- **Frontend vs spec:** the built console adds Crews and Replay screens and may differ from `FRONTEND.md` in places. Check the running app before presenting.

---

## 15. Folder map

```
nsu-competetion/
  SYSTEM_README.md                 this document
  README.md                        project overview (problem, approach, calculations, architecture)
  RUN_GUIDE.md                     Docker quick start
  BACKEND.md, FRONTEND.md          specifications
  Intelligence Engine – Implementation Spec (Spring Boot).md
  docker-compose.yml, .env.example
  Data_Pack/                       schemas/, samples/, scenarios/ (read-only input)
  NeuraHack2026/                   backend (Spring Boot)
    src/main/java/.../intelligence/  engine: roles, scoring, fusion, ranking, explanations
    src/main/java/.../backend/       ingest, store, persistence, intel, cases, explain, api, observability
    src/main/resources/              application.yaml, schema.sql
    src/test/java/...                48 tests
    loadtest/priorities.js
  drac/                            operator console (Next.js)
    app/(console)/                 queue, dma, cases, crews, replay, data, system, map
    app/(marketing)/               landing page
    components/                    shell, queue, case, dma, dashboard, map, ui
    lib/                           api.ts, types.ts, wording.ts
  infra/                           Prometheus, Grafana, Loki configuration
```
