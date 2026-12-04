# Multilingual complaint intelligence validation

## What the role does

The role finds reported service symptoms, resolves supported locations, groups likely copies, and scores the remaining recent evidence. It runs offline on CPU using Unicode processing, a small phrase dictionary, point-in-polygon checks and sparse character TF-IDF. A score describes complaint activity and the quality of its support. It cannot establish that a leak exists or give a probability of leakage.

## Text and symptom dictionary

Normalize to Unicode NFKC, case-fold Latin text, convert decimal digits such as `২৭` to `27`, and turn punctuation and spacing into single spaces. Retain Bengali letters and combining marks. Remove join controls and byte-order marks. Keep original and normalized text in evidence and apply the same rules regardless of the source language label. For example, the supplied report labeled `en` with “pani kom” still yields low pressure.

| Category | English examples | Bangla examples | Banglish examples |
| --- | --- | --- | --- |
| Low water pressure | low pressure, pressure is very low, trickle | পানির চাপ কম, চাপ একদম কম | pani kom, chap onek kom, panir chap kom |
| No water supply | no water, line dry, water supply off | পানি নেই, পানি আসে না | pani nai, pani ashe na |
| Suspected leakage | pipe leak, burst pipe, leaking pipe | পাইপ ফেটেছে, লিক | pipe fete, pani leak |
| Waterlogging | waterlogging, flooded road | জলাবদ্ধতা, পানি জমে | jolaboddhota |
| Other service concern | dirty water, water smells | ঘোলা পানি, নোংরা পানি | nongra pani |
| Ambiguous or unknown | Empty or vague text, negated-only matches, competing alternatives | জলাবদ্ধতা না পানি নেই | Vague transliteration without a supported symptom phrase |

The full dictionary lives in [complaints.py](../ai/models/complaints.py). The matcher prefers whole phrases and records each term and its status. Disjoint symptoms can coexist. Simple local negation such as “no leak” is tracked and excluded from positive evidence. When an alternative marker connects competing symptoms, the reported terms remain visible, and that ambiguous report contributes no symptom points. Waterlogging and lack of water are separate from a claimed visible leak.

## Location policy

1. Look up valid hints against the master. Find whole canonical names and aliases in the structured landmark and complaint text. Use the longest match at overlapping spans, while checking distinct mentions separately. Pipe-separated aliases support Bangla, English and Banglish spellings.
2. Intersect the candidate DMA sets from independent location signals. A single agreed candidate resolves. Disjoint sets expose conflict, and multiple viable candidates stay unresolved. Numbered aliases that share a prefix across DMAs can identify a broad area. For example, “Mirpur” alone leaves both Mirpur-10 and Mirpur-12 possible.
3. When valid coordinates and polygons are available, use point-in-polygon matching in GeoJSON longitude, latitude order, including support for holes. Only GUL-014 and MDP-007 have supplied polygons. A point outside supplied geometry contributes no DMA because coverage is incomplete. A geographic match that conflicts with a reliable hint or named location sends the report to review.
4. Keep unresolved records and the reasons in the batch output. Where candidates exist, expose the records for DMA review without adding them to any DMA's raw count or score.

## Deduplication and clustering

| Stage | Default policy |
| --- | --- |
| Ingestion | Compare visible records by `report_id`. Identical copies collapse. Conflicting as-of payloads for one ID require upstream resolution. |
| Explicit link | Accept a visible target at or before the source timestamp when both resolve to the same DMA. Resolve chains to a surviving anchor. Cycles and links to missing, newer or conflicting targets stay visible as invalid references. |
| Exact match | Require the same normalized text and recognized symptom set, compatible location, and at most 30 minutes between the two reports in one DMA. A likely link also needs the same channel and either specific shared location evidence or at least five matching tokens in the normalized text. Short generic wording such as “no water” stays separate when there is only DMA-level location evidence. |
| Near match | After the exact stage, compare character TF-IDF for eligible anchors within the same DMA. Require at least 0.82 cosine similarity, the same recognized symptoms, compatible location and a 30-minute gap at most. A likely link also requires the same channel and specific shared location evidence, either an actual landmark match or coordinates within 150 m. |

Pairs with two precise but disjoint landmark matches or coordinates farther than 150 m stay separate. Within each likely-match stage, a linked report does not become a new anchor that can pull in a chain of other similar texts. Earlier anchors survive. Ties favor higher similarity, then a shorter time gap and stable ID. Invalid explicit references remain reviewable and are excluded from automatic likely-link stages. A below-threshold comparison can be shown for transparency. Candidate counts are the number of reports with at least one candidate for that stage. The effective count is the number of surviving anchors in the recent window, including any vague anchors.

For each DMA's surviving corpus, use overlapping character n-grams of length 2 to 4. With `N` documents and `df(g)` documents containing gram `g`:

```text
TF(g, d) = 1 + ln(count of g in report d)       [for grams present]
IDF(g)   = 1 + ln((1 + N) / (1 + df(g)))
weight(g, d) = TF(g, d) × IDF(g)
cosine(a, b) = sum(weight(g,a) × weight(g,b)) / (norm(a) × norm(b))
```

Character overlap catches minor spelling differences and reused phrases. It is not a translation model. A shared phrase can come from a common description of the same service issue, multiple people using a short standard phrase, one person using multiple channels, or a repost. Similar wording does not establish identity. Effective anchors are evidence groups, with no assumption of unique people or households.

Related anchors cluster by DMA and symptom within two hours of the first cluster member. A multi-symptom report can appear in several display clusters but contributes to the score once. Recent counts use six hours and the lookup context defaults to 48 hours. An explicit or likely duplicate of an earlier anchor does not make that anchor recent. Available-at and replay checks exclude future and late reports.

## Scoring and reliability

Take the maximum relevance of a single effective recent anchor's symptoms: suspected leakage `1.0`, no supply `0.9`, low pressure `0.8`, other concern `0.35`, waterlogging `0.25`, and ambiguous or unknown `0`.

```text
units per recent anchor = maximum symptom relevance × 2^(-age hours / 3)
evidence units = min(sum of social units, 2) + sum of other channel units
symptom evidence points = 90 × min(evidence units / 4, 1)
channel points = 10 if a concrete recent symptom cluster spans ≥2 channels, else 0
score = min(symptom evidence points + channel points, 100)
```

The channel bonus is added once for corroboration, using effective anchors only. It is a weak evidence signal and does not verify independent sources. A purely social burst has a maximum score of 45 under the defaults. Thresholds, weights, windows and decay support a demonstration. The starter volume is too sparse to establish a normal reporting rate. No statistical confidence is asserted.

- `moderate` marks identifiable recent evidence with a channel bonus and no duplicate-heavy, unresolved or invalid-link condition. `limited` marks identifiable evidence with weaker support.
- `low` covers duplicate-heavy, unresolved-only or vague-only evidence. A group is duplicate-heavy when at least three recent reports share one anchor. In B, low reliability coexists with a positive concern score.
- `no_reports` and score zero mean the available window supplied no current DMA complaint activity. Service condition remains unknown. `unavailable` with a null score means no current usable feed. Vague, ambiguous, unresolved or duplicate-only data can also produce a null score.

## Actual eight-DMA baseline

Replay clock is **Dec 1, 2025, 18:00 UTC**. Recent counts cover six hours. Context counts cover 48 hours.

| DMA | Context reports | Recent raw | Explicit links | Effective recent | Recent clusters | Score | State / reliability |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| DMA-BRD-005 | 0 | 0 | 0 | 0 | 0 | 0 | no reports / unavailable |
| DMA-DHN-003 | 0 | 0 | 0 | 0 | 0 | 0 | no reports / unavailable |
| DMA-GUL-014 | 3 | 3 | 1 | 2 | 1 | 33.4353 | current / moderate |
| DMA-JTR-002 | 0 | 0 | 0 | 0 | 0 | 0 | no reports / unavailable |
| DMA-MDP-007 | 1 | 0 | 0 | 0 | 0 | 0 | no reports / unavailable |
| DMA-MDP-019 | 0 | 0 | 0 | 0 | 0 | 0 | no reports / unavailable |
| DMA-MOT-012 | 0 | 0 | 0 | 0 | 0 | 0 | no reports / unavailable |
| DMA-UTT-011 | 0 | 0 | 0 | 0 | 0 | 0 | no reports / unavailable |

For the baseline GUL-014 cluster, RPT-1003 is explicitly linked to RPT-1001. The two remaining low-pressure anchors arrive via social and app channels. MDP-007's Banglish report resolves and is retained as context. DHN-003's baseline report is older than the context window.

## Scenario B before and after

The supplied burst arrived between **17:00 and 17:18 UTC**. All ten reports resolved to DHN-003. The actual gazetteer resolved the missing hints on B-0005, B-0007 and B-0009 using their `Dhanmondi 27` landmark. No map polygon is needed for this assignment.

| DHN-003 at the same replay clock | Before B | After B |
| --- | ---: | ---: |
| Recent raw reports | 0 | 10 |
| Explicit links | 0 | 4 |
| Candidates after explicit linkage | 0 | 6 |
| Additional exact-match candidates | 0 | 0 |
| Additional near-duplicate candidates above threshold | 0 | 0 |
| Likely links accepted | 0 | 0 |
| Effective recent evidence groups | 0 | 6 |
| Scorable effective groups | 0 | 4 |
| Recent symptom clusters | 0 | 3 |
| Complaint score | 0 | 71.9324 |
| Reliability | unavailable | low |

- B-0002, B-0003, B-0008 and B-0010 link to B-0001. Those five raw reports share one anchor. The cross-language explicit link is accepted without needing text similarity.
- B-0005 and B-0001 cluster under no water. B-0005's character similarity to the Bengali anchor was 0.0291, below 0.82, so it remains a separate candidate. The algorithm does not infer that two reports about no water are the same post.
- B-0004 and B-0007 cluster under low pressure and provide the app and call-center channel bonus. Their text similarity was 0.0000, and they remain separate anchors.
- B-0006 mentions both waterlogging and lack of water as alternatives. B-0009 is vague. They are the two ambiguous or unknown anchors and contribute zero symptom units. The 61.9324 symptom points plus the 10-point channel bonus explain the final score.
- An independent fixture with “apartment block” versus “apartment blok” produces cosine 0.9155, passes the same-channel and shared landmark gates, and reduces the two reports to one likely evidence group.
- Re-importing or shuffling B produced the same result. In B+C, both application orders produced identical complaint and hydraulic results. Pressure-feed degradation did not remove complaint evidence or create a new pressure measurement. B's flat metric overlay stays separate for later fusion.

## Example JSON excerpt

Selected fields from the actual post-B output, with one illustrative report's evidence.

```json
{
  "dma_id": "DMA-DHN-003",
  "role": "citizen_complaints",
  "replay_at": "2025-12-01T18:00:00Z",
  "observed_at": "2025-12-01T17:18:00Z",
  "risk_score": 71.9324,
  "component_scores": {
    "recent_symptom_evidence": 61.9324,
    "channel_corroboration": 10.0
  },
  "reliability": "low",
  "data_status": "current",
  "review_required": true,
  "raw_report_count": 10,
  "explicit_duplicate_count": 4,
  "likely_duplicate_count": 0,
  "effective_report_count": 6,
  "cluster_count": 3,
  "evidence": [
    {
      "report_id": "RPT-B-0005",
      "observed_at": "2025-12-01T17:06:00Z",
      "symptoms": ["no_water_supply"],
      "location": {
        "dma_id": "DMA-DHN-003",
        "status": "resolved",
        "methods": ["complaint_text:canonical_landmark", "landmark_field:canonical_landmark"]
      },
      "duplicate": {
        "kind": "none",
        "effective_root_id": "RPT-B-0005"
      }
    }
  ],
  "policy_version": "citizen-complaints-v1"
}
```

## Tests and integration

Run from the workspace root with the same Python runtime as Phases 2–4.

```text
python -B -m unittest discover -s ai/tests -v
```

**89 tests passed**, comprising all 60 unchanged prior tests and 29 complaint tests. Independent tests cover the three text forms, resolution conflicts, duplicates and cycles, similarity, conservative clustering, score bounds, point-in-time filtering and strict JSON. Replay tests cover all eight DMAs, actual B counts and locations, B+C, ordered and shuffled input, re-importing, and source preservation.

See the [backend contract](ai_contract.md) for the typed records, evidence shape, feed availability and unresolved review list. For future fusion, use symptoms, time and location with reliability separate from score. A burst with stable hydraulic or temporal evidence can be sent for verification. Score and supporting evidence should be available to the operator alongside the original counts.

## Known limitations

- The phrase dictionary has limited coverage of regional spellings, morphology, narrative context and negation. Character similarity can miss cross-script paraphrases or group copied phrases from independent reports. No real-world NLP accuracy has been measured.
- The gazetteer is incomplete and polygons cover two of eight DMAs. Resolved DMA membership is area-level evidence. It cannot determine a household, verified reporter identity or pipe location.
- The six-hour window, source weights, duplicate cap and candidate thresholds are transparent choices for the demo. Real deployment needs labeled examples, channel bias checks and feedback on false merges.
- Per-DMA pair comparisons are limited to the configured time window. Dense bursts still increase pair work, and history outside the supplied lookup window cannot resolve an explicit target. Missing reports or feeds leave a service-coverage gap. Original report text is sensitive in live operations and should be confined to authorized evidence views.
