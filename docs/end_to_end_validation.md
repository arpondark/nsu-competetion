# End-to-end intelligence validation

## Verified scope

The demo adapter loaded the supplied Data Pack and the saved Phase 2 history artifact, and the unified entry point ran features, the three intelligence roles, fusion, operational ranking, and crew feasibility. Baseline input was **8 DMAs, 17 original metric rows, 224 generated metric rows, 3 pressure events, 5 citizen reports, 4 work orders, 5 critical sites, and 5 crew records**. The adapter also loaded eight landmark rows and two supplied boundaries. B+C adds one metric observation, ten reports, three sensor states and two flags-only overlays. Source inputs remained read-only.

**177 automated tests passed**, including all 151 previously validated tests and 26 engine and end-to-end tests. The only change to a previous module separates the existing ranking and crew phases through an optional argument and an attachment function. The default combined Phase 7 call stays compatible. No earlier tests changed.

## Baseline queue and scenario outcomes

Baseline at **Dec 1, 2025, 18:00 UTC** reproduced the Phase 7 priorities exactly.

| Rank | DMA | Priority | Action | Crew |
| ---: | --- | ---: | --- | --- |
| 1 | DMA-GUL-014 | 73.4594 | Investigate suspected loss | CREW-N1, conditional |
| 2 | DMA-MDP-007 | 71.4042 | Investigate suspected loss | No suitable unreserved crew |
| 3 | DMA-JTR-002 | 27.2024 | Manual assessment with active work order | Desk action |
| 4 | DMA-DHN-003 | 12.3071 | Routine monitoring | Desk action |
| 5 | DMA-MDP-019 | 5.0000 | Manual assessment | Desk action |
| 6 | DMA-UTT-011 | 3.1667 | Manual assessment | Desk action |
| 7 | DMA-BRD-005 | 2.4167 | Manual assessment | Desk action |
| 8 | DMA-MOT-012 | 1.0000 | Manual assessment | Desk action |

Every replay retained eight queue rows, with no worker exceptions on the supplied inputs.

| Replay | Observed outcome |
| --- | --- |
| A | JTR-002 remained third at **52.0417** for meter and billing review. The signed **−150 kL/day** balance remained inspectable and WO-9155 remained active. Current physical-loss score stayed null. |
| B | DHN-003 rose from fourth to third at **54.5230**. **10 raw reports** yielded **6 effective groups**, and service concern remained **71.9324** while physical loss remained **0**. The action is verification-first. The intraday metric did not create a new pressure observation. |
| C | GUL-014 and MDP-007 remained first and second at **67.8619** and **64.2876**. Current physical scores were null, with low confidence and retained prior temporal and hydraulic evidence. GUL pressure remained tied to Dec 1 14:00 UTC, and MDP to Nov 30 18:00 UTC. DHN-003 retained baseline priority and confidence. Its Dec 1 18:00 live update did not change the Nov 30 pressure observation. |
| B→C and C→B | Both sequences persisted their first intermediate result, then reused the same earlier checkpoint for the combined instant. Every semantic field matched after excluding `processing_time_ms` and `stage_timings_ms`. Repeating both imports produced the same semantic response. GUL, MDP and DHN were the first three at **67.8619**, **64.2876** and **54.5230**. |
| D | MDP-007 ranked first at **79.9166** with temporal score **100**, physical-loss score **30**, and combined demand and loss investigation. The historical roster did not cover Dec 3. The engine was degraded where other DMAs' own observations exceeded their freshness windows. |
| E | Closing WO-8831 at the same 20:15 UTC replay reduced GUL-014 priority from **73.4929** to **55.1677** while physical-loss suspicion stayed **27.88**. At Dec 2 00:00 UTC, the newer metric reduced priority to **44.7051** and physical-loss suspicion to **7.0757**. The closed order retained its owner and resolution. The open pressure concern still called for fresh measurement. |

## Controlled source contributions

Each intervention changes only one DMA's input for the named role. The other sources, replay clock, case state and roster are held fixed.

| Intervention | With the source | With the source removed |
| --- | --- | --- |
| GUL-014 baseline, temporal metrics | Rank **1**, priority **73.4594**, suspected-loss investigation | Rank **2**, priority **64.9147**, fresh pressure verification |
| GUL-014 after E normalization, pressure events | Rank **2**, priority **44.7051**, fresh pressure verification | Rank **4**, priority **11.2000**, manual assessment |
| DHN-003 with the B metric check held fixed, new complaints | Rank **3**, priority **54.5230**, service verification | Rank **4**, priority **12.3071**, routine monitoring |
| GUL-014 baseline, pressure events | Fused physical **28.9412** | Fused physical **20.9135**. Rank **1** and priority **73.4594** stay unchanged because the temporal action still drives urgency. |

These checks show when a role changes the action or queue position and when its contribution only changes the underlying evidence score.

## Fault injection and state checks

| Test | Verified behavior |
| --- | --- |
| Conflicting feature input | Only GUL-014's temporal stage failed. The queue still contained eight DMAs. |
| Temporal or hydraulic worker failure for GUL-014 | Remaining roles ran. GUL coverage and confidence fell and review was required. MDP-007's score was unchanged. Earlier usable assessments remained historical and were retained in the returned checkpoint. |
| Citizen batch failure | All DMAs proceeded through fusion without the citizen result. Service score was null for the affected queue while available physical evidence remained. Logs excluded the injected private message and raw complaint text. |
| Raised fusion exception and internally returned fusion failure | Affected rows were ranked by validated workload and potential exposure, with clear degraded status and null fused scores. |
| Ranking failure | Empty queue, degraded engine status and ranking unavailable. Crew selection was skipped. Usable role state was still returned. |
| Crew exception | Queue order and priorities matched baseline exactly. Crew feasibility was marked unavailable and review required. |
| State, late data and integrity | JSON checkpoints round-tripped. Foreign or future state was rejected. A flags-only update could not invent a reading or mark a newer day's reading stale. A changed offline label in a disposable copy did not change results. Original Data Pack hashes matched before and after. |

Run the full suite from the workspace root.

```text
python -B -m unittest discover -s ai/tests -v
```

## Measured CPU performance

Measured locally on **12th Gen Intel Core i5-1245U**, **12 logical processors**, **Windows 11 build 22631**, AMD64, **Python 3.12.14**. One engine call at a time, without concurrent benchmark jobs. P95 is the nearest-rank observation. Times are milliseconds.

| Measurement | Executions | First in-process | Median | P95 | Maximum | Errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Warm baseline engine | 160 | 20.38 | **15.74** | **18.63** | 21.42 | 0 |
| Warm B+C engine | 160 | 24.11 | **25.29** | **34.59** | 47.59 | 0 |
| Fresh baseline CLI process | 15 | — | **325.37** | **393.98** | 393.98 | 0 |

Warm measurements timed the engine after snapshot preparation, with one first execution recorded separately. They include the engine's strict serialization check. Baseline used the dataset sizes listed above. B+C used 18 observed metrics and 15 report records, with the same generated history and operational tables. Its expected stale/offline data was carried as degraded status with **zero failed stages**. The fresh-process timing includes Python startup, reading the pack and history bundle, one engine execution, and printing the compact JSON. The nearest-rank P95 of 15 samples is the slowest observed sample. These measurements do not describe concurrent HTTP performance.

Reproduce warm measurements from the workspace root.

```text
python -B -m examples.run_ai_engine --benchmark 160
python -B -m examples.run_ai_engine --scenario B --scenario C --benchmark 160
```

For cold measurements, launch the baseline `--summary` command in a new Python subprocess for each sample and measure wall time around that subprocess. Check its exit status, JSON shape, role failures and queue length.

## Remaining integration work

The [integration guide](integration_guide.md) gives the exact Python call and JSON contract. The workspace has no implemented backend endpoint to test. The backend engineer needs to map validated source data into the snapshot, persist timeline-scoped checkpoints, and surface health, logs and human review in the operator application. Once the route exists, run the challenge's separate **modest-concurrency HTTP load test** on a meaningful path such as prioritization. Record machine and dataset, concurrency, request count, latency and errors. These sequential engine figures cannot stand in for that report.

All measurements and expected decisions were verified on supplied synthetic fixtures or controlled test inputs. Real utility accuracy, calibration, production capacity and sustained API behavior remain unmeasured.
