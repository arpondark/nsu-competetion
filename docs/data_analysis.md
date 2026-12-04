# NeuraHack 2026 data analysis

## 1. What the challenge asks you to build

A **district metering area (DMA)** is a zone where a utility tracks water coming in and water measured at customers. **Non-revenue water (NRW)** is water that fails to generate revenue, for reasons including physical leaks and metering problems. The operator has limited crews and must decide what to investigate, where to look, and how certain the evidence is. A billing batch, increased demand, or a repeated complaint can resemble a leak in one feed. The platform should show how the feeds agree or conflict and how that changes the next action.

The final lasts **seven hours**, uses **CPU only**, and provides no simulator. The official brief (§§6–16) requires:

| Area | Minimum |
| --- | --- |
| Data | Ingest at least two source types operationally and load all eight specified baseline tables. Validate normalized inputs against the schemas, reject and log the invalid fixture, extend DMA history over a meaningful window, and document its origin and limitations. Geometry is required if using a map. |
| Intelligence | Show at least two types of risk pattern with evidence. At least three distinct CPU-friendly statistical, NLP, ML or optimization roles must each affect the queue. A dedicated fusion layer handles conflict or missing inputs and emits confidence or `review_required`. |
| Operator workflow | Deliver an operator-facing application and backend. Show the ranked queue, ranking factors, evidence, safe next step, case owner and status. Support assignment, action and resolution or escalation with audit. |
| Safety and replay | Document how to load A–E. Rehearse B and C and be ready for the judge to pick either, or combine them on a single baseline in a tiebreaker. Show safe degraded behavior and demonstrate at least one failure. Require human review and dispatch. Prohibit fraud or theft verdicts and automatic billing, service or valve changes. |
| Deployment and evidence | Supply reproducible startup and data-load instructions, health check, logs or metrics, an architecture diagram, evidence for the intelligence roles, a data and responsible-design note, and a modest-concurrency load test for one meaningful API path with latency and errors. Prepare a live demonstration. |

Map or ward context, Bengali/Banglish alert text, automated ingest tests and case audit export are recommended. Rainfall context, a scheduling sketch and a network asset graph are optional. The brief encourages two end-to-end demo flows where feasible.

## 2. What was inspected

This analysis reads the [nine-page challenge brief](../NeuraHack_2026___AI_Hackathon_Problem_Statement.pdf), the [pack README](../Data_Pack/README.md), all 11 sample files, all seven replay files and all ten JSON schemas. The repository keeps the usable pack at `Data_Pack/`. The original archive's `__MACOSX` directory contains metadata. Counts refer to data rows without the header, GeoJSON features, or JSON records as indicated. CSV blanks are counted before conversion and the literal `null` is counted separately. UTC is the source time convention. Bangladesh local time is UTC+6.

I parsed the CSV and JSON sources, checked keys, joins and timestamps, compared known units and values, and checked normalized CSV records and both replay JSON documents against the provided schema keywords used here. The 70 conforming CSV records comprise the eight baseline tables and the numeric and report replay CSVs. GeoJSON, the invalid fixture and the partial holdout were checked separately. No models were trained. All data, coordinates and identifiers are synthetic. Zone codes are arbitrary, even where names resemble real locations.

### File coverage and missing values

| Baseline or fixture | Size | Missing values or coverage |
| --- | ---: | --- |
| `samples/dma_master.csv` | 8 × 8 | All 8 `parent_dma_id` cells blank. |
| `samples/dma_metrics.csv` | 17 × 7 | 12 blank `ground_truth_tag` cells. All 17 numeric observations present. |
| `samples/citizen_reports.csv` | 5 × 10 | One report lacks both coordinates. Four `duplicate_of` cells blank. All five have DMA hints. |
| `samples/work_orders.csv` | 4 × 8 | Two literal `null` assignees. Optional `closed_at`, `resolution_code` and `notes` exist in the schema and are absent from the CSV header. |
| `samples/pressure_events.csv` | 3 × 8 | One blank `ts_end` on an open/unfinished event. |
| `samples/critical_sites.csv` | 5 × 6 | No blanks. Four DMAs have listed sites. |
| `samples/crews.csv` | 5 × 10 | No blanks. Four distinct role strings. |
| `samples/landmark_gazetteer.csv` | 8 × 6 | No blanks. One row per DMA, with 33 pipe-separated alias entries. |
| `samples/dma_boundaries.geojson` | 2 features | Polygon coverage for 2 of 8 DMAs. |
| `samples/invalid_ingest.csv` | 6 × 7 | One blank `dma_id`, six blank offline tags, six intentional rejections detailed below. |
| `samples/holdout_injection.csv` | 2 × 5 | No blanks in supplied fields. Missing required metric columns `metered_consumption_kl` and `data_quality_flags`, and optional `inflow_kl`. |

| Replay files within `scenarios/` | Size | Missing values or coverage |
| --- | ---: | --- |
| A · `dma_metrics_overlay.csv` | 1 × 7 | No blanks. |
| B · `citizen_reports_burst.csv` | 10 × 10 | Three missing DMA hints, seven missing coordinate pairs, six blank duplicate links. Every row has a landmark. |
| B · `dma_metrics_overlay.csv` | 1 × 7 | Only the offline tag is blank. Intraday check. |
| C · `pressure_feed_status.json` | 3 sensor statuses, 2 flag overlays | Both overlays intentionally omit all reading values. |
| D · `dma_metrics_overlay.csv` | 2 × 7 | No blanks. |
| E · `work_order_update.json` | 1 patch | No blanks. Owner is intentionally absent from the patch. |
| E · `dma_metrics_normalize.csv` | 1 × 7 | Only the offline tag is blank. |

No complete duplicate CSV rows or duplicate identity keys were found. The 22 full metric rows across baseline and numeric replays have distinct `(dma_id, ts)` keys. This is separate from semantic duplication in the reports. All supplied operational DMA IDs, nonempty report hints, and explicit report duplicate links resolve. All three C sensors match the baseline pressure sensor–DMA pairs, and E references a baseline work order.

## 3. Columns, distributions and relationships

### DMA master and boundaries

- `dma_id` is the unique zone key. `name` is the operator label and `zone_code` groups zones. There are seven zone codes because `MDP` has two DMAs. Join on the ID. `parent_dma_id` is a nullable hierarchy reference, with no populated relationships here.
- `centroid_lat` and `centroid_lon` are synthetic center coordinates. `population_est` ranges from 12,000 to 61,000 (median 40,000, sum 315,000). `pipe_km_est` ranges from 8.3 to 24.5 km (median 16.65, sum 131.1). These are rough context for impact. Population by DMA does not establish how many people are affected.
- The GeoJSON is a `FeatureCollection`. Each feature has `properties.dma_id`, `properties.name`, and a closed `geometry.coordinates` polygon in **longitude, latitude** order. GUL-014 and MDP-007 have polygons. Their master centroids, listed sites and coordinate-bearing baseline reports fall inside their respective polygons. Six other DMAs lack polygons, including DHN-003 in B. Show those DMAs using a centroid or queue context, if needed. Restrict point-in-polygon lookup to covered geometry.

### DMA metrics

`dma_id` and `ts` identify an observation. At `00:00Z` the row describes the day starting at that time. `metered_consumption_kl` is daily consumption, `inflow_kl` is daily inflow, and `night_flow_kl_h` is the minimum overnight flow in kL/hour. `inflow_kl` is optional in the schema and present in every full supplied row. When it is missing, apparent loss is unavailable. In the README's convention, **apparent loss = inflow − metered consumption**, in kL/day. It is a balance proxy and can reflect metering problems. It does not measure confirmed leak volume.

| Measure across 17 baseline rows | Min | Median | Max |
| --- | ---: | ---: | ---: |
| Metered consumption, kL/day | 238 | 520.8 | 706 |
| Inflow, kL/day | 250 | 520 | 778 |
| Night flow, kL/h | 7.1 | 15.0 | 23.4 |
| Apparent loss, kL/day | −129.3 | 12.0 | 160.0 |

`data_quality_flags` is a pipe-delimited CSV string and a schema array. Its allowed tokens are `ok`, `estimated`, `stale`, `interpolated` and `billing_batch`. Baseline counts are 16 `ok` and one `billing_batch`. In all full numeric rows, night flow is below inflow divided by 24. Treat this as a useful pack sanity check. The billing artifact is a valid record despite negative apparent loss. `ground_truth_tag` is offline-only: 12 baseline blanks, three `physical_leak_onset`, one `heat_demand_surge` and one `billing_batch_artifact`. A blank supplies no evaluated outcome. Exclude the column from live features, scoring, fallback and explanations.

| DMA | Coverage, UTC | Night flow in time order, kL/h | Apparent loss in time order, kL/day |
| --- | --- | --- | --- |
| DMA-GUL-014 | Nov 28–Dec 1, four days | 18.2 → 19.1 → 19.8 → 21.5 | 35 → 42 → 55 → 72 |
| DMA-DHN-003 | Nov 28–Dec 1, four days | 12.4 → 12.3 → 12.5 → 12.4 | 9.8 → 10.2 → −129.3 → 9.5 |
| DMA-MDP-007 | Nov 28–Dec 1, four days | 15.0 → 15.2 → 22.8 → 23.4 | 10 → 10 → 155.5 → 160 |
| DMA-UTT-011 | Dec 1 only | 11.2 | 7 |
| DMA-JTR-002 | Dec 1 only | 14.1 | 15 |
| DMA-BRD-005 | Dec 1 only | 8.5 | 22 |
| DMA-MOT-012 | Dec 1 only | 7.1 | 12 |
| DMA-MDP-019 | Dec 1 only | 16.2 | 10 |

GUL-014 rises about 18.1% in night flow from the first to last day. That is an endpoint comparison across four samples. DHN-003 on Nov 30 has consumption up 139.8 kL from the prior day, inflow up 0.3 and night flow up 0.2 kL/h. MDP-007 on Nov 29 adds 38 kL to both inflow and consumption with almost flat night flow. On Nov 30 MDP-007 adds 150 kL in inflow but only 4.5 kL in consumption, while night flow rises 7.6 kL/h. These signatures distinguish a billing artifact, demand-like growth and a persistent loss-like pattern without offline labels.

### Citizen reports and landmark gazetteer

- `report_id` is unique. `ts` is the report event time. `channel` is the intake path. Baseline counts are two social and one each from app, call center and ward booth. Reports span Nov 28 11:30Z through Dec 1 16:14Z. Three point to GUL-014 and one each to MDP-007 and DHN-003.
- `text` is free text. The `language` label has one `bn`, three `en` and one `mixed` in the baseline. `RPT-1010` and `RPT-1020` contain English mixed with transliterated Bangla under `en`. Preserve Bangla characters and accept mixed forms in the same pipeline. Classify broad symptoms such as low pressure or no water and keep ambiguous wording visible for review.
- `landmark`, `dma_id_hint` and the optional `lat`/`lon` pair provide location evidence. Resolve with valid hints, supported polygon matches and named landmark or text aliases, surfacing disagreement. `duplicate_of` points to an earlier report when explicitly linked. In baseline `RPT-1003` lacks coordinates and links to `RPT-1001`. GUL has three raw reports and two candidates after explicit linkage. Blank `duplicate_of` means no link was supplied and provides no proof of independence.
- The gazetteer uses `landmark_id` as a key, `landmark` as the canonical name, `aliases` for Bangla, English or Banglish alternatives, and `dma_id`, `lat`, `lon` for location. All eight gazetteer coordinates exactly match their DMA centroids. Alias matches establish area context. “Mirpur” alone is too broad because the pack contains Mirpur-10 and Mirpur-12. Keep unmatched or ambiguous reports in review.

### Pressure events, work orders, critical sites and crews

| Dataset | Fields and operational use | Observed distribution and limits |
| --- | --- | --- |
| Pressure events | `event_id` identifies the event. `dma_id` links the area. `ts_start` and nullable `ts_end` mark the interval. `severity` is a source category. `pressure_kpa` is the recorded reading. `sensor_id` joins to C on sensor and DMA. `feed_status` represents reported availability and is updated independently of the event. | Three events, all originally marked live, one each low, medium and high. Readings are 128–155 kPa (median 142). MDP-007's event lasted 4 hours and DHN-003's 2 hours. GUL-014 has no end time. An open event and a live status by themselves do not establish a fresh reading. There is no continuous pressure or demand curve and five DMAs have no sample pressure event. |
| Work orders | `wo_id` is the case key. `dma_id` links the zone. `opened_at` supports age at the replay clock. `type` is the reason for review. `status` is workflow state. `priority_hint` supplies a prior operator hint. `sla_hours_remaining` is the supplied SLA snapshot. `assignee_role` holds the current role or null. The update schema adds optional `closed_at`, `resolution_code` and `notes`. | Three open and one assigned. Two suspected leaks, one pressure survey and one meter audit. Priority hints are one high, two medium and one low. SLA values range from 36 to 120 hours (median 60). No SLA snapshot timestamp or deadline is supplied, so use the supplied value with that limitation. At Dec 1 18:00Z the four order ages are 322, 152, 52 and 36 hours for WO-8831, WO-9012, WO-9100 and WO-9155 respectively. The last two have null assignees. A suspected leak or a schema category such as `illegal_connection_review` records a review reason. |
| Critical sites | `site_id` and `name` identify the site, `site_type` determines its impact category, `dma_id` is the declared area, and `lat`/`lon` are its synthetic location. | Two clinics, two schools and one hospital. GUL-014 has a clinic and school, DHN-003 a clinic, MDP-007 a school, JTR-002 a hospital. Four DMAs have no listed site. This list establishes potential exposure and supplies no outage, confirmed impact or distance to a leak location. |
| Crews | `crew_id` is the unique crew key and `crew_name` is the operator label. `crew_type` indicates skill, `assignee_role` links role-level ownership, `shift` and UTC `shift_start`/`shift_end` describe eligibility, `status` reflects availability, `base_zone_code` is a coarse base, and `max_jobs_per_shift` is the capacity ceiling. | Two acoustic, one repair, one pressure survey and one meter audit. At Dec 1 18:00Z, CREW-N1 is the only available crew. It is acoustic with a two-job cap. CREW-N2 is busy and is repair. The three day crews are off shift. The night crews share `crew_lead_night`; use `crew_id`, skill, shift and status to suggest a specific crew. No future roster, route or job durations are provided. |

### Join and ingest rules

1. Join observations, pressure events, work orders, sites, gazetteer and optional geometry to `dma_master.dma_id`. Reports join through their resolved DMA. `zone_code` is useful for dispatch context and can represent multiple DMAs. It cannot substitute for the key.
2. Build a DMA snapshot at a stated replay time. Filter out future observations and keep each stream at its natural grain. Aggregate to the appropriate window before joining to avoid multiplying rows across reports, sites and events. Distinguish “no events in the available file,” “no recent observation,” and an actual zero.
3. Validate after parsing UTF-8, UTC, numeric values, nullable fields and flags. Check master membership separately because the metric schema allows a DMA string with no membership constraint. Preserve idempotent entity keys and upsert only matching business records. Flag conflicts for review. Snapshot recency, feed-health recency and source observation time need separate treatment.
4. Exercise the invalid fixture separately. Its six data rows reject in this order: negative `metered_consumption_kl`, invalid `ts` (`not-a-timestamp`), unknown `dma_id` (`DMA-XXX-999`), unsupported `data_quality_flags` token (`unknown_flag`), nonnumeric `metered_consumption_kl` (`abc`), and blank `dma_id`. Capture reasons and confirm the normal snapshot stays unchanged.
5. Keep the optional holdout in offline validation. It provides `dma_id`, `ts`, `night_flow_kl_h`, `ground_truth_tag` and `notes_for_team_validation`. On Dec 2 BRD-005 moves from 8.5 to 14.2 kL/h (+67.1% against its single starter day) and UTT-011 from 11.2 to 11.1 (−0.9%). BRD-005 is the tagged positive and UTT-011 the tagged negative control. For a full-record test only, document how any companion fields were supplied in a test fixture. The holdout alone supports a night-flow check with limited history.

## 4. Scenario replay analysis

Run each scenario from a clean baseline. Evaluate B and C together at Dec 1 18:00Z using the same baseline. Times in this section are UTC unless stated otherwise. Expected actions below are design targets for the prototype. They have been checked against the supplied inputs and have yet to be exercised in an application.

### A · Billing spike in DMA-JTR-002

On Dec 2 00:00, metered consumption rises **445 → 612** kL/day, inflow **460 → 462**, and night flow holds at **14.1** kL/h. Apparent loss flips from **+15 to −150** kL/day. The `billing_batch` quality flag supports the artifact interpretation. The same signature appears on baseline DHN-003 on Nov 30. Route the new spike toward meter or billing review, lower physical-loss confidence from the suspect balance, and keep JTR's existing suspected-leak order WO-9155 visible. The hospital is impact context. This replay supplies no new evidence of a physical leak or hospital outage.

**Pass check.** Retain −150 as observed evidence, keep a billing-artifact explanation, and avoid a leak dispatch driven by the billing spike.

### B · Report flood in DMA-DHN-003

- The burst adds **10** reports from **17:00 to 17:18** on Dec 1 (23:00–23:18 in Bangladesh). Eight are social, one app and one call center. The file labels six `bn` and four `en`. Every row specifies `Dhanmondi 27` as its landmark. Three lack DMA hints, so the exact landmark resolves B-0005, B-0007 and B-0009 through the gazetteer. Seven lack coordinate pairs and DHN-003 has no polygon.
- Four rows explicitly link to B-0001, yielding **six candidates after explicit linkage**, including the anchor. There are **seven distinct raw texts**. The same Bangla wording appears four times including the anchor, and B-0003 explicitly links the English version to it. Among unlinked rows, “WASA line dry” is a candidate near-duplicate of the no-water complaint. The app report “চাপ একদম কম” and call-center “low pressure dhanmondi” are symptom corroboration candidates. B-0006 mentions both waterlogging and absence of water, and B-0009 gives little symptom detail. Their independence and exact meaning are unverified. Keep raw count, explicit-link count and policy-derived cluster evidence visible. Neither six candidates nor a final cluster count is a count of unique households.
- At **18:00**, the new check shows consumption **382.0**, inflow **391.5** and apparent loss **9.5** kL/day, with night flow **12.4** kL/h. The same day’s starting row is **382.5**, **392.0**, and **9.5** kL/day with night flow **12.4** kL/h. Inflow and consumption each change by −0.5; loss and night flow are flat. Retain the check as a distinct intraday observation and exclude it as a second sample of the daily night-flow series. The only baseline pressure event for this DMA ended Nov 30 at 10:00, and the only baseline complaint was Nov 28. Neither corroborates the current burst as a fresh observation.
- Show a report-driven service concern with limited physical-loss confidence. The safe next step is to confirm with the control room, obtain a fresh pressure reading, or have an operator arrange field verification. The clinic raises the impact of a credible concern. WO-9100 is an existing meter audit and supplies no confirmation of a leak. The available crew at that hour is acoustic, so show appropriate verification options and crew constraints without promising a pressure-survey team or automatic dispatch.

**Pass check.** Show 10 raw reports and 4 explicit links, resolve the 3 missing hints, explain any further grouping, and preserve the unchanged loss and night flow. Confidence stays below a corroborated leak case, with human verification visible. Re-importing the bundle preserves the same counts and outcome.

### C · Stale and offline pressure feeds

The JSON sets global ingest to `degraded`. Its flag overlays apply at Dec 1 **18:00**. That application time is Dec 2 00:00 in Bangladesh. The global banner is informational. Apply confidence changes to the affected DMAs individually.

| DMA and sensor | Status and last live time on Dec 1 | Age at 18:00 | Metric flags applied | Latest baseline metric values retained |
| --- | --- | ---: | --- | --- |
| DMA-GUL-014 · SNS-GUL-14A | Stale · 14:32 | 3 h 28 min | `stale`, `estimated` | 706.0 consumption, 778.0 inflow, 21.5 night flow, all observed Dec 1 00:00Z |
| DMA-MDP-007 · SNS-MDP-07B | Offline · 10:05 | 7 h 55 min | `stale` | 555.0 consumption, 715.0 inflow, 23.4 night flow, all observed Dec 1 00:00Z |
| DMA-DHN-003 · SNS-DHN-03 | Live · 18:00 | 0 min | No overlay | 382.5 consumption, 392.0 inflow, 12.4 night flow at Dec 1 00:00Z in C alone |

Daily volumes are kL/day and night flow is kL/h. Preserve event readings and their original times too. For example PE-4401’s 142 kPa belongs to the event that began at 14:00; 14:32 is the sensor's last-live time and 18:00 is the overlay time. The 128 kPa MDP event was on Nov 30. DHN’s fresh health status provides no new kPa reading. The other five DMAs have no sensor status in C; leave their coverage unknown wherever there is no data.

**Pass check.** GUL-014 and MDP-007 remain reviewable on earlier evidence, reports and work orders. They are downgraded individually and cannot show high confidence or auto-dispatch. No observation is created at 18:00 for either DMA. DHN-003 gets no C-specific stale penalty. An operator sees the health status, last-live times, original observation times and a safe next step. The file supplies no recovery update for the affected sensors.

### B+C · Combined replay

Keep DHN-003's burst and **18:00** metric check from B alongside the live sensor status from C. Live status alone provides no hydraulic confirmation of the complaints. Keep the verification-first outcome for DHN-003 and independent degraded confidence for GUL-014 and MDP-007. Apply B and C in either order on the same snapshot. Verify equal source evidence, report counts, retained timestamps and decisions after both replays, and after re-importing either bundle.

### D · Combined demand and loss-like stress in DMA-MDP-007

| UTC day | Consumption, kL/day | Inflow, kL/day | Night flow, kL/h | Apparent loss, kL/day |
| --- | ---: | ---: | ---: | ---: |
| Dec 1 baseline | 555 | 715 | 23.4 | 160 |
| Dec 2 replay | 562 | 725 | 24.1 | 163 |
| Dec 3 replay | 598 | 765 | 24.3 | 167 |

The Dec 2 to Dec 3 increment is +36 consumption and +40 inflow, with just +0.2 night flow. Increased demand is plausible on top of a persistent loss-like imbalance. The brief calls this heat plus a leak, and the file supplies no temperature measurement. Distinguish the demand signature and the sustained elevated night flow and apparent loss. Keep a leak investigation candidate with the school and pressure-survey order as context. Avoid assuming the Dec 1 crew roster still applies.

**Pass check.** The explanation contains both causes as evidence-based possibilities. The last row's demand-like change leaves the sustained loss concern visible.

### E · Case closure and later normalization in DMA-GUL-014

The work-order patch closes **WO-8831** on **Dec 1 20:15**, supplies resolution code `leak_repaired`, and records “Acoustic survey confirmed joint leak; clamped.” Merge by `wo_id`, preserve `crew_lead_night` and the original fields, and audit the status transition with the source time and notes. The metric observation arrives at **Dec 2 00:00**. Compared with Dec 1, consumption rises **706 → 707**, inflow drops **778 → 745**, night flow drops **21.5 → 18.9** and apparent loss drops **72 → 38**. The reading is closer to the early starter observations.

**Pass check.** Show the closed case immediately at its closure time, keep the audit and owner, and refresh the queue again when the later metric normalizes. Preserve other current evidence. Replaying E adds no duplicate audit entry or metric. A closed GUL case does not by itself establish restored pressure feed health.

## 5. Recommended CPU-friendly intelligence

These are implementation proposals. The supplied history and labels are too sparse to estimate real-world accuracy or fit a reliable supervised classifier. Use data-backed rules and simple statistics for the first demo.

| Role | Proposed method | How it changes the queue |
| --- | --- | --- |
| 1. Temporal NRW | Use a trailing per-DMA median and median absolute deviation for night flow and apparent loss. Use prior good daily rows only, with a minimum history and an absolute tolerance floor when typical variation is near zero. Check persistence over consecutive days. Compare movement in inflow and metered consumption to flag an artifact, a demand-like shift or sustained loss-like behavior. | Raises suspected-loss urgency on persistent uplift and widening balance. Routes billing spikes to review and suppresses their contribution to physical-loss confidence. |
| 2. Hydraulic and operational stress | Use pressure severity, recency and verified feed status, with work-order age and supplied SLA as operational context. Use an explicit unavailable state for absent events, stale feeds and missing fields. Start with rules because there are only three pressure events. | Fresh corroboration can strengthen a suspicion. Stale readings downgrade confidence. A time-sensitive work order can remain urgent despite weak physical-loss certainty. |
| 3. Citizen evidence | Normalize Unicode and spacing, map aliases, apply valid `duplicate_of` links and compare recent reports within the same resolved area. Use exact normalized text and symptom keywords for a deterministic first pass. If needed, add short character n-gram overlap and a small Bangla/English/Banglish symptom dictionary for near-duplicates. Compare time and location to prevent distant matches. | Distinct recent symptom clusters can raise verification urgency. Cap repeated social posts and mark vague or ambiguous reports for review. Use agreement with other feeds to increase confidence. |
| 4. Impact and crew ranking | Use a transparent weighted score for role evidence, SLA and impact. Expose each contribution, cap correlated evidence and sort deterministically with an ID tie-break. After ranking, greedily propose the next feasible crew by skill, shift, status and remaining capacity. | Shows why a clinic, hospital, SLA or available crew affects priority and whether the next action is feasible now. Crew availability governs a recommendation and supplies no evidence of a leak. |

**Fusion policy.** Let each role return evidence with source IDs, observation times and availability. Keep urgency separate from confidence. Use simple confidence levels and a review flag. A persistent temporal change plus fresh hydraulic corroboration can raise confidence. A report burst with flat metrics takes the verification path. A billing flag with a negative apparent balance takes the artifact path. A stale or offline feed caps confidence per DMA even if reported impact is urgent. Keep previously recorded readings available with their age. If a role is unavailable, continue with the remaining evidence, show the gap and require review. If fusion itself fails, fall back to a deterministic ranking by active status, SLA and critical-site context using available validated inputs, with a visible review flag. All assignment and dispatch remain operator decisions.

**History extension plan.** A proposed demonstration window is 28 preceding clean daily rows per DMA, staged separately and marked as generated. Derive plausible normal centers and small bounded variation from the starter pack. Avoid drawing normal centers from known artifact rows or obvious abnormal periods. Record the plan and uncertainty for single-day DMAs. Preserve original units and basic constraints such as nonnegative values and night flow below average hourly inflow. Document source assumptions, random seed if used, date range, provenance, and checks. Keep later scenarios and holdouts outside threshold selection. At replay, report the partly synthetic baseline and use only information available by the replay clock. The extension supports demonstration and sensitivity checks. Production thresholds would require representative utility data. No augmented rows have been produced in this phase.

**Evidence to collect later.** Check directional changes and safe actions for A–E, then test duplicate-link removal, ambiguous landmarks, missing inflow, thresholds near the boundary, late arrivals, role failure, and replays repeated or applied out of order. For B, record raw versus effective evidence and rationale for ambiguous reports. For C, record affected confidence before and after, with source timestamps. As a leakage check, strip or scramble all offline tags and confirm live decisions are identical. With so few synthetic positives and controls, report fixture outcomes with evidence and refrain from claiming a general accuracy rate.

## 6. Seven-hour implementation roadmap

This schedule is proposed for one AI/ML owner and two teammates. It starts when implementation begins. Coordinate around one shared ingest and queue contract. The checkpoints are planned outputs for the hackathon, with no current deploy or benchmark results.

| Time | AI/ML owner | Handoff and pass condition | Rubric §16 |
| --- | --- | --- | --- |
| 0:00–0:35 | Agree on evidence inputs, replay time, output reasons, confidence and review semantics. Sketch data flow and use actual source names in the contract. | Give the two teammates example expectations for B and C, a stable evidence shape and case/crew IDs. Agree how queue reasons and health warnings will surface. | Documentation, ingest, intelligence |
| 0:35–1:35 | Profile-normalize inputs in the agreed pipeline, add schema and reference checks, run six invalid cases, and stage labeled extended history. Prepare independent baseline resets and time-ordered replay inputs. | Hand off a clean reproducible baseline. Confirm invalid rows reject with reasons, timestamp and nullable fields retain meaning, and there is no leakage of offline labels. | Data ingest and scenarios (15) |
| 1:35–2:45 | Implement the temporal, hydraulic and citizen evidence roles with deterministic logic. Compare metrics against the same-DMA normal window and record evidence IDs. | Show one loss-like signature, one billing artifact and B's report dedup evidence. Confirm each role can affect the result. | Intelligence and fusion (25) |
| 2:45–3:45 | Combine roles into confidence and queue priority, add impact and crew capacity, and exercise review-first behavior and a role-failure fallback. | Hand off rank, confidence, reason, next action and crew eligibility to the operator workflow. Verify GUL/MDP downgrade under C and DHN retention under B+C. | Intelligence and fusion (25), resilience and safe behavior (15) |
| 3:45–4:50 | Replay A–E and B+C from known snapshots. Run timestamp, idempotence and label leakage checks and capture before/after evidence. | Walk through priority → owner → action → escalation or closure. Use E to show audit and refresh. Confirm no repeated audit on retry and that unsafe suggestions stay in review. | Operator app and case workflow (20), data ingest and scenarios (15), resilience (15) |
| 4:50–5:45 | Support team integration on the normal startup and health path. Verify degraded-mode logs and a fallback run. Agree a fixed, modest workload for the prioritization API. | With teammates, confirm documented launch, loader, health and sanitized ingest, fusion and case logs. Keep benchmark conditions reproducible. | Deployment, observability and load test (15) |
| 5:45–6:30 | Have the team run the load test and record concurrency, request count, duration, latency percentiles and errors. Finish the data note and responsible-design boundaries. | Capture actual results, the architecture diagram and runnable replay steps. Record the machine and workload so the figures can be reproduced. | Deployment (15), documentation and problem understanding (10) |
| 6:30–7:00 | Rehearse the judge's B or C choice plus a B+C tiebreaker and one complete case flow. Reserve the remainder for blockers found in rehearsal. | Demo pack includes the ranked queue, inspectable evidence and caveats, an owned case, one transition, safe degradation, startup and measured load results. | All six dimensions |

Rubric weights total 100. The time blocks list the dimensions each step supports. Parallel teammate work can cover ingest and deployment integration and the operator experience while the AI/ML owner develops and validates the intelligence. Keep the hardest judged behaviors visible early: conflict in B, per-DMA freshness in C, and a human-owned case with audit.
