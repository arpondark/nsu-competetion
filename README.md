# Water Loss & Leak Prioritization Command Platform

**NSUCEC NeuraHack 2026, final.** A decision-support platform for the control room of a city water utility
(modelled on Dhaka WASA). It watches every District Metered Area (DMA), fuses meter, pressure, work-order and
citizen-report signals, ranks where to investigate first when crews are limited, and tracks every investigation as
a case that a person owns.

> **The platform recommends. People decide.** It never dispatches a crew, changes billing, controls a valve, or
> says anyone is stealing water. Every alert carries its evidence and says how confident it is.

| I want to… | Go to |
|---|---|
| Run it | [`RUN_GUIDE.md`](RUN_GUIDE.md), or just `docker compose up -d --build`, then open http://localhost:3000 |
| Read every rule in detail | [`SYSTEM_README.md`](SYSTEM_README.md) |
| See the load-test evidence | [`NeuraHack2026/loadtest/results.md`](NeuraHack2026/loadtest/results.md) |
| Read the specs | [`BACKEND.md`](BACKEND.md), [`FRONTEND.md`](FRONTEND.md), [`Intelligence Engine – Implementation Spec`](Intelligence%20Engine%20%E2%80%93%20Implementation%20Spec%20(Spring%20Boot).md) |

---

## Contents

1. [The problem](#1-the-problem)
2. [How we solve it](#2-how-we-solve-it)
3. [Architecture](#3-architecture)
4. [The calculations](#4-the-calculations)
5. [Worked examples from the real data](#5-worked-examples-from-the-real-data)
6. [Human review and the case workflow](#6-human-review-and-the-case-workflow)
7. [Scenarios A–E](#7-scenarios-ae)
8. [Resilience: what happens when things fail](#8-resilience-what-happens-when-things-fail)
9. [Observability and load test](#9-observability-and-load-test)
10. [Operator console](#10-operator-console)
11. [Run it](#11-run-it)
12. [Repository map](#12-repository-map)
13. [Limitations](#13-limitations)

---

## 1. The problem

City utilities lose a large share of the water they produce before it is ever billed. This is **non-revenue
water (NRW)**, caused by leaks, failed joints, metering errors and DMA boundary problems. The control room has to
act on several **imperfect, overlapping signals**:

| Signal | Why it is hard |
|---|---|
| Night-flow drift (minimum overnight flow) | The best physical-loss indicator, but only meaningful against each DMA's own baseline. The starter data has just a few days. |
| Apparent loss (`inflow − metered consumption`) | A billing batch raises consumption but not inflow, so apparent loss goes negative. That is an artifact, not a leak. |
| Pressure events | Sensors go stale or offline. A silent feed must not look like "all clear". |
| Work orders | Some have been open for days with SLAs running out. |
| Citizen reports | Bangla, English and Banglish, often duplicated or viral on social media, sometimes with no DMA. |

On top of that, **crews are limited**: one night crew may be free. The brief asks for a platform that:

- flags **more than one type of risk pattern**, with evidence and a statement of uncertainty;
- reads citizen reports **without mistaking a viral post for the truth**;
- **ranks** what to investigate, taking SLA, critical sites and crew limits into account;
- **fuses** signals that agree and signals that **conflict**, and says how confident it is;
- supports **cases a human owns** (assign, acknowledge, escalate, close, audit);
- **explains** every recommendation with evidence the operator can inspect;
- stays **observable** when ingest or a model fails, and handles modest **load**.

It **must not** prove illegal use, change billing or service automatically, control valves, or **show high
confidence on stale or missing data**.

---

## 2. How we solve it

```mermaid
flowchart LR
    A["1 · Ingest<br/>validate every row,<br/>reject + log bad ones"] --> B["2 · Extend history<br/>28-day synthetic baseline<br/>per DMA (labelled)"]
    B --> C["3 · Three intelligence roles<br/>temporal · hydraulic · reports"]
    C --> D["4 · Fusion policy<br/>risk type · confidence ·<br/>review_required"]
    D --> E["5 · Rank<br/>priority score +<br/>crew suggestion"]
    E --> F["6 · Explain<br/>evidence, caveats,<br/>EN / BN text"]
    F --> G["7 · People act<br/>case: assign → acknowledge<br/>→ start → close / escalate"]
    G -. "case closed, crew freed,<br/>new data" .-> C
```

| Requirement | Our answer |
|---|---|
| Too little history | Generate a 28-day baseline per DMA (seed 42) before its first real row. Generated rows are flagged `is_synthetic`; original rows are never changed. |
| Leak vs billing artifact vs demand | The temporal role uses **robust z-scores** (median and MAD) and explicit signatures: negative apparent loss plus a consumption jump = billing artifact; consumption and inflow rising together = demand surge. |
| Viral or duplicate reports | The reports role merges near-duplicates (text similarity ≥ 0.6, within 60 min, within 1.5 km) into **distinct complaints**, counts social posts at half weight, and flags viral bursts. Only distinct complaints count. |
| Stale or offline sensors | The hydraulic role marks a stale feed as **degraded** and an offline one as **unavailable**. Fusion then lowers confidence and forces human review. |
| Signals that disagree | A dedicated **fusion policy** (decision table) handles conflict. For example, reports high but meters flat → "Reports need verification", agreement 0.5, verification first, no excavation. |
| Limited crews | **Live crew load**: a crew is busy while it holds its maximum number of open cases, and is freed the moment a case closes. Suggestions never overbook a crew and never change the rank. |
| Trust | Every number on screen traces to an evidence line with source IDs. The optional AI wording (DeepSeek) is **number-checked**; if it adds a number or a banned word, the template text is used. |
| People decide | No auto-dispatch. Assigning a flagged case requires ticking "I have read the evidence and caveats". Every action is audited. |

**Is it AI?** The intelligence is **statistical and rule-based** (robust statistics, text similarity, a weighted
multi-criteria ranker, a fusion decision table), which the brief allows. The only language model (DeepSeek)
rewords explanations; it never scores, classifies, ranks or matches crews.

---

## 3. Architecture

```mermaid
flowchart LR
    subgraph IN["Inputs"]
        DP["Data_Pack<br/>samples · schemas"]
        SC["Scenarios A–E<br/>+ uploaded scenarios (U1, U2…)"]
        UP["File uploads<br/>CSV / JSON / GeoJSON"]
    end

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
        CASES["Case workflow + audit<br/>crew freed on close"]
        EXP["Explanations<br/>template → DeepSeek (optional) → NumberGuard"]
        API["REST API /api/v1"]
        ACT["Activity log<br/>live event feed"]
    end

    subgraph UI["Operator console (Next.js, drac/)"]
        Q["Queue · Map · DMA detail"]
        CW["Cases · Crews"]
        RP["Scenario replay · Data & sensors"]
        SYS["System health"]
    end
    OP(["Coordinator · Crew lead · NRW analyst"])

    subgraph OBS["Observability"]
        AL["Alloy"] --> LK[("Loki · logs")]
        PR[("Prometheus · metrics")]
        GF["Grafana :3030"]
        K6["k6 load test"]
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

| Part | Folder | Technology | Responsibility |
|---|---|---|---|
| Data pack | `Data_Pack/` | CSV, JSON, GeoJSON | Organiser data, schemas and scenarios. Read-only. |
| Backend | `NeuraHack2026/` | Java 21, Spring Boot 4.2, PostgreSQL 17 | Ingest, intelligence engine, ranking, cases, crews, explanations, REST API, metrics |
| Operator console | `drac/` | Next.js 16, React 19, TypeScript, MUI, Tailwind | Every screen staff use. Talks only to the backend's `/api/v1`. |
| Infrastructure | `docker-compose.yml`, `infra/` | Docker Compose, Prometheus, Loki, Alloy, Grafana | One-command deploy, health, logs, metrics, dashboards |
| Load test | `NeuraHack2026/loadtest/` | k6 | Latency and error evidence |

**Engine design.** The engine (`intelligence/`) is plain Java with **no database access and no system clock**.
It receives an immutable snapshot of everything visible at the **simulated "now"**, so every ranking can be
reproduced exactly. It runs after every data change (ingest, replay, upload, case transition). The queue API
serves the latest ranking from memory, so it never waits for the database.

---

## 4. The calculations

All weights and thresholds live in `NeuraHack2026/src/main/resources/application.yaml` (`intelligence.*`), with
defaults in `IntelligenceProperties.java`. Policy version: **`fusion-v1`**.

### 4.1 Robust baseline (temporal role)

For night flow and apparent loss, compare today's value with **up to 28 earlier readings of the same DMA**
(at least 7), skipping leak days and flagged rows:

```
z = (value − median) / scale        scale = 1.4826 × MAD   (floors: 2 % of median, 0.5 absolute)
```

Median and MAD (median absolute deviation) are used instead of mean and standard deviation, so one extreme
night cannot distort the baseline.

| Pattern | Rule |
|---|---|
| Suspected leak | night-flow z ≥ 3 **and** night flow ≥ 10 % above its median (apparent loss also up) |
| Night-flow-only anomaly | the night-flow rule holds but apparent loss does not move |
| Billing artifact | `billing_batch` flag, or negative apparent loss together with a consumption jump |
| Demand surge | consumption up ≥ 5 % **and** inflow up ≥ 0.8 × that rise |
| Unusual pattern | z ≥ 3 without the leak shape |

**Temporal score (0–100):**

```
strength = min(100, 12 × z)          volume = min(100, extra apparent loss ÷ 1.5)
suspected leak       = 0.5 × strength + 0.5 × volume
night-flow-only leak = 0.8 × (0.5 × strength + 0.5 × volume)
unusual pattern      = min(50, 20 + 5 × z)
billing artifact     = 0
normal               = min(15, 5 × z)   (20 if a demand surge)
```

### 4.2 Hydraulic score

```
event base     : high 85 · medium 60 · low 30
still open     : +10 if open more than 3 h
ended event    : base × 0.5^(hours since end ÷ 24), ignored after 48 h
role score     = worst (highest) event score; 10 if no recent event
feed status    : live → OK · stale → DEGRADED · offline → UNAVAILABLE (no score)
```

### 4.3 Citizen-reports score

```
themes        = near-duplicates merged (similarity ≥ 0.6, ≤ 60 min apart, ≤ 1.5 km apart)
theme weight  = min(1.5, channel weight + 0.1 × extra members)   social = 0.5, other channels = 1.0
viral burst   = theme with ≥ 5 members and ≥ 60 % from social media
reports score = min(100, 25 × Σ recent theme weights (≤ 6 h) + 10 × Σ older theme weights (6–72 h))
```

Text is normalised for Bangla, English and Banglish, then the DMA is resolved from the report's hint, a landmark
in `landmark_gazetteer.csv`, or the text. A bare district name such as "Mirpur" is never guessed.

### 4.4 Impact and urgency

```
impact  = min(100, min(60, Σ site points) + 40 × DMA population ÷ largest DMA population)
          site points: hospital 35 · clinic 30 · school 20

urgency = most urgent open work order:
          SLA ≤ 24 h → 100 · ≤ 48 h → 75 · ≤ 72 h → 50 · later → 25
          + 1 point per day open (max +20), capped at 100
```

### 4.5 Fusion decision table (first matching row wins)

| # | When | Risk type | Recommended action |
|---|---|---|---|
| 1 | Billing artifact | Likely data artifact | Meter and billing review (no crew) |
| 2 | Leak + demand surge | Suspected leak with demand surge | Acoustic survey; note demand surge |
| 3 | Leak | Suspected leak | Acoustic survey, verify before excavation |
| 4 | No meter signal, hydraulics low or unavailable, complaints high | Reports need verification | Field verification first; call back reporters; no excavation |
| 5 | No meter signal, hydraulics high | Pressure issue | Pressure survey |
| 6 | Unusual pattern | Unusual pattern | Analyst review |
| 7 | Surge only, complaints low | Demand surge | Monitor |
| 8 | Everything within baseline | Normal | None |
| 0 | Nothing matched | Unclassified | Manual review |

Each decision also lists the **alternatives considered** (physical leak, billing artifact, demand surge: each
supported or ruled out, with the reason) and what is **left for people to decide**.

### 4.6 Priority score (0–100): what to look at first

```
priority = (0.30·anomaly + 0.25·hydraulic + 0.20·impact + 0.15·complaints + 0.10·urgency)
           ÷ (sum of the weights whose score is available)
```

If a role is unavailable, its term is dropped and the other weights are scaled back up to 100 %. A missing feed
never counts as a zero.

### 4.7 Confidence (0–0.95): how sure we are

```
confidence = min(0.95, agreement × freshness × completeness)
```

| Factor | Values |
|---|---|
| **Agreement** | Leak types: 0.6, +0.2 if hydraulic ≥ 30 agrees, +0.2 if complaints ≥ 25 agree (max 1.0). Reports vs flat meters: 0.5. Data artifact: 0.8. Normal: 0.9. Other: 0.7. |
| **Freshness** (only the **lowest** applicable factor counts) | stale feed × 0.7 · offline feed × 0.5 · no sensor × 0.8 · metrics flagged stale/estimated × 0.7 |
| **Completeness** | 0.5 + 0.5 × (available roles ÷ 3): 3 roles 1.0, 2 roles 0.83, 1 role 0.67 |

**Level:** high ≥ 75 %, medium 50–75 %, low < 50 %.

**Priority and confidence are kept separate and never multiplied.** An urgent but uncertain area still rises in
the queue, but its action becomes "verify first" and it is flagged for review.

### 4.8 Human review flag

`review_required = true` when **any** of these holds:

| Rule | Threshold |
|---|---|
| Confidence too low | **confidence < 60 %** |
| Pattern always needs a person | report-driven suspicion, data artifact, unclassified |
| A role is missing | any of the 3 roles unavailable |
| Sensor data not live | pressure feed stale or offline |

### 4.9 Ranking and crews

1. Sort by priority (highest first), then confidence, then DMA id. Number from 1.
2. Suggest a crew of the needed skill that is **on shift, available and has a free job slot**. Free slots are
   live: `max_jobs − open cases assigned to that crew`. A suggestion never changes the rank.
3. **Fallback:** if fusion fails for a DMA, `FallbackRanker` scores `0.5·temporal + 0.3·complaints + 0.2·impact`,
   marks it **unclassified** and forces review.

---

## 5. Worked examples from the real data

### 5.1 Baseline, rank 1: DMA-GUL-014 Mohammadpur Beribadh

| Factor | Score | Weight | Points |
|---|---|---|---|
| Water anomaly (night flow 21.5 kL/h, +18 % vs 28-day median, z 6.4) | 50.9 | 30 % | 15.3 |
| Hydraulic (PE-4401 medium, 142 kPa, open 4 h) | 70.0 | 25 % | 17.5 |
| Impact (clinic + school, about 42,000 people) | 77.5 | 20 % | 15.5 |
| Complaints (3 reports, app + social → 1 distinct complaint) | 30.0 | 15 % | 4.5 |
| Urgency (WO-8831, 36 SLA hours left, 13 days open) | 88.4 | 10 % | 8.8 |
| **Priority** | | | **61.6** |

Confidence: agreement 0.6 + 0.2 (hydraulics agree) + 0.2 (complaints agree) = 1.0 × freshness 1.0 × completeness
1.0 → capped at **95 %, high**. No review flag. Action: **acoustic survey, verify before excavation.**

### 5.2 Scenario C: DMA-MDP-007 with its pressure feed offline

| Factor | Score | Weight used | Points |
|---|---|---|---|
| Water anomaly (night flow +55 %, z 16.6) | 100 | 30 % ÷ 0.75 = 40.0 % | 40.0 |
| Hydraulic | **no data** (feed offline) | dropped | — |
| Impact (school, about 55,000 people) | 56.1 | 20 % ÷ 0.75 = 26.7 % | 15.0 |
| Complaints (1 report) | 10.0 | 15 % ÷ 0.75 = 20.0 % | 2.0 |
| Urgency (WO-9012, 72 SLA hours left) | 56.3 | 10 % ÷ 0.75 = 13.3 % | 7.5 |
| **Priority** | | | **64.5** |

Confidence: agreement 0.6 × freshness 0.5 (offline; the 0.7 metric flag is higher, so it does not apply) ×
completeness 0.83 (2 of 3 roles) = **25 %, low**. The area still ranks first because it is urgent, but **3 review
rules fire** (confidence < 60 %, hydraulic role unavailable, feed offline). Nobody can be sent without a person
confirming the evidence.

### 5.3 Scenario B: DMA-DHN-003, report flood with flat meters

10 incoming reports collapse to **2 distinct complaints** (8 duplicates, viral social burst detected). Night flow
is normal, so fusion row 4 applies: **"Reports need verification"**, agreement 0.5 ("reports high but night flow
normal: signals disagree") → confidence **50 %**, review required. Action: field verification first, call back
reporters, **no excavation**. Rank 4 → 3.

The console shows all of this per DMA, in **DMA detail → "How the decision was made"**: each factor's
score × weight = points, the scoring rule, its evidence lines, every confidence step, and each review rule shown
as passed or triggered.

---

## 6. Human review and the case workflow

```mermaid
stateDiagram-v2
    [*] --> OPEN : seeded from a work order, or created by a coordinator
    OPEN --> ASSIGNED : assign a free crew<br/>(flagged → must confirm evidence)
    ASSIGNED --> ACKNOWLEDGED : crew lead acknowledges
    ACKNOWLEDGED --> IN_PROGRESS : field work starts
    IN_PROGRESS --> CLOSED : close with a resolution code
    ASSIGNED --> CLOSED
    ACKNOWLEDGED --> CLOSED
    OPEN --> ESCALATED : escalate (note required)
    ASSIGNED --> ESCALATED
    ACKNOWLEDGED --> ESCALATED
    IN_PROGRESS --> ESCALATED
    ESCALATED --> ASSIGNED : supervisor reassigns
    ESCALATED --> CLOSED
    CLOSED --> [*]
```

- **Assign** needs a crew that is on shift, available and has a free job slot. If the area is flagged for
  review, the API refuses (HTTP 422) unless `evidence_reviewed = true`.
- **Close** (resolution: `leak_repaired`, `no_leak_found`, `data_artifact`, `duplicate`, `other`) and
  **escalate** release the crew immediately. The ranking re-runs, so crew suggestions update.
- **Audit:** every step records the actor role (`X-Role`), simulated time and wall time. The linked work order
  follows the case. Export the full audit: `GET /api/v1/cases/audit/export` (CSV).
- **Ownership** is always visible: owner, crew it was sent to, next step and status.

---

## 7. Scenarios A–E

Replay from the console (**Scenario Replay**) or the API (`POST /api/v1/ingest/scenario/{a..e}`). You can also
**upload your own scenario bundle** and replay it (U1, U2…). Each replay shows a live log of every file, rejected
row, ranking run and fusion decision.

| ID | Condition | What the platform does (verified) |
|---|---|---|
| A | Billing-cycle consumption spike (JTR-002) | Apparent loss −150 kL/day (consumption above inflow) → **likely data artifact**, confidence 64 %, review, meter and billing review with no crew |
| B | Report flood, flat meters (DHN-003) | 10 reports → 2 distinct complaints; **reports need verification**; confidence 90 % → 50 %; review |
| C | Stale / offline pressure (GUL-014 stale, MDP-007 offline) | Last known readings kept with original timestamps; GUL-014 95 % → 70 %, MDP-007 80 % → 25 %; both flagged |
| D | Heat demand + a real leak (MDP-007) | Night flow +61 % (z 18.4) and consumption up → **suspected leak with demand surge**; both causes in the explanation; action notes the surge |
| E | Work order closed, metrics normalise (GUL-014) | Case closed as `leak_repaired` in the audit; crew freed; ranking refreshed |

Replaying the same scenario twice changes nothing (rows are upserted on their natural key). **Reset baseline**
restores the organiser data. B and C can be replayed together on the same baseline.

---

## 8. Resilience: what happens when things fail

| Failure | Behaviour |
|---|---|
| Stale or offline pressure feed | Role degraded or unavailable, confidence lowered, review forced, "rank based on data up to…" shown |
| One role fails or is switched off | The other roles still fuse; the weight is redistributed; the gap is listed as a caveat |
| Fusion fails for a DMA | Fallback ranker, unclassified, always reviewed (demo: `POST /admin/fusion/fail-next`) |
| Invalid ingest rows | Rejected with a reason code and logged (`invalid_ingest.csv` → 6 rejects, 6 different codes) |
| Low confidence | Review required; assigning needs explicit evidence confirmation; never auto-dispatched |
| AI wording slow, down or unsafe | Template text used; reason recorded; retried on the next request |
| Database down | Queue still served from memory; last good ranking stays published |
| Ingest or engine error | Previous ranking stays published |

**Hygiene:** no hard-coded secrets (everything in a git-ignored `.env`); input validated at ingest and on every
API call; logs never contain report text, coordinates or the raw rejected row.

---

## 9. Observability and load test

| What | Where |
|---|---|
| Health | `GET /actuator/health` (database, engine, roles) |
| Metrics | `GET /actuator/prometheus`: HTTP latency, JVM CPU and memory, DB pool, engine run time, fusion decisions, ingest rows, replays, case transitions |
| Logs | Structured JSON events (`fusion_decision`, `ingest_row_rejected`, `scenario_replayed`, `case_transition`, `crew_released`, `fallback_used`, …) → Alloy → Loki |
| Dashboards | Grafana http://localhost:3030: **NeuraHack – System & Load** (CPU, memory, requests/min, failure rate, latency, ingest and replays, live k6) and **NeuraHack – Water Loss Platform** (business events) |
| Live event feed | `GET /api/v1/system/events`, shown in the console during replays and uploads |

**Load test (k6), 4 Dec 2026, full stack on one laptop:**

| Test | Load | Requests | Errors | p95 latency |
|---|---|---|---|---|
| `GET /api/v1/priorities` | 10 → 25 → 50 users, no pause | 249,005 (1,132 req/s) | **0 %** | **54 ms** |
| Realistic console traffic | 20 → 50 users with think time | 17,842 | **0 %** | **4 ms** |

The backend peaked at 32 % CPU and 144 MiB heap; the database pool never had a waiting request. Method and
details: [`loadtest/results.md`](NeuraHack2026/loadtest/results.md).

---

## 10. Operator console

| Screen | What it is for |
|---|---|
| Overview / Queue | Ranked investigations with factor bars, confidence, data freshness, SLA, case status, and a step-by-step "how to work a case" guide |
| DMA intelligence | Each role's score, status, details and evidence; the full decision breakdown (priority maths, confidence steps, review rules) |
| Investigations (cases) | Owner, crew, next step, workflow buttons, evidence, English/Bangla explanation, audit timeline |
| Crew & work orders | Live crew status, job slots used, the cases each crew holds |
| Data & sensors | Feed status per DMA, file upload with per-row reject reasons, live upload log, ingestion history |
| Scenario replay | Replay A–E or your own uploaded bundle, before/after comparison, live replay log |
| System health | Role toggles, fallback demo, clock, AI wording status, data counts |

Safe wording throughout ("suspected leak", "needs verification", "unusual pattern"). Times are shown in Dhaka
time (UTC+6) from the simulated clock.

---

## 11. Run it

Requirements: **Docker Desktop**. Full instructions: [`RUN_GUIDE.md`](RUN_GUIDE.md).

```bash
cp .env.example .env              # set POSTGRES_* (and optionally DEEPSEEK_API_KEY)
docker compose up -d --build      # postgres, backend, frontend, prometheus, loki, alloy, grafana
```

| Service | URL |
|---|---|
| Operator console | http://localhost:3000 |
| Backend API / health | http://localhost:8080/api/v1/priorities · http://localhost:8080/actuator/health |
| Grafana (admin / admin) | http://localhost:3030 |
| Prometheus | http://localhost:9090 |

The Data_Pack loads automatically on first start. Load test: `docker compose --profile loadtest run --rm k6`.

---

## 12. Repository map

```
nsu-competetion/
  README.md                 this overview
  RUN_GUIDE.md              how to run with Docker Compose
  SYSTEM_README.md          full system reference (every rule, API, screen)
  BACKEND.md, FRONTEND.md, Intelligence Engine – Implementation Spec (Spring Boot).md
  docker-compose.yml, .env.example
  Data_Pack/                organiser data (read-only)
  NeuraHack2026/            Spring Boot backend
    src/main/java/.../intelligence/   engine: roles, fusion, ranking, scoring
    src/main/java/.../backend/        API, ingest, cases, crews, explanations, observability
    loadtest/                         k6 scripts + results.md
  drac/                     Next.js operator console
  infra/                    Prometheus, Loki, Alloy, Grafana config and dashboards
```

---

## 13. Limitations

- **Not a trained ML model.** Weights and thresholds are set by hand from the brief and the data. They are not yet
  validated against labelled cases. `ground_truth_tag` is deliberately never read by the engine.
- **Synthetic baseline.** The 28-day history is generated, so z-scores depend on the assumed noise level.
- **Near tie** at the top of the baseline (GUL-014 vs MDP-007) depends on the weights.
- **No authentication.** `X-Role` names the actor for the audit trail; it is not a security control.
- **Uploaded scenarios** live in backend memory and are lost when the backend restarts.
- **Load test** ran on one laptop with k6 and the stack sharing the CPU.
