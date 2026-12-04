# NeuraHack 2026 engineering guide

## Current scope

The end-to-end integration is complete and feature development is frozen for the hackathon submission. Use the [submission checklist](docs/submission_readiness.md) and [judge script](docs/judge_demo.md) to verify or demonstrate the project. The [data analysis and seven-hour roadmap](docs/data_analysis.md) record the original findings and replay expectations.

Use the [official brief](NeuraHack_2026___AI_Hackathon_Problem_Statement.pdf) for judging requirements and the [data pack README](Data_Pack/README.md) and schemas for source conventions. The usable pack lives at `Data_Pack/`. Exclude the `__MACOSX` archive metadata from ingest.

## Challenge requirements

- Build a CPU-only end-to-end decision-support prototype for a water utility. Combine at least two source types, load the eight specified baseline tables, and load geometry if using the map. Flag at least two distinct risk patterns with inspectable evidence.
- Deliver at least three distinct intelligence roles that each affect the ranked queue. Fuse their evidence in a dedicated policy that handles agreement, disagreement, missing inputs and freshness. Emit confidence or `review_required`. Show ranking factors such as impact, SLA and feasible crew capacity.
- Provide a working operator app and backend. Show a human owner, status, next action and audit history. Support assignment, action and resolution or escalation.
- Document a CLI, API or watcher for replaying A–E. Prepare B, C and combined B+C on a clean shared baseline. The judge selects B or C for the live demo and may ask for the combined replay as a tiebreaker.
- Extend temporal history with a meaningful window per DMA. Label generated records and document how the extension was produced, assumptions, known false positives and limitations.
- Deliver repeatable startup and baseline loading, health checks, logs or metrics, a demonstrated failure mode, and latency and errors from a modest-concurrency load test on one meaningful API path. Include an architecture diagram, role validation evidence, setup guide, data and responsible-design notes, and a rehearsed demo.

## Data and decision contracts

- Preserve every original file. Stage derived outputs independently. Use only fields that exist in the sources. Document future derived values and any schema extensions. Keep `ground_truth_tag` and holdout notes in offline evaluation only. Strip them before live feature extraction, ranking, explanation or fallback.
- Normalize CSV scalars before validation. Parse UTC timestamps, split quality flags on `|`, and normalize nullable blanks and the work-order literal `null`. Validate types, ranges, enums, keys and foreign keys. Reject and log each of the six invalid fixture rows with a reason. Keep the partial holdout out of normal ingest.
- Join operational evidence through `dma_id` at the replay clock. Resolve reports using valid hints, supported geometry and gazetteer aliases, with manual review for conflicts or ambiguity. Track raw counts and deduplicated evidence. Separate report events, daily metrics, intraday checks and feed-health changes. Use UTC internally and label any Bangladesh-local time as UTC+6.
- Apply replay events idempotently. Scenario B adds reports plus an intraday check. Scenario C changes health and quality flags while preserving observed values and timestamps. Scenario E merges the work-order patch by `wo_id`, preserves ownership, records one audit transition and ingests the later metric observation separately.
- Separate urgency from evidence confidence. Cap confidence for stale or offline evidence per DMA and show unavailable inputs and their last-known times. Keep uncertain candidates available for human verification. Use a deterministic fallback ranker and manual review when a role fails. Apply crew skill, shift, availability and capacity when recommending an action. Require human assignment and dispatch.
- Use language such as “suspected loss” or “needs verification.” Prohibit fraud or theft verdicts and automatic billing changes, service changes, valve control or dispatch. Protect identities and secrets and redact report text or personal information from logs by default. Tie explanations to stored values, timestamps and IDs.

## Engineering and demo checks

- Favor simple, deterministic CPU methods, configuration for thresholds and weights, stable ordering, and an explicit replay clock. Keep risk, confidence and recommended action individually inspectable. Validate the decisions through normal ingest and rank entry points.
- Exercise clean baseline, all A–E replays, B+C in both orders, invalid rows, and role failure. Check for future-data leakage, duplicate contributions, overconfidence on stale inputs, reassignment by shared role, and duplicate audits after retries.
- Capture enough evidence to retrace a queue item from source rows through its role contributions, fusion decision, owner and case transition. Document the deployment command, health check, workload, latency percentiles and errors with actual results when those steps are run.
