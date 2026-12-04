# Final validation

Validation branch `feature/python-ai-integration`. The existing Next.js console renders the Python assessment returned by Spring Boot. The console shows operational priority independently from the role scores and from confidence. Case actions still require a person.

## Architecture

```mermaid
flowchart LR
  Pack["Data Pack, uploads and replays"] --> Java["Spring Boot ingest and API"]
  Java -->|validated as-of snapshot| API["FastAPI"]
  History["Labeled generated history"] --> API
  API --> Temporal["Temporal"]
  API --> Hydraulic["Hydraulic"]
  API --> Reports["Citizen reports"]
  Temporal --> Fusion["Fusion and confidence"]
  Hydraulic --> Fusion
  Reports --> Fusion
  Fusion --> Rank["MCDA ranking and crew guidance"]
  Rank -->|queue, evidence and checkpoint| Java
  Java <-->|source tables, cases and checkpoints| DB["PostgreSQL"]
  Java <-->|queue and human case actions| UI["Next.js console"]
  Java --> Logs["Health, Actuator and structured logs"]
  API --> Logs
  Logs --> Monitoring["Alloy, Loki and Grafana in Compose"]
```

The queue is cached in Spring Boot. A queue read does not rerun Python. The System health view probes FastAPI's readiness through Spring Boot Actuator. The run state can remain degraded even while the service is reachable. Explanations use the offline evidence-based template with `DEEPSEEK_API_KEY` blank.

## Startup

From the repository root, copy `.env.example` to `.env` if you do not already have local configuration. Leave `DEEPSEEK_API_KEY=` blank and use a disposable database when practicing resets.

```powershell
docker compose up -d --build --wait
docker compose ps
```

The [root README](../README.md) gives the exact Compose commands, isolated Windows startup sequence and readiness checks.

## Judge demonstration

Follow the [judge script](judge_demo.md) for exact replay, case and recovery steps. The [submission checklist](submission_readiness.md) maps the project evidence to the official brief.

## Replay results

| Replay | Result |
| --- | --- |
| Baseline | Mohammadpur Beribadh (DMA-GUL-014) rank 1 at 73.4594, Mirpur-10 Block A (DMA-MDP-007) rank 2 at 71.4042. Eight areas. |
| A | The billing artifact routes to meter and billing review. |
| B | Dhanmondi Rd 27 West rank 3, service concern 71.9324, physical-loss score 0. Ten raw reports, four explicit duplicates, six effective reports and four scored reports. |
| C | Mohammadpur stale and Mirpur-10 offline. Current physical-loss scores are unavailable in both areas. Last-known scores retain their original timestamps. |
| D | Mirpur-10 shows increased demand and suspected physical loss together. |
| E | Mohammadpur priority falls to 44.7051. The linked case closes, retains its owner and shows the work-order update and closure in the audit history. |
| B+C | Mohammadpur 67.8619, Mirpur-10 64.2876, Dhanmondi 54.523. |

## Automated checks

| Check | Result |
| --- | --- |
| Frontend | Final TypeScript, ESLint, optimized Next.js production build and all 12 Bun tests passed. |
| Python | All 202 tests passed on the final rerun. The run reported two dependency deprecation warnings. |
| Java | All 52 Stage 3 tests passed, including HTTP integration with FastAPI and PostgreSQL. |
| Browser | The final local rehearsal passed baseline and A–E via the console. Both B+C import orders and repeated B+C imports returned the same eight Python assessments. |
| Case workflow | Chrome verified rank-one Mohammadpur's manual crew assignment, retained ownership and audit. A separate case passed create, assign, acknowledge, start, escalate and close with each transition audited. |
| Fault controls | The final Chrome run disabled and restored the citizen role, exercised fusion fallback and recovered with a normal run. Explanations used the offline template. |
| Transport interruption | Stopping FastAPI showed its health as DOWN. A ranking retry returned HTTP 503, and the dashboard offered a labeled, read-only historical ranking. Restarting FastAPI and rerunning restored the current queue in the browser. |
| Ingest and metrics | Uploading the invalid fixture accepted zero and rejected all six rows. The rejection log returned all six reason codes, and the tagged Actuator rejection counter returned 6. Spring Boot exposed intelligence, fusion and case metrics. |

The full Compose start was attempted. Docker Desktop's image storage was read-only after the Windows drive filled. The approved Docker restart then timed out while stopping Docker Desktop. The final configuration check passed, and a read-only query to the Docker engine timed out. The final browser rehearsal used a separate local database and preserved the running demo stack. Full Compose health and an independent clean-machine launch remain unverified. The transport interruption drill was run during Stage 3, before the submission freeze.

The evidence-key follow-up passed TypeScript, ESLint and all 12 Bun tests. Chrome checked the dashboard against the live Spring Boot response for all eight areas in baseline, B, C and both B+C orders. It verified 183, 193, 135, 145 and 145 displayed evidence rows, respectively, including their original source references. Across those runs, 23 entries would have reused an earlier key based on code and text. Chrome reported no React key warnings and also verified the map preview, full case evidence table and historical evidence disclosure. DeepSeek was disabled with a blank API key.

```powershell
# Repository root
python -B -m pytest -q ai/tests ai_service/tests

# drac
node node_modules/typescript/bin/tsc --noEmit --incremental false
node node_modules/eslint/bin/eslint.js .
bun test
bun run build

# NeuraHack2026, with a disposable PostgreSQL database and reachable FastAPI
$env:PYTHON_INTEGRATION_TEST='1'
$env:DEEPSEEK_API_KEY=''
.\mvnw.cmd test
```

## Load test

Run the existing application script from the repository root. It ramps through 10, 25 and 50 concurrent virtual users. The checked endpoint is Spring Boot's cached `GET /api/v1/priorities`.

```powershell
$env:BASE_URL='http://127.0.0.1:8080'
k6 run NeuraHack2026/loadtest/priorities.js
```

The unchanged script ran for 220 seconds against the local Spring Boot URL at `http://127.0.0.1:18211` using k6 2.4.0. Both thresholds passed. See the [k6 result output](submission_evidence/k6-results.txt), [JSON summary](submission_evidence/k6-summary.json) and [test output excerpts](submission_evidence/test-results.txt).

| Metric | Actual |
| --- | --- |
| Concurrent virtual users | 10, 25 and 50 target stages, 50 peak |
| Requests | 129,241 at 587.44 requests/s |
| HTTP request latency | 19.76 ms mean, 12.31 ms p50, 60.36 ms p95, 100.47 ms p99 |
| HTTP errors | 0 of 129,241 (0.00%) |
| Checks | 258,482 of 258,482 passed |

## Known limitations

- Older feed observations overwritten by later imports are outside the available replay history. Chart bands are display aids and are separate from the Python ranking evidence.
- Crew suggestions and estimates of availability remain conditional on the roster and known assignments. Staff must confirm feasibility before acting.
