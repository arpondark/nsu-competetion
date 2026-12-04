# Load-test results

Run on **4 Dec 2026, 10:02–10:12 UTC** against the full Docker Compose stack, after a baseline reset
(`POST /api/v1/ingest/reset`). Both tests passed every threshold with **0 failed requests**.

## Environment

| Item | Value |
|---|---|
| Host | Windows 11 laptop, Docker Desktop (WSL 2 VM: 12 CPUs, 7.6 GiB RAM) |
| Target | `backend` container (Spring Boot 4.2, Java 21, PostgreSQL 17), reached over the Compose network |
| Load generator | `grafana/k6` container on the same machine (`docker compose --profile loadtest run --rm k6`) |
| Data | Organiser baseline: 8 DMAs, 15 reports, 4 work orders, 224 synthetic history rows |
| Live view | k6 pushes to Prometheus (remote write); Grafana dashboard **NeuraHack – System & Load** |

k6 and the backend share one machine, so the numbers include that contention. A separate load host would
give lower latencies.

## Test 1: prioritisation API (the documented path)

Script: [`priorities.js`](priorities.js). Every virtual user calls `GET /api/v1/priorities` in a loop with
no pause and checks for status 200 and a non-empty `items` list.

```bash
docker compose --profile loadtest run --rm k6 run loadtest/priorities.js
```

Load: 10 → 25 → 50 virtual users (10 s ramp, 60 s hold each), 3 min 40 s in total.

| Metric | Result | Threshold |
|---|---|---|
| Requests | **249,005** (1,132 req/s) | |
| Failed requests | **0.00 %** (0 of 249,005) | < 1 % ✅ |
| Checks passed | 498,010 of 498,010 | |
| Latency, median | 13.4 ms | |
| Latency, p90 | 40.3 ms | |
| Latency, **p95** | **54.4 ms** | < 300 ms ✅ |
| Latency, max | 352.5 ms | |

## Test 2: realistic console traffic

Script: [`platform.js`](platform.js), `PROFILE=load`. Each virtual user behaves like a coordinator:
queue → DMA list → one DMA detail (20 % also open its AI explanation) → cases → one case → (30 %) system
page, with 0.5–3 s pauses between steps. IDs come from the live API at start-up.

```bash
docker compose --profile loadtest run --rm k6          # PROFILE=load is the default
```

Load: 20 virtual users for 2 min, then 50 for 2 min (30 s ramps), 5 min 30 s in total.

| Endpoint | avg | p95 | max |
|---|---|---|---|
| All requests | 2.9 ms | **4.0 ms** | 1,631 ms |
| `GET /priorities` | 1.7 ms | 3.4 ms | 27 ms |
| `GET /dmas` | 1.4 ms | 2.4 ms | 32 ms |
| `GET /dmas/{id}` | 1.8 ms | 3.5 ms | 26 ms |
| `GET /cases` | 2.0 ms | 3.8 ms | 34 ms |
| `GET /cases/{id}` | 2.8 ms | 5.4 ms | 38 ms |
| `GET /system/status` | 1.4 ms | 2.4 ms | 15 ms |
| `GET /dmas/{id}/explanation` | 34 ms | 4.5 ms | 1,631 ms |

Totals: **17,842 requests** (53 req/s), **0.00 % failed**, 2,913 complete user sessions, all thresholds passed
(core API p95 < 500 ms, `/priorities` p95 < 300 ms, explanation p95 < 20 s, checks > 99 %).

The 1.6 s maximum is the first call to DeepSeek for one DMA's explanation. After that the text is cached
for the current ranking run, so later calls return in milliseconds. Engine re-runs (`WRITE=1`) were not
part of this run.

## Backend resources during both tests (from Prometheus)

| Metric | Peak / total |
|---|---|
| Backend JVM CPU | peak 32 %, average 10 % |
| Whole Docker VM CPU (k6 + all containers) | peak 83 % |
| JVM heap used | peak 144 MiB |
| Busy HTTP worker threads | peak 20 (Tomcat pool limit 20) |
| Database pool: active / waiting | peak 1 / 0 |
| GC pause time | 2.1 s in total over 10 min |

## Reading the results

- The ranked queue is served from memory (the engine runs only when data changes), so `/priorities` stays
  fast under load. At 50 users with no pause it handled more than 1,100 requests a second with a p95 of
  54 ms.
- The database was never the bottleneck. One connection at most was in use and nothing waited for one,
  because reads come from the in-memory snapshot.
- The limit that showed up is Tomcat's 20 worker threads: all 20 were busy during the no-pause test.
  Raising `server.tomcat.threads.max` would raise throughput if more is needed.
- The highest latencies come from the shared machine. k6 and the containers together reached 83 % CPU,
  while the backend itself peaked at 32 %.

## Reproduce

```bash
docker compose up -d --build
curl -X POST http://localhost:8080/api/v1/ingest/reset
docker compose --profile loadtest run --rm k6 run loadtest/priorities.js   # test 1
docker compose --profile loadtest run --rm k6                              # test 2 (PROFILE=load)
#   other profiles: -e PROFILE=smoke | stress | spike     add engine re-runs: -e WRITE=1
```

Raw output goes to `NeuraHack2026/loadtest/results/`, which git ignores. Watch a run live in Grafana
(http://localhost:3030 → **NeuraHack – System & Load** → *Load test (k6)*).
