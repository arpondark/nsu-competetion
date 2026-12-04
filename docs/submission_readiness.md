# Submission readiness

This review uses the nine-page [official problem statement](../NeuraHack_2026___AI_Hackathon_Problem_Statement.pdf), especially sections 6–16. The final demonstration ran in Chrome on a separate local validation database. The prepared demo stack remained running on ports 18210–18213 with a current baseline, healthy Spring Boot and FastAPI, and offline template explanations.

## Mandatory requirements and deliverables

| Official reference | Verified evidence |
| --- | --- |
| §§ 4, 6, 8 and 13. Working operator UI and accountable case workflow | Dashboard, map, explanations and case details load from the live app. The rank-one Mohammadpur case showed its owner and acoustic verification action. The browser assigned it to CREW-N1, kept its night crew lead owner and verified the assignment audit. A separate case passed create, assign, acknowledge, start, escalate and close. |
| §§ 6–8. At least two evidenced patterns, three intelligence roles, fusion, explicit ranking and uncertainty | Temporal robust baselines, hydraulic stress and citizen deduplication all feed one fusion policy. Investigators can distinguish suspected physical loss, demand growth, a billing artefact and report-led service concern. The queue exposes the returned MCDA factors, contributions and separate confidence reasons. B exercises disagreement and C exercises unavailable data. |
| §§ 9 and 12. Load baseline sources, reject bad input and replay scenarios | The live baseline contains 8 DMAs, 17 source metrics, 3 pressure events, 5 reports, 4 work orders, 5 critical sites, 5 crews and 8 gazetteer rows. The map uses supplied boundaries. All six invalid rows were rejected individually, persisted in the rejection log and counted in Actuator. A–E passed in Chrome, and both B+C orders and repeated imports produced identical assessments for all eight DMAs. |
| §§ 8, 12 and 13. Extend and label history, publish methodology and caveats | The generated bundle supplies 28 labeled daily records per DMA, for 224 total. [The data note](data_note.md) explains fixed seed 2026, anchor rules, provenance, modelling assumptions and false positives. Source timestamps are retained. The optional holdout and offline truth labels stay outside inference. |
| §§ 10 and 15. Safe degradation and human responsibility | C shows a stale feed, an offline feed, reduced confidence and labeled historical evidence. Disabling the citizen worker surfaced the gap. The fusion-failure control invoked fallback with manual review and a normal rerun restored fusion. In the earlier transport drill, FastAPI interruption caused HTTP 503 and a labeled read-only historical queue. Template explanations use cited evidence. There are no autonomous crew, valve, service or billing actions. |
| §§ 11, 13 and 14. Reproducible launch, health and observability | [README](../README.md) provides Docker and isolated Windows startup sequences, dependencies, data loading and health checks. Both local services were healthy and Actuator exported ingest, intelligence, fusion and case metrics. Logs record row rejection reasons and operational events. Compose configuration passed, and the earlier PostgreSQL, Spring Boot and FastAPI Compose smoke test passed. **A final full-stack Compose start and an independent clean-machine rehearsal remain unverified.** |
| §§ 11, 13 and 14. Meaningful load test and live-demo materials | [Final validation](final_validation.md#load-test) details the cached queue API workload, latency and errors. The [evidence folder](submission_evidence/) retains original k6 summary data and selected test output. [The judge script](judge_demo.md) gives exact controls, expected results and the fault drill. |
| §§ 13 and 15. Architecture, role evidence and responsible design | [Final architecture](final_validation.md#architecture) shows ingest, roles, fusion, ranking, the app and monitoring. Individual validation notes cover [temporal](temporal_validation.md), [hydraulic](hydraulic_validation.md), [citizen reports](complaint_validation.md), [fusion](fusion_validation.md) and [ranking](ranking_validation.md). The [data note](data_note.md) and [limitations](final_validation.md#known-limitations) explain the synthetic data and human-review boundaries. |

## Weighted rubric

| Dimension | Weight | Judge evidence |
| --- | ---: | --- |
| Intelligence and fusion | 25 | Expand a queue row for the three role scores, source references and conflict reasons. Compare B and C. |
| Operator app and case workflow | 20 | Show the ranked queue, template explanation, case owner, crew confirmation, status and audit. |
| Data ingest and scenarios | 15 | Replay B and C, show six logged reject reasons and the labeled 28-day history per DMA. |
| Resilience and safe behavior | 15 | Show per-DMA stale and offline behavior, disable a worker, run fallback and restore fusion. A human confirms assignment. |
| Deployment, observability and load test | 15 | Show live local health and Actuator metrics, the Compose configuration check and the recorded k6 results. Disclose the outstanding full Compose check. |
| Documentation and problem understanding | 10 | Use the architecture, reproducible setup, data note, role validation, responsible-design boundaries and walkthrough. |

## Submission hygiene and remaining work

- The submission branch is `feature/python-ai-integration`. Submit the integration commit from that branch and verify the submitted copy.
- All 29 Git-tracked Data Pack files match the baseline commit under Git's Windows line-ending normalization. No source files were added, removed or changed. The generated history is an intentional, separate submission input. Dependency directories, caches, local databases, private credentials and raw operational logs belong outside the bundle.
- The working tree and available Git history were checked for common token and private-key formats, credential-bearing URLs and nonblank DeepSeek assignments. No live secrets were found by that scan. The sample environment files are templates. Use private database and Grafana passwords in a local ignored `.env`, and keep `DEEPSEEK_API_KEY` empty. Both checked runtimes reported `llm.enabled: false`.
- Docker Desktop's storage became read-only during the final Compose attempt and its earlier authorized restart timed out. A final read-only engine query also failed to return. The final review did not restart services or delete volumes. The brief accepts an equivalent local launch. The remaining official pre-demo verification item is a clean-machine launch, including full Compose and its monitoring containers if that is the submitted deployment route.
