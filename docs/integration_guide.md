# Unified AI engine integration

## Architecture and entry point

```mermaid
flowchart LR
    A["Backend validates inputs and builds an as-of snapshot"] --> B["Point-in-time features"]
    B --> C["Temporal intelligence"]
    A --> D["Hydraulic intelligence"]
    A --> E["Citizen intelligence"]
    C --> F["Reliability-weighted fusion"]
    D --> F
    E --> F
    F --> G["Operational ranking"]
    G --> H["Crew feasibility"]
    H --> I["Queue, source health and replay checkpoint"]
```

Call `ai.engine.run_intelligence(snapshot, replay_at, previous_assessments=None, config=None)`. The engine uses the supplied timezone-aware `datetime` for the entire decision pipeline. It converts it to UTC, then returns a JSON-ready dictionary. Elapsed-time measurements use a monotonic performance timer. The Python standard library is sufficient.

The fastest integration smoke test runs against the bundled synthetic files from the workspace root.

```python
import json

from ai.engine import run_intelligence
from examples.run_ai_engine import BASE_REPLAY, load_demo_snapshot

snapshot = load_demo_snapshot(timeline_id="operator-demo")
result = run_intelligence(snapshot, BASE_REPLAY)
assert len(result["ranked_queue"]) == 8
assert result["ranked_queue"][0]["dma_id"] == "DMA-GUL-014"
response_body = json.dumps(result, ensure_ascii=False, allow_nan=False)
checkpoint = result["next_assessments"]
```

Use the Data Pack adapter for a demo or automated replay. For application requests, construct `IntelligenceSnapshot` from the backend's validated, as-of records and call the same entry point.

For Spring Boot integration, use the [Stage 2 HTTP contract](#stage-2-http-contract).

## Python input types

```python
from ai.engine import (
    EngineConfig, GeneratedHistory, IntelligenceSnapshot, MetricQualityUpdate, run_intelligence,
)
from ai.features import MetricObservation
from ai.models.complaints import CitizenReport, DmaBoundary, Landmark
from ai.models.hydraulic import PressureEvent, SensorFeedState, WorkOrder
from ai.ranking import CriticalSite, DmaRecord, WorkOrderSnapshot
from ai.crew_assignment import Crew, CrewCommitment
```

| Snapshot field | Supply |
| --- | --- |
| `timeline_id` | Nonempty stable string for one replay branch. Use a new value when resetting or forking. |
| `dma_master` | Nonempty tuple of `DmaRecord`. This defines which DMAs the queue must represent. Exact duplicates collapse. Conflicting IDs are invalid request input. |
| `metrics` | Tuple of validated starter or scenario `MetricObservation` records. Supply each original observation time and its actual availability when known. Keep offline labels outside these typed inputs. |
| `generated_history` | `GeneratedHistory` or `None`. Read the generated bundle once and call `GeneratedHistory.from_bundle(parsed_json)` to attach per-DMA anchor cutoffs. Keep the original artifact and full provenance. |
| `metric_quality_updates` | Tuple of `MetricQualityUpdate(dma_id, effective_at, data_quality_flags, observation_at=None)`. Prefer the existing observation key when the adapter knows it. The default target is the latest observed record available when the flag takes effect. The engine preserves values and original timestamps and applies the change only to that record. |
| `pressure_events`, `sensor_updates` | Tuples of `PressureEvent` and `SensorFeedState`. Sensor updates have their own effective and last-live times. `pressure_ingest_status` is an optional informational snapshot label and never becomes a global per-DMA penalty. |
| `citizen_reports`, `complaint_feed_available` | Tuple of validated `CitizenReport`, or `None` for an unavailable report source. Set the flag to false for unavailable current intake with cached records. A supplied empty tuple with availability true means no supplied reports in the window. |
| `landmarks`, `boundaries` | Tuples of `Landmark` and optional `DmaBoundary`. Pass only validated shapes and actual gazetteer evidence. |
| `work_orders`, `critical_sites` | As-of work-order versions and site records. Use `WorkOrderSnapshot` when closure details are present. Empty tuples mean a supplied empty scope. `None` means unavailable. Do not replace active ownership when merging a closure. |
| `crews`, `commitments` | Optional `Crew` roster and a tuple of `CrewCommitment` snapshots. Include actual shift dates and availability times. An omitted commitment count produces conditional feasibility where applicable. |

All fields other than the timeline and DMA master have defaults. Use tuples so the engine can inspect the same normalized snapshot repeatedly. `config=None` uses the existing phase defaults. `EngineConfig` accepts `features`, `temporal`, `hydraulic`, `citizen`, `fusion` and `ranking` configuration objects. Store overrides with the backend's replay run metadata.

## Runnable JSON example

Save this input as `demo_request.json` and pass it to the **example adapter**. A production HTTP wrapper should normalize its own data into the Python snapshot above.

```json
{
  "timeline_id": "judge-bc",
  "replay_at": "2025-12-01T18:00:00Z",
  "scenarios": ["B", "C"]
}
```

```text
python -B -m examples.run_ai_engine --input demo_request.json
python -B -m examples.run_ai_engine --scenario B --scenario C --summary
```

The first command emits the complete strict JSON response. The second emits a compact projection. This excerpt shows the Scenario B+C DHN row from the projection.

```json
{
  "replay_at": "2025-12-01T18:00:00Z",
  "engine_status": "degraded",
  "failed_roles": [],
  "ranked_queue": [
    {
      "rank": 3,
      "dma_id": "DMA-DHN-003",
      "priority_score": 54.523,
      "physical_loss_score": 0.0,
      "service_concern_score": 71.9324,
      "assignment_status": "no_suitable_crew",
      "suggested_crew_id": null,
      "review_required": true,
      "action": "verify_reported_service"
    }
  ]
}
```

### Full response

| Field | Meaning |
| --- | --- |
| `timeline_id`, `replay_at` | Replay branch and UTC time used for the result. |
| `engine_status`, `source_health`, `failed_roles` | Overall status, per-DMA role and sensor health, and structured failures. A data outage such as C can degrade the response while all workers completed successfully. |
| `ranked_queue` | Eight rows on healthy ranking for this pack, in operational order. Each includes fused scores, confidence, historical evidence, weight contributions, action and crew status. The nested `intelligence` block supplies sanitized role evidence, original scores and source contributions. |
| `next_assessments` | JSON checkpoint for a later call on the same timeline. The backend can store it as emitted. |
| `policy_versions`, `processing_time_ms`, `stage_timings_ms` | Engine and component versions, measured total execution time, and summed per-stage durations. |
| `dataset_counts`, `generated_history_provenance`, `unresolved_complaints` | Input scope, generator metadata, and report IDs and location candidates needing review. Input counts can include records filtered before assessment, and metric/report/pressure identity counts ignore repeated imports. |
| `warnings`, `limitations` | Machine-readable warning codes and bounds on interpretation and crew suggestions. |

A null current score represents unavailable evidence. A retained historical result carries its original observation and assessment times. When a worker fails and a checkpoint exists, `intelligence.retained_after_role_failure` exposes the earlier summary with `evidence_scope: "historical"`. On a fusion fault, `intelligence.unfused_role_summaries` can show source results while the ranker uses operational fallback.

## Checkpoints and scenario replay

1. **Advance a branch.** Pass its last emitted `next_assessments` back as `previous_assessments`. A usable current temporal or hydraulic result replaces that role's last usable assessment. An unavailable result preserves the earlier checkpoint. Fusion treats it as historical.
2. **Apply another change at the same clock.** The checkpoint has `by_dma` and `prior_by_dma`. The latter is strictly earlier than the emitted replay. The engine uses it when re-evaluating that same instant so B→C and C→B cannot use each other’s interim results as prior history.
3. **Reset, fork or rewind.** Start a new timeline with no prior state, or reconstruct and persist an earlier checkpoint when replaying an existing branch. Future, wrong-DMA and cross-timeline assessment inputs are ignored with warnings. Persist snapshots and checkpoints on the caller's branch only. Guard concurrent writes so an older request cannot overwrite a newer checkpoint.
4. **Scenario data.** Import B reports and its intraday DMA metric idempotently. C applies pressure-feed states and metric flags at 18:00 UTC. Keep existing measurement times. E merges closure by work-order ID at its actual closure timestamp. Treat the later metric row as a separate observation. The demo reconstructs the pre-C checkpoint and the E closure checkpoint from supplied data.

## Failure handling and logs

- Invalid master, missing timeline, and naive replay clock are request validation errors. Validate them at the adapter and return an input error in the HTTP layer.
- A role exception is isolated. A temporal feature or hydraulic failure is per DMA, while citizen intelligence runs as one batch. The remaining roles continue. Structured failures contain stage, DMA ID where applicable, code and exception type.
- A fusion exception or a fusion-owned failure result routes affected DMAs through the existing workload-and-exposure fallback. Null fused scores and required review remain visible.
- A ranking failure returns `engine_status: "degraded"`, `source_health.ranking: "unavailable"`, and an empty queue. Keep the role checkpoint and surface the service failure. An empty queue here must not be rendered as no incidents.
- A crew exception leaves the ranked rows, scores and owners intact. The engine adds `feasibility_unavailable` and removes any suggested crew. Ordinary incompatibility, lack of shift coverage, and conditional capacity are advisory crew statuses.

The logger `ai.engine` emits an `engine_event` object on each Python log record. Configure a structured handler for engine start and finish, stage duration, source failure, fusion decision, degraded data, ranking completion and crew limits. Log fields include codes, timestamps and IDs. Original complaint text, input payloads, and exception messages are excluded from these engine events.

The backend owns validation, persistence, scenario versions, health endpoints, case ownership, audit events, and actual operator assignments. The frontend should display rank, score factors, coverage, source freshness, historical evidence and crew feasibility separately, with clear review actions. Preserve original timestamps and recheck capacity when a person confirms an assignment. See [end-to-end validation](end_to_end_validation.md) for replay checks, latency results, and the remaining HTTP load-test handoff.

## Stage 2 HTTP contract

From the repository root, run the service with Python 3.12.

```text
python -m pip install -r ai_service/requirements.txt
python -B -m uvicorn ai_service.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

For Docker, build with the repository root as the context.

```text
docker build -f ai_service/Dockerfile -t neurahack-ai .
docker run --rm -p 127.0.0.1:8000:8000 neurahack-ai
```

`GET /health` returns HTTP 200 and `{"status":"ok","engine_policy_version":"unified-ai-engine-v1"}` after the bundled history loads. This is a readiness check. Run-specific degraded state is returned by the run endpoint.

Send `POST /intelligence/run` with `Content-Type: application/json` and the following snake_case envelope. The schema is available at `GET /openapi.json` and the interactive reference at `/docs`.

```json
{
  "timeline_id": "operator-demo",
  "replay_at": "2025-12-01T18:00:00Z",
  "previous_assessments": null,
  "snapshot": {
    "dma_master": [
      {"dma_id": "DMA-GUL-014", "name": "Gulshan", "zone_code": "GUL", "population_est": null}
    ],
    "metrics": [
      {
        "dma_id": "DMA-GUL-014",
        "ts": "2025-12-01T00:00:00Z",
        "metered_consumption_kl": 706.0,
        "night_flow_kl_h": 21.5,
        "inflow_kl": null,
        "data_quality_flags": ["ok"],
        "source": "starter"
      }
    ],
    "pressure_ingest_status": "ok",
    "citizen_reports": [],
    "work_orders": null,
    "critical_sites": [],
    "crews": null
  }
}
```

`timeline_id`, `replay_at` and `snapshot` are required. `previous_assessments` is optional and accepts a JSON object or null. Send the full `next_assessments` object emitted for the same timeline as the next request's `previous_assessments`. A reset or fork uses a new timeline ID and a null checkpoint. The engine applies its existing same-clock and historical checkpoint rules. Spring Boot owns persisting checkpoints and deciding which state belongs to the replay.

| Key inside `snapshot` | Default | Record fields |
| --- | --- | --- |
| `dma_master` | Required, at least one row | Required `dma_id`, `name`, `zone_code`. Nullable `population_est` (nonnegative integer). Conflicting records for one ID are invalid. |
| `metrics` | `[]` | Required `dma_id`, `ts`, `metered_consumption_kl`, `night_flow_kl_h`, `data_quality_flags`. Nullable `inflow_kl`, `available_at`. The readings are nonnegative numbers. `source` defaults to `starter` and accepts `starter` or `scenario`. |
| `metric_quality_updates` | `[]` | Required `dma_id`, `effective_at`, `data_quality_flags`. Nullable `observation_at`, which targets the original measurement timestamp when known. |
| `pressure_events` | `[]` | Required `event_id`, `dma_id`, `ts_start`, `severity` (`low`, `medium`, `high`), `pressure_kpa` (number). Nullable `ts_end`, `sensor_id`, `measured_at`, `available_at`. Optional `feed_status` defaults to `unknown`. |
| `sensor_updates` | `[]` | Required `dma_id`, `sensor_id`, `effective_at`, `feed_status`. Nullable `last_live_at`. `feed_status` accepts `live`, `stale`, `offline`, `unknown` here and on pressure events. |
| `pressure_ingest_status` | `null` | Optional snapshot-wide string `ok`, `degraded`, `down`, `unknown`, or null. |
| `citizen_reports` | `null` | Required `report_id`, `ts`, `channel` (`app`, `call_center`, `social`, `ward_booth`), `text`, `language` (`bn`, `en`, `mixed`). Nullable `landmark`, `dma_id_hint`, `lat`, `lon`, `duplicate_of`, `available_at`. |
| `complaint_feed_available` | `true` | Optional boolean. Set false if the intake is unavailable and the request includes cached reports. |
| `landmarks` | `[]` | Required `landmark_id`, `landmark`, `aliases` (array of strings), `dma_id`. |
| `boundaries` | `[]` | Required `dma_id`, `rings`. Supply one row per polygon with closed rings of at least four `[longitude, latitude]` pairs. Exterior comes first, then holes. |
| `work_orders` | `null` | Required `wo_id`, `dma_id`, `opened_at`, `type` (`suspected_leak`, `meter_audit`, `pressure_survey`, `illegal_connection_review`), `status` (`open`, `assigned`, `in_progress`, `escalated`, `closed`). Nullable `sla_hours_remaining` (number), `assignee_role`, `closed_at`, `resolution_code`, `notes`, `available_at`. |
| `critical_sites` | `null` | Required `site_id`, `dma_id`, `name`, `site_type` (`hospital`, `clinic`, `school`, `other`). |
| `crews` | `null` | Required `crew_id`, `crew_name`, `crew_type` (`acoustic_survey`, `excavation_repair`, `pressure_survey`, `meter_audit`), `shift` (`day`, `night`), `shift_start`, `shift_end`, `status` (`available`, `busy`, `off_shift`). Nullable `assignee_role`, `base_zone_code`, `max_jobs_per_shift` (positive integer), `available_at`. |
| `commitments` | `[]` | Required `crew_id`, `shift_start`, `as_of`, `committed_jobs` (nonnegative integer or explicit null). Nullable `occupied_now` (boolean). |

Nullable record fields may be omitted unless marked required. For nullable collections, `null` means unavailable and `[]` means supplied with zero rows. Use JSON numbers, booleans and nulls. Split quality flags into a nonempty array of `ok`, `estimated`, `stale`, `interpolated` or `billing_batch`. Send timestamps in ISO 8601 with seconds and a `Z` or numeric `±HH:MM` offset. Precision is microseconds, with additional fractional digits accepted only when they are zero. The adapter keeps the original instant and normalizes its representation to UTC.

Map the Spring Boot data records explicitly to this shape. Map baseline `sample` metrics to `starter` and replay measurements tagged `scenario_*` to `scenario`. Send one as-of work-order version per ID and resolve operational versioning and ingest validation in Spring Boot. Send B's report and intraday metric rows together with C's separate sensor states and metric-quality changes when both are applied. Set each update's `effective_at` to its application instant and retain the original measurement timestamps. Extra properties produce a 422. The adapter strips `ground_truth_tag` and `groundTruthTag` before any inference, including within checkpoint inputs. Keep holdout rows and evaluation notes outside the request.

The service reads `ai/history/generated_history.json` once per startup and selects its existing generated observations for the supplied DMA IDs. It preserves the artifact's generator metadata, source hashes and per-DMA anchor cutoffs. Generated rows and provenance come from this artifact. All live observations, reports, overlays, health updates and operational records come from the HTTP snapshot. The offline demo and the original suites now resolve `Data_Pack/` directly. File-preservation checks hash that directory, and the history reproducibility test verifies both the raw checkout hashes and the bundled LF hashes when Git converts CSV line endings.

### Responses and resilience

- HTTP 200 returns the complete engine result. Top-level keys are `timeline_id`, `replay_at`, `engine_status`, `policy_versions`, `ranked_queue`, `source_health`, `dataset_counts`, `generated_history_provenance`, `unresolved_complaints`, `failed_roles`, `warnings`, `next_assessments`, `stage_timings_ms`, `processing_time_ms` and `limitations`.
- A 200 with `engine_status: "degraded"` is a completed run with evidence gaps or a worker failure. If `source_health.ranking` is `unavailable`, the empty queue represents a failed ranking run. Keep the checkpoint and surface the failure to the operator.
- HTTP 422 uses `{"error":{"code":"invalid_snapshot","request_id":"…","issues":[{"code":"…"}]}}`. Adapter cross-record errors also give a safe `location` array such as `["body","snapshot","metrics",0]`. HTTP 500 uses the same envelope with code `intelligence_service_error` and omits `issues`. The response header `X-Request-ID` correlates service and engine events in the JSON logs.
- For demo deployments started with `AI_SERVICE_ENABLE_FAILURE_SIMULATION=1`, optionally send the top-level array `simulate_failed_stages` with any of `features`, `temporal`, `hydraulic`, `citizen`, `fusion`, `ranking` or `crew`. Map the Spring Boot `reports` toggle to `citizen`; send `fusion` only on the request that consumes the existing fail-next flag. Simulation is request-scoped and uses the engine's ordinary failure path. A nonempty array with simulation disabled returns HTTP 422 and code `failure_simulation_disabled`.

### Stage 1 verification

```text
python -m pip install -r ai_service/requirements-test.txt
python -B -m pytest -q ai/tests ai_service/tests
```

All 177 original tests and 25 service tests passed. The integration tests compare baseline and both B+C replay orders with the direct engine response, excluding only measured timings. They also cover checkpoint reuse, caller-supplied observations and nulls, label filtering, role failures, validation failures and sanitized responses and logs. A local Uvicorn run over loopback served 40 alternating baseline and B+C requests at concurrency 4, with zero HTTP or parity failures. Client-side nearest-rank latency was 112.15 ms p50, 209.73 ms p95 and 218.79 ms p99.
