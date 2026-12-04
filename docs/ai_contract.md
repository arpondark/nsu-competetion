# AI engine contract

## Phase 2 Python interface

Call `ai.features.calculate_features(current, history, replay_at=..., config=...)`. It returns a `MetricFeatures` dataclass for one selected DMA observation. This phase uses the Python standard library and keeps computation in memory. The backend supplies normalized records and an explicit replay timestamp. It owns CSV/JSON parsing, validation, deduplication, replay imports, source queries, rejects, and writes.

```python
from datetime import datetime
from ai.features import MetricObservation, calculate_features

current = MetricObservation(
    dma_id="DMA-GUL-014",
    ts=datetime.fromisoformat("2025-12-01T00:00:00Z"),
    metered_consumption_kl=706.0,
    night_flow_kl_h=21.5,
    inflow_kl=778.0,
    data_quality_flags=("ok",),
    source="starter",
)
features = calculate_features(
    current,
    history=[],  # Pass normalized starter and generated rows here.
    replay_at=datetime.fromisoformat("2025-12-01T18:00:00Z"),
)
assert features.apparent_loss_kl == 72.0
assert features.night_flow_baseline.median is None
```

### Inputs and ownership

| Input | Contract |
| --- | --- |
| DMA master | Backend uses `dma_id` as the authority for membership. Phase 2 needs the validated key on each metric, and the offline generator reads the master to enumerate the eight DMAs. |
| Current metric | One validated, available observation per call. Supply `dma_id`, `ts`, `metered_consumption_kl`, `night_flow_kl_h`, and normalized `data_quality_flags` as a tuple. Supply optional `inflow_kl` as a number or Python `None`. Omit offline fields entirely. |
| Starter metric history | Supply prior daily rows from `dma_metrics.csv`, with `source="starter"`. The engine selects strictly earlier UTC days within the configured window. The backend can supply a larger slice to let an elevated streak use the baseline each prior day actually had. |
| Generated history | Read the JSON bundle’s `observations` as individual schema-shaped records. Attach `source="generated"` and the DMA’s `anchor_cutoff_at` from `provenance.per_dma` to every row. Preserve the provenance entry and original source hashes for audit. Generated rows can support eligible historical statistics. |
| Replay observations | Tag scenario measurements as `source="scenario"`. They can be evaluated and support daily changes and consecutive-day evidence where relevant. Historical medians and MAD exclude them, and holdout rows stay in an offline test input. |
| Replay clock and availability | Use timezone-aware Python `datetime` values for `ts`, `replay_at`, and any `anchor_cutoff_at`. The engine normalizes them to UTC. If the backend can establish a later arrival time, pass it as `available_at`. Otherwise, availability defaults to observation time. This metadata belongs to the adapter and is absent from the source pack. |

The backend should give each observation a unique `(dma_id, ts)` and supply the effective quality flags as of the replay clock. A conflicting eligible daily key raises `ValueError`. The engine returns `None` for a generated current row or a current row that has yet to become available by the replay time. Other source validation remains the backend's responsibility, including finite numbers, valid units and flags, and timestamps parsed from the supplied UTC strings.

Candidate selection is a backend decision. In B, it can call once for the midnight daily row and once for the 18:00 check. In C, pass the last known observation with its original timestamp and effective flags. Keep the overlay application time, sensor status and last live time as separate evidence. An overlay must never become a new measurement row. To replay historical requests, the backend resolves versioned flags, availability and scenario effects as of each request before calling the engine.

### Outputs and missing values

| Output | Meaning |
| --- | --- |
| Evidence | `dma_id`, `observed_at`, `replay_at`, elapsed `observation_age_seconds`, `source`, source quality flags, `is_daily`, and the normalized readings. Use the metric key with source metadata to trace evidence. Age measures the metric’s age, while pressure freshness is a separate concept. |
| Balance | Signed `apparent_loss_kl` in kL/day and `apparent_loss_pct` as a percentage of inflow. The numerator may be negative. Percentage is unavailable if inflow is missing or zero. |
| Historical statistics | `night_flow_baseline` and `apparent_loss_baseline` each expose `count`, `generated_count`, `median`, raw `mad`, and the denominator `robust_scale`. Medians, MAD and scales are unavailable below the minimum. Keep the counts visible so the operator can tell how much of the baseline is synthetic. |
| Comparisons | Percentage change from historical median and from the previous UTC day, signed robust deviations for night flow and apparent loss, consecutive rising day-to-day steps, and consecutive elevated days including the current day. The day-to-day features need clean calendar-adjacent observed days. Persistence stops at gaps or insufficient prior history. |
| Indicators | `billing_artifact` reflects the supplied `billing_batch` flag. `demand_like_increase` is a descriptive three-way indicator. `True` means the pattern matches, `False` means it was evaluated and did not match, and `None` means the inputs were insufficient or unsuitable. |

Keep Python `None` as JSON `null`. Keep measured zero, a zero count and a computed `False` distinct from unavailable data. For JSON, serialize dataclasses to objects, timestamps to ISO 8601 UTC, and tuples to arrays. On intraday rows, keep raw values, age and comparisons with the prior-day baseline, while daily changes, trend, persistence and demand indication are unavailable. Stale and billing-flagged current observations retain raw balance evidence and historical context, while their anomaly comparisons are suppressed.

## Later integration boundary

The full challenge is expected to use `dma_master`, `dma_metrics`, `pressure_events`, `citizen_reports`, `work_orders`, `critical_sites`, `crews` and `landmark_gazetteer`. Geometry is needed only for map and spatial lookup. Phase 2 consumes metric inputs alone at runtime.

For later roles, pass validated evidence as of the replay clock. Carry source identities such as `event_id`, `sensor_id`, `report_id`, `wo_id`, `site_id`, and `crew_id` plus the relevant observation, receipt, or status timestamps. Preserve field units and provenance for explanations. Keep health changes, data completeness and human case status separate from measurements. This phase returns descriptive features and evidence. Future ranking, confidence, case actions, and narrative generation have a separate implementation scope.

## Phase 3 temporal intelligence

Call `ai.models.temporal.assess_temporal(features, previous_assessment=...)` with the Phase 2 `MetricFeatures` for one selected observation. Its `replay_at` already represents the explicit replay clock. When no observation features are available, call `assess_temporal(None, dma_id=..., replay_at=..., previous_assessment=...)`. The optional explicit DMA and clock must agree with any supplied features. This phase consumes validated metrics only. Report volume, case status, and raw pressure-feed events are outside temporal scoring.

```python
from ai.features import calculate_features
from ai.models.temporal import assess_temporal

features = calculate_features(current, history, replay_at=replay_at)
result = assess_temporal(
    features,
    dma_id=current.dma_id,
    replay_at=replay_at,
    previous_assessment=last_valid_temporal_result,
)
```

The result is a JSON-ready dictionary. Use `json.dumps(result, allow_nan=False)` for strict encoding. `risk_score` is a 0–100 screening score or `null`. The `component_scores` object carries night-flow, apparent-loss and persistence scores, each independently nullable. Every `risk_patterns` entry contains a code, explanation and `evidence_measurements` keys that resolve within the accompanying `evidence` array. Evidence values include units and original observation timestamps. Baseline statistics and day-count features are anchored to the observation being assessed. The two top-level sample counts describe night flow; apparent-loss coverage is available separately in the evidence. `reliability` is a policy label for evidence quality and provenance. `data_status`, `review_required`, `recommended_action`, `limitations` and `policy_version` travel with the score.

For Scenario C, apply the effective per-DMA quality flags to the original measurement. Preserve its values and `ts`, and use the overlay application time for the replay clock. Persist the last result for each DMA/role with `data_status == "current"` and a non-null score. On stale or unavailable input, pass that stored result as `previous_assessment` to retain its evidence, risk patterns, and both timestamps. The current score remains `null`. Reject a prior from another DMA or role or one dated after the current replay or observation. Keep prior results scoped to the same baseline/replay branch. Leave the prior argument empty if none exists. Preserve the last valid record across repeat degraded results. Keep sensor status and last-live timestamps in the backend's separate feed-health evidence.

For an intraday check, persistence is `null` and the role uses the two measurement components with rescaled weights. Keep daily and intraday evidence distinguishable. Render `null` as unavailable and label `last_known_assessment` as historical. Continue to show operational or case context even when the temporal result is `normal`. The [validation report](temporal_validation.md) records the formulas, replay results, and policy limitations.

## Phase 4 hydraulic and operational stress

Call `ai.models.hydraulic.assess_hydraulic` for one DMA at an explicit replay time. Use normalized, timezone-aware records with stable IDs. The function returns a JSON-ready dictionary using the same top-level role, score, evidence, reliability, review, and policy-version conventions as the temporal role.

```python
from ai.models.hydraulic import assess_hydraulic

result = assess_hydraulic(
    dma_id,
    replay_at=replay_at,
    pressure_events=normalized_pressure_events,
    sensor_updates=normalized_sensor_updates,
    work_orders=as_of_work_orders,
    previous_assessment=last_usable_hydraulic_result,
)
```

| Input | Integration responsibility |
| --- | --- |
| `PressureEvent` | Use validated pressure-event fields and preserve `event_id`, `dma_id`, start, nullable end, source severity, kPa, and optional sensor ID and reported feed status. Pass `measured_at` or `available_at` only if the source can establish them. An absent measurement timestamp uses `ts_start` as a labeled proxy. The scorer masks event ends after replay. Supply as-of event versions for late-arriving corrections or closures. |
| `SensorFeedState` | Normalize a typed health update per DMA/sensor with `feed_status`, nullable `last_live_at`, and a separate `effective_at` from the event or replay bundle. For C, the 18:00 UTC application time governs the batch, including DHN's live sensor entry. The latest effective visible update overrides historical event status for that sensor. The global status and DMA metric overlays must never create pressure readings. |
| `WorkOrder` | Give one as-of version per `wo_id` with normalized assignee, active or closed status, opening time and optional closure/SLA fields. Preserve supplied SLA hours. Lack of a source snapshot timestamp means the SLA stays unchanged. The adapter remains responsible for applying E and versioning earlier case states. |
| `previous_assessment` | Optionally pass the same DMA and role's last usable result with a non-null score, from the same replay branch. Store it independently from degraded results. If current pressure evidence becomes unusable, the function preserves that earlier assessment as historical. Without a stored prior, the provided past pressure records still remain inspectable. |

`risk_score` is the bounded concern from the strongest usable pressure event, or `null`. `pressure_events` lists the original readings, source severity and scores, event start and end, recency reference, effective status, and the reason a record is historical or usable. `sensor_status` contains per-sensor health, last-live time and age, and effective update time. Top-level observation and last-live fields refer to the selected event, the latest historical event if none qualifies, or the sole sensor for last-live fields when no event exists. Separate those fields in displays and logs. `evidence_availability` distinguishes usable, historical-only and missing event evidence. A live sensor status can coexist with an old reading or no reading.

`operational_context` returns active work orders and their minimum supplied SLA hours. Route that context to later urgency or SLA handling independently of hydraulic evidence. Use the hydraulic score, reliability and freshness together in future fusion, with null current scores treated as unavailable. Persist the configured policy values with run metadata when overriding defaults. See the [hydraulic validation report](hydraulic_validation.md) for formulas and replay results.

## Phase 5 citizen complaint intelligence

Call `ai.models.complaints.assess_complaints` once for a validated report snapshot at an explicit replay time. It returns a JSON-ready batch with `by_dma` keyed by all master DMA IDs, recent raw volume, feed availability, and a separate unresolved-report review list. The backend owns parsing, validation, source versions, and replay imports.

```python
from ai.models.complaints import assess_complaints

batch = assess_complaints(
    normalized_reports,
    replay_at=replay_at,
    dma_master=normalized_dma_names,
    landmarks=normalized_landmarks,
    boundaries=normalized_dma_polygons,
    feed_available=complaint_ingest_available,
)
complaint_result = batch["by_dma"][dma_id]
```

| Input | Adapter responsibility |
| --- | --- |
| `CitizenReport` | Supply stable `report_id`, timezone-aware `ts`, channel, original text and source language, plus optional landmark, DMA hint, latitude, longitude and explicit duplicate key. Convert blank optional CSV fields to `None`. Pass real `available_at` if known. The engine ignores future and late-arriving rows and collapses identical copies of the same ID. Supply canonical as-of versions when conflicting copies exist. |
| `Dma` and `Landmark` | Use the master ID and name and the gazetteer's landmark ID, canonical name, pipe-separated aliases and DMA ID. The scorer does not use gazetteer coordinates as report coordinates. |
| `DmaBoundary` | Pass validated GeoJSON Polygon rings in longitude, latitude order. The exterior comes first, with holes following. Pass separate polygon objects for separate covered regions of one DMA. Pass no polygon for missing geometry. |
| Feed and clock | Pass `None` for a missing feed or `feed_available=False` when only cached records are known. An empty list with availability true represents a usable window containing no supplied reports. Keep pressure-feed health and the B metric overlay out of this input. |

The output carries both the recent six-hour counts and the context count from the default 48-hour lookup window. Keep `raw_report_count`, `after_explicit_count`, `likely_duplicate_count`, `effective_report_count`, and `scorable_effective_report_count` distinct. A linked report is inspectable even when its anchor already accounted for the complaint evidence. Candidate counts count source reports with at least one candidate for that stage. Each evidence item identifies a report and its original timestamp, text, lexical matches, location signals, and explicit or likely duplicate reasoning. A cluster's recent IDs refer to effective anchors and can overlap across symptom labels. Route unresolved reports from the batch review list, rather than adding them to DMA scores. Per-DMA unresolved counts include only candidate locations and can overlap.

For downstream fusion, use the service-symptom score with its reliability, channel mix, freshness and duplicate context. A zero in `no_reports` means zero recent complaint evidence in the available input. A null score means the role cannot produce a usable score. Preserve report provenance for authorized review and redact original and normalized complaint text from routine logs and external displays unless authorized. The [complaint validation report](complaint_validation.md) describes the matching and scoring policy, demonstrated results, and known limitations.

## Phase 6 evidence fusion

Call `ai.fusion.fuse_evidence` for one DMA and timezone-aware replay timestamp with the three existing JSON-shaped role results. Pass the one-DMA complaint output from `batch["by_dma"][dma_id]`. The function consumes role outputs only. The backend still owns data loading, scenario application, case writes, and source version selection.

```python
from ai.fusion import RoleFailure, fuse_evidence

result = fuse_evidence(
    dma_id,
    replay_at=replay_at,
    temporal=temporal_result,
    hydraulic=hydraulic_result,
    citizen=complaint_batch["by_dma"][dma_id],
    previous_temporal=previous_clean_temporal_result,
    operational_context=validated_as_of_context,
    failures={},  # Example: {"hydraulic": RoleFailure("timeout", "Pressure role timed out.")}
)
```

Use the short input keys `temporal`, `hydraulic`, and `citizen` in the failure map. A failure takes precedence over a result passed for the same role. Pass sanitized failure codes and messages. A successful role result with missing data or an unavailable score is still a successful worker response. Future results and mismatched DMA/role identities are rejected per source. A role snapshot from before the fusion replay is available only as historical context. Run all three roles at the same clock for current evidence.

Pass last-known assessments into the temporal and hydraulic roles using their existing contracts before fusion. Their scores and observation timestamps stay separate in `historical_evidence`. The optional `previous_temporal` argument compares an earlier usable result from the same DMA and branch with a new observation for improvement detection. Changing case status does not supply a new observation. Pass independently validated `operational_context` in the hydraulic role's `active_work_orders` shape if it must survive a hydraulic worker failure. Otherwise, fusion can recover it from a current hydraulic result, including a result where pressure evidence itself is offline.

The JSON-ready output has two nullable scores, confidence and confidence reasons for each, risk patterns, evidence, role contributions and coverage. Keep source `original_score`, `current_score`, and `adjusted_physical_points` distinct. Display `physical_use` and the source state to explain why an available score may contribute no physical evidence. `unavailable_roles` lists missing, rejected and explicitly failed workers. `missing_evidence` also explains data gaps when a worker completed successfully. `fusion_errors` carries structured error codes and exception types without raw exception text. A fusion fault returns null scores, required review and retained operational context.

Treat `service_concern_score` as evidence of reported service symptoms, `physical_loss_score` as evidence for investigation, and confidence as a qualitative evidence label. Keep all three separate from future operational ranking. Summary evidence carries source IDs, measurements, units, original timestamps and resolution metadata. Resolve original complaint text through authorized source records. See the [fusion validation report](fusion_validation.md) for the formulas, progression across replays, and failure tests.

## Phase 7 operational queue and crew recommendations

Call `ai.ranking.rank_investigations` after computing the Phase 6 fusion results. The output is a JSON-ready list sorted by priority. Crew recommendations are added after sorting and can change feasibility without changing scores or rank.

```python
from ai.ranking import rank_investigations

queue = rank_investigations(
    dma_master,
    replay_at=replay_at,
    fused_assessments=fusion_results_by_dma,
    critical_sites=critical_sites,
    work_orders=as_of_work_orders,
    crews=as_of_roster,
    commitments=as_of_commitments,
)
```

| Input | Adapter responsibility |
| --- | --- |
| `DmaRecord` | Pass the validated master DMA ID, name, zone code and nullable population estimate. This is the authoritative queue membership. |
| Fusion assessments | Pass one Phase 6 response per DMA at the exact ranking replay timestamp. Older or future responses and future-dated evidence fall back to operational context. A core fusion failure uses the same workload-and-exposure fallback and requires review. |
| `CriticalSite` | Pass the supplied site ID, DMA ID, name and type. Use `None` when site coverage is unavailable and an empty list when the supplied site scope is known and empty. Coordinates are unnecessary for this calculation. |
| `WorkOrderSnapshot` | Pass one visible case version per work-order ID, including active and closed rows needed for display. This extends the hydraulic `WorkOrder` with optional arrival time, resolution code and notes. For E, merge the closure with the original row and retain its owner. The backend still owns the audit and state changes. If this feed is omitted, the queue can reuse any active work-order context in a valid fusion response. |
| `Crew` | Supply roster snapshots with stable crew ID, skill, role, shift name, UTC date-bearing endpoints, availability status, nullable base zone and maximum jobs. Optional `available_at` limits visibility when roster versions are supplied. Use `None` for an unavailable roster. A past roster does not cover future shifts. |
| `CrewCommitment` | Supply a per-crew, per-shift count with `as_of`, `committed_jobs`, and optional `occupied_now`. The count includes consumed or committed slots for that shift. Omit it when unavailable. Zero is an explicit validated count. Replay excludes future snapshots. |

`priority_components` identifies urgency, workload and potential impact scores and their weighted contribution. The queue retains original physical and service scores, source evidence, historical evidence and confidence separately. The selected action carries an urgency trace and a `verification_first` indicator. Render null intelligence and exposure factors as unavailable. Keep historical evidence and the case owner distinct from `suggested_assignee_role`.

A crew result is advisory. `suggested` means the roster and supplied commitments support a candidate. `conditional` means availability or capacity needs confirmation. Other statuses give the reason no field suggestion was made. The allocator provisionally reserves at most one immediate task per crew for the current queue computation. The backend must check live capacity again when an operator acts. No scheduling, travel time, dispatch or reassignment occurs in this function. See the [ranking validation report](ranking_validation.md) for formulas, thresholds and replay results.

## Phase 8 single backend entry point

Use `from ai.engine import IntelligenceSnapshot, run_intelligence` and call `run_intelligence(snapshot, replay_at, previous_assessments=None, config=None)` for a complete ranked response. The preceding sections describe the reused component interfaces. The [integration guide](integration_guide.md) defines the normalized snapshot, JSON response, replay checkpoints, and stage failure handling. The [end-to-end validation report](end_to_end_validation.md) records the actual Data Pack replays and measured local CPU timings.
