# Spring Boot integration with Python intelligence

Spring Boot keeps validated ingestion, PostgreSQL, public APIs, scenario controls, case ownership and audits. Python is the default and authoritative ranking provider. The explicit `INTELLIGENCE_PROVIDER=legacy` setting selects the original Java engine at startup. A Python failure never changes the configured provider.

```mermaid
flowchart LR
    A["Spring Boot ingest, replay and case changes"] --> B["Validated DataStore snapshot"]
    B --> C["FastAPI /intelligence/run"]
    H["Bundled generated_history.json"] --> C
    C --> D["Python ranking, evidence and checkpoint"]
    D --> E["PostgreSQL run and timeline checkpoints"]
    D --> F["Cached Spring Boot API responses"]
    F --> G["Operator UI and template explanations"]
```

## Local startup

Use Python 3.12, a JDK that can compile Java 21, and a running PostgreSQL database. Set `DB_URL`, `DB_USER`, and `DB_PASSWORD` for that database. Start Python from the repository root.

```powershell
python -m pip install -r ai_service/requirements-test.txt
$env:AI_SERVICE_ENABLE_FAILURE_SIMULATION = '1'
python -B -m uvicorn ai_service.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

In another shell, start Spring Boot with a blank DeepSeek key.

```powershell
$env:INTELLIGENCE_PROVIDER = 'python'
$env:PYTHON_INTELLIGENCE_URL = 'http://127.0.0.1:8000'
$env:DEEPSEEK_API_KEY = ''
cd NeuraHack2026
.\mvnw.cmd spring-boot:run '-Dspring-boot.run.arguments=--app.deepseek.api-key='
```

Use Python `GET /health`, Spring Boot `GET /actuator/health` and `GET /api/v1/system/status` to check availability. `GET /api/v1/priorities` reads the in-memory ranking. Optional settings `PYTHON_CONNECT_TIMEOUT_MS` and `PYTHON_RESPONSE_TIMEOUT_MS` default to 1000 and 5000. The response limit covers reading the complete body. Client logs record status, elapsed time, timeline and the Python request ID. The backend also emits the existing run, role, fusion and fallback events for the monitoring dashboard.

With a blank key, `GET /api/v1/dmas/DMA-GUL-014/explanation?lang=en` returns `kind: "template"` using the Python-backed assessment. DeepSeek may reword the evidence and recommendation after an operator configures a key. Its response never writes to the ranking, scores, confidence or crew assignment.

## Docker startup

Create a root `.env` from `.env.example`, configure PostgreSQL and leave `DEEPSEEK_API_KEY=` blank. From the repository root run `docker compose up -d --build`. To start only the core backend stack, use `docker compose up -d --build --wait backend`. The backend waits for PostgreSQL and FastAPI health checks. FastAPI uses the internal URL `http://ai-service:8000` and has no host port. You can run `docker compose exec ai-service python -c "from urllib.request import urlopen; print(urlopen('http://127.0.0.1:8000/health').read().decode())"` to check it.

Compose retains Next.js, Loki, Alloy and Grafana. Demo fault injection is enabled by default in this Compose configuration. Set `AI_SERVICE_ENABLE_FAILURE_SIMULATION=0` if the admin controls are unnecessary for a deployment. The local FastAPI command enables it explicitly for verification.

## Java-to-Python mapping

The Java adapter implements the [Stage 2 HTTP request schema](integration_guide.md#stage-2-http-contract). It sends a UUID `timeline_id`, the simulated `replay_at`, the typed source `snapshot`, and the full `previous_assessments` object or null.

| Source | Snapshot mapping |
| --- | --- |
| DMA master | ID, name, zone and nullable population. |
| Observed metrics | Original timestamps, readings, nullable inflow and normalized flags. Baseline rows map to `starter`, and scenario or uploaded rows map to `scenario`. The inference view excludes holdout rows and evaluation fields. |
| Generated history | FastAPI loads the original bundle, including per-DMA anchor cutoffs and generator provenance. Spring packages that same file for chart rows and SQL storage. These rows never travel in the request. |
| Quality and feed changes | Flag overlays carry a separate application instant. Sensor updates carry their effective time and nullable last-live time. PostgreSQL persists sensor effective times. The earliest quality overlay determines the pre-C checkpoint boundary. |
| Pressure events | Original start and nullable end, severity, pressure, sensor ID and feed status. A missing event feed status maps to the engine's `unknown` state. |
| Reports and location sources | Report IDs, original report times, channels, languages, text, hints, coordinates and duplicate links. Gazetteer aliases are arrays. Polygon and MultiPolygon boundaries become one or more closed ring records in longitude, latitude order. |
| Work orders and sites | Current validated work-order versions with score-relevant SLA, ownership, close time and resolution. When rewinding before a closure, an available work-order audit supplies the prior status. Sites supply their DMA, identity and exposure type. |
| Roster and commitments | Original crew shifts and capacity. An audited assignment to the current crew within its shift supplies a known job. If no assignment is known, the engine can issue conditional recommendations. |

Source observations use as-of timestamps supplied by the pack. The older ingestion format has no independent arrival clock for most observations. The mapper preserves their event times and only supplies separate availability metadata where it has a source timestamp.

## Checkpoint persistence and replay

PostgreSQL records the active timeline UUID in `system_flags` and the complete `next_assessments` JSON in `python_checkpoint`, keyed by timeline and replay time. Restore uses the latest checkpoint at or before the replay clock. For same-time reevaluations Python uses the checkpoint's strictly earlier `prior_by_dma`. For C, Spring reconstructs or reuses a checkpoint from one second before the overlay boundary. Scenario E also uses the closure checkpoint to compare the later measurement.

Reset clears the live ranking and assigns a fresh timeline. Earlier timeline rows remain isolated in PostgreSQL. Runs and source mutations are serialized in the backend, and a PostgreSQL sequence revision prevents older results from replacing a newer checkpoint at the same timestamp. The database write also checks the active timeline. Case-triggered runs execute after the case transaction commits.

A re-run occurs on startup, relevant case/work-order changes, uploads, replays, clock changes or admin controls. The `reports` role toggle maps to Python `citizen`. The one-shot fusion flag is consumed by the next accepted Python run. Repeating Scenario E leaves ownership and prior audit records intact.

## Public API and frontend requirements

Existing API routes remain. `/api/v1/priorities`, DMA detail, and case detail use the expanded assessment. The existing rank and priority fields remain available. Each Python row includes its full `python_assessment` object with the original MCDA scores, weights and contributions, role evidence and timestamps, both confidence categories and their reasons, historical evidence and crew eligibility. `source_health`, `policy_versions`, `engine_status`, `failed_roles` and generated-history provenance are available at the queue and system level.

- The legacy numeric `confidence` field is null in Python mode. The operator client needs to render the category and reasons from `python_assessment.confidence` and `confidence_reasons`. Its existing percentage widgets would render an incorrect zero for null.
- The client should use `python_assessment.priority_components` in the factor breakdown and `assignment_status` plus `crew_eligibility` for conditional recommendations. Historical measurements carry their original observation times and need a historical label.
- A completed degraded response keeps its Python scores and evidence. When `source_health.ranking` is `unavailable`, an empty queue accompanies a failed ranking stage. Render the stage failure in place of the normal empty-state message.
- A failed transport returns HTTP 503 from the default queue endpoint until a successful run. `GET /api/v1/priorities?include_historical=true` can retrieve the cached result labeled `assessment_status: "historical"` with its original replay time and the requested clock. DMA detail places it in `historical_assessment` and clears `latest_assessment`. The next data change or `POST /api/v1/admin/intelligence/run` retries the configured provider.

## Changed files

| Area | Files |
| --- | --- |
| Python connection, mapping and orchestration | `backend/intel/PythonIntelligenceClient.java`, `PythonSnapshotMapper.java`, `PythonRankingAdapter.java`, `PythonCheckpointRepository.java`, `IntelligenceService.java` |
| Data and workflow | `backend/store/DataStore.java`, `ScenarioReplayer.java`, `backend/ingest/FileIngestor.java`, `IngestService.java`, `backend/cases/CaseService.java`, `backend/persistence/DataTablesRepository.java`, `RankingRepository.java`, `intelligence/data/Records.java`, `schema.sql` |
| API and explanations | `backend/api/AdminController.java`, `PrioritiesController.java`, `DmaController.java`, `SystemController.java`, `backend/explain/ExplanationService.java`, `intelligence/api/DmaAssessment.java`, `RankedItem.java` |
| Configuration and build | `BackendConfig.java`, `application.yaml`, `pom.xml`, `NeuraHack2026/Dockerfile`, `docker-compose.yml`, `.env.example` |
| Verification | `PythonIntegrationTest.java`, `PythonIntelligenceClientTest.java`, and explicit legacy mode in `NeuraHack2026ApplicationTests.java` |

## Verification

Run `python -B -m pytest -q ai/tests ai_service/tests` at the repository root. For Java, set `PYTHON_INTEGRATION_TEST=1` with FastAPI reachable, the demo toggle enabled and the PostgreSQL variables pointing at a disposable test database. From `NeuraHack2026` run `.\mvnw.cmd test`. The integration tests reset that database through the existing application workflow.

| Run | Gulshan | Mirpur | Dhanmondi |
| --- | --- | --- | --- |
| Baseline | Rank 1, 73.4594 | Rank 2, 71.4042 | Eight areas ranked in total |
| B+C | Rank 1, 67.8619 | Rank 2, 64.2876 | Rank 3, 54.523, service concern 71.9324 and physical loss 0 |

All 202 Python tests and 52 Java tests passed. Spring Boot and FastAPI were exercised over real HTTP with PostgreSQL and a blank DeepSeek key. The tests verify both B+C replay orders, stale and offline scores, checkpoint restoration, an uploaded observation, A billing review, D combined demand and loss, E closure and audit idempotency, and the role-disable and fusion-failure controls. DeepSeek was disabled for the runs.

Docker Desktop was available during verification. Both images built, and an isolated Compose project started PostgreSQL, FastAPI and Spring Boot with passing health checks. Stopping FastAPI caused the live queue to return HTTP 503 and left the previous queue accessible with a historical label. Restarting Spring Boot after recovery restored the same timeline and all eight B+C assessments. The cached Java queue served 40 HTTP requests at concurrency 4 with zero errors and a constant run ID. Client-side latency was 42.03 ms p50, 66.39 ms p95 and 81.12 ms p99.

## Remaining integration work

The operator frontend and monitoring containers were outside the Compose smoke test. The frontend remains unchanged. Its legacy confidence and factor widgets need the contract updates above before displaying Python assessments to operators. Java preserves the source version history available in its store and audit tables. Older feed updates overwritten by later imports are outside the current replay history.
