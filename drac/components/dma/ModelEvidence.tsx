import type { ComponentScores, DmaAssessment, EvidenceEntry } from "@/lib/types";
import { confidence, humanize, number } from "@/lib/operations";
import { formatRiskType } from "@/lib/wording";
import { formatDhakaDateTime } from "@/lib/time";

/**
 * Everything here comes from the backend assessment as returned by GET /priorities and /dmas/{id}:
 * per-role scores and status, evidence codes, fusion confidence steps, alternatives and caveats.
 */

/**
 * Priority factors of policy fusion-v1 with the scoring rules and constants the backend uses
 * (IntelligenceProperties defaults; application.yaml intelligence.*).
 */
const PRIORITY_WEIGHTS: { key: keyof ComponentScores; label: string; weight: number; rule: string; codes: RegExp }[] = [
  { key: "water_anomaly", label: "Water anomaly (temporal role)", weight: 0.30, codes: /^(NIGHT_FLOW|LOSS|DEMAND|CONSUMPTION|DATA_FLAGS|BILLING)/,
    rule: "Night-flow strength = 12 × z-score (max 100); loss volume = extra apparent loss ÷ 1.5 (max 100). Suspected leak = ½ strength + ½ volume (× 0.8 if only night flow moved). Unusual pattern = 20 + 5 × z (max 50). Billing artifact = 0. Normal = 5 × z (max 15), or 20 for a demand surge." },
  { key: "hydraulic", label: "Hydraulic stress (hydraulic role)", weight: 0.25, codes: /^(PRESSURE|NO_PRESSURE|FEED_)/,
    rule: "Worst pressure event: high 85, medium 60, low 30; +10 if still open after 3 h; an ended event halves every 24 h and is ignored after 48 h. No event = 10. Offline feed = no score." },
  { key: "impact", label: "Area impact", weight: 0.20, codes: /^(CRITICAL_SITES|POPULATION)/,
    rule: "Critical sites: hospital 35, clinic 30, school 20 points (max 60), plus 40 × this DMA's population ÷ the largest DMA population. Max 100." },
  { key: "complaint", label: "Citizen reports (reports role)", weight: 0.15, codes: /^(REPORT|NO_REPORTS|SOCIAL)/,
    rule: "Duplicates merged into distinct complaints (themes). Each theme weighs up to 1.5 (social posts count half, +0.1 per extra report). Score = 25 × recent themes (last 6 h) + 10 × older themes (6–72 h), max 100." },
  { key: "urgency", label: "Urgency (work-order SLA)", weight: 0.10, codes: /^(WO_)/,
    rule: "Most urgent open work order: SLA ≤ 24 h → 100, ≤ 48 h → 75, ≤ 72 h → 50, later → 25, plus 1 point per day open (max +20). Max 100." },
];

type RoleKey = "temporal" | "hydraulic" | "reports";

const ROLES: { key: RoleKey; title: string; scoreKey: keyof ComponentScores; method: string }[] = [
  { key: "temporal", title: "Temporal / NRW anomaly", scoreKey: "water_anomaly", method: "Night flow and apparent loss against each DMA's own 28-day baseline (robust z-score, run length)." },
  { key: "hydraulic", title: "Hydraulic stress", scoreKey: "hydraulic", method: "Pressure events and their severity, weighted by how fresh and reliable the sensor feed is." },
  { key: "reports", title: "Citizen reports (BN/EN NLP)", scoreKey: "complaint", method: "Bangla, English and Banglish complaints deduplicated, mapped to DMAs via landmarks, grouped into themes." },
];

/** Which role produced an evidence line, from its code. */
function evidenceRole(code: string): RoleKey | "impact" {
  if (/^(PRESSURE|NO_PRESSURE|FEED_)/.test(code)) return "hydraulic";
  if (/^(REPORT|NO_REPORTS|SOCIAL)/.test(code)) return "reports";
  if (/^(WO_|CRITICAL_SITES|POPULATION|SLA)/.test(code)) return "impact";
  return "temporal";
}

function roleTone(status?: string) {
  return status === "OK" ? "good" : status === "DEGRADED" ? "warn" : "bad";
}

function roleStatusLabel(status?: string) {
  return status === "OK" ? "Working" : status === "DEGRADED" ? "Degraded" : status === "UNAVAILABLE" ? "Unavailable" : humanize(status);
}

function EvidenceList({ rows, empty }: { rows: EvidenceEntry[]; empty: string }) {
  if (!rows.length) return <p className="muted-copy">{empty}</p>;
  return <ul className="limitations">{rows.map((e, i) => (
    <li key={`${e.code}-${i}`}>{e.text}{e.source_ids.length ? <small className="muted-copy"> [{e.source_ids.join(", ")}]</small> : null}</li>
  ))}</ul>;
}

/** Per-role cards: score, status, what the role looks at, and the evidence lines it produced. */
export function ModelEvidencePanels({ assessment }: { assessment: DmaAssessment }) {
  return <div className="model-grid">
    {ROLES.map(({ key, title, scoreKey, method }) => {
      const role = assessment.roles[key];
      const score = assessment.scores[scoreKey] ?? role?.score ?? null;
      const rows = assessment.evidence.filter(e => evidenceRole(e.code) === key);
      const facts: [string, string][] = [];
      if (key === "temporal") {
        if (role && "pattern" in role && role.pattern) facts.push(["Pattern seen", String(role.pattern).split("+").map(formatRiskType).join(" + ")]);
        if (role && "observed_at" in role && role.observed_at) facts.push(["Latest metrics", formatDhakaDateTime(role.observed_at)]);
      }
      if (key === "hydraulic" && role && "sensor_reliability" in role) {
        if ("feed_status" in role && role.feed_status) facts.push(["Pressure feed", humanize(role.feed_status)]);
        if (role.sensor_reliability != null) facts.push(["Sensor reliability", confidence(role.sensor_reliability)]);
      }
      if (key === "reports" && role && "total_reports" in role) {
        if (role.total_reports != null) facts.push(["Reports in scope", String(role.total_reports)]);
        if (role.distinct_themes != null) facts.push(["Distinct complaints", String(role.distinct_themes)]);
      }
      if (role?.version) facts.push(["Version", role.version]);
      return <section className="ops-panel model-card" key={key}>
        <div className="ops-section-head"><h2>{title}</h2></div>
        <div className="model-content">
          <div className="model-top">
            <strong>{score == null ? "—" : number(score)} <small>/ 100</small></strong>
            <span className="ops-tag" data-tone={roleTone(role?.status)}>{roleStatusLabel(role?.status)}</span>
          </div>
          {score != null && <meter min={0} max={100} value={score} aria-label={`${title} score`} />}
          {score == null && <p className="console-notice" role="status">No score this run. Its {Math.round((PRIORITY_WEIGHTS.find(w => w.key === scoreKey)?.weight ?? 0) * 100)} % priority weight was shared across the other factors.</p>}
          <p className="muted-copy">{method}</p>
          {!!facts.length && <dl className="ops-readings">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
          <h3>Evidence from this role</h3>
          <EvidenceList rows={rows} empty="This role reported no evidence for this area." />
        </div>
      </section>;
    })}
  </div>;
}

/** Parses a fusion step like "hydraulic stress agrees (+0.2)" or "... (x0.7)". */
function confidenceStep(reason: string): { text: string; effect: string; tone: "up" | "down" | "base" | "cap" | "skip" } {
  const m = reason.match(/^(.*)\(([^()]*)\)\s*$/);
  const text = (m ? m[1] : reason).trim();
  const effect = m ? m[2].trim() : "";
  if (/^capped/i.test(reason)) return { text: reason, effect: "", tone: "cap" };
  if (/^\+/.test(effect)) return { text, effect, tone: "up" };
  if (/^[x×]/.test(effect) || /^-/.test(effect)) return { text, effect, tone: "down" };
  return { text, effect, tone: "base" };
}

/** Fusion: hypotheses, confidence build-up, disagreements and the priority arithmetic. */
export function FusionEvidence({ assessment: a }: { assessment: DmaAssessment }) {
  const available = PRIORITY_WEIGHTS.filter(w => a.scores[w.key] != null);
  const wsum = available.reduce((s, w) => s + w.weight, 0);
  const rows = PRIORITY_WEIGHTS.map(w => {
    const score = a.scores[w.key];
    const eff = score == null || !wsum ? 0 : w.weight / wsum;
    return { ...w, score, eff, points: score == null ? null : score * eff };
  });
  const total = rows.reduce((s, r) => s + (r.points ?? 0), 0);

  // Mirrors ConfidenceCalculator: agreement × freshness × completeness, capped at 0.95.
  // Only the LOWEST freshness factor (feed stale / offline / no sensor / flagged metrics) is applied.
  const isFreshness = (t: string) => /pressure feed|no pressure sensor|metric data flagged/i.test(t);
  const mult = (e: string) => Number(e.replace(/^[x×]/, ""));
  const rawSteps = a.confidence_reasons.map(confidenceStep);
  const freshVals = rawSteps.filter(st => isFreshness(st.text) && st.tone === "down").map(st => mult(st.effect));
  const freshness = freshVals.length ? Math.min(...freshVals) : 1;
  // index of the single freshness step that is applied (the first one with the lowest factor)
  const appliedFresh = rawSteps.findIndex(st => isFreshness(st.text) && st.tone === "down" && mult(st.effect) === freshness);
  const steps = rawSteps.map((st, i) =>
    !(isFreshness(st.text) && st.tone === "down") || i === appliedFresh
      ? st
      : { ...st, tone: "skip" as const, effect: `${st.effect} not applied (lower freshness factor used)` });
  const agreement = rawSteps.reduce((acc, st) => {
    const base = st.effect.match(/agreement base ([\d.]+)/);
    if (base) return Number(base[1]);
    if (st.tone === "up") return acc + Number(st.effect.replace("+", ""));
    return acc;
  }, /disagree/.test(a.confidence_reasons.join(" ")) ? 0.5 : /billing-artifact/.test(a.confidence_reasons.join(" ")) ? 0.8 : /within baseline/.test(a.confidence_reasons.join(" ")) ? 0.9 : 0.7);
  const completenessStep = rawSteps.find(st => /modules unavailable/.test(st.text));
  const completeness = completenessStep ? mult(completenessStep.effect) : 1;
  const rawConf = Math.min(1, agreement) * freshness * completeness;
  const supported = a.alternatives_considered.filter(x => x.supported);
  const ruledOut = a.alternatives_considered.filter(x => !x.supported);

  // Where the signals disagree or are missing, from fusion's own outputs.
  const conflicts: string[] = [
    ...a.confidence_reasons.filter(r => /disagree|conflict|flat|but /i.test(r)),
    ...(["temporal", "hydraulic", "reports"] as RoleKey[])
      .filter(k => a.roles[k] && a.roles[k].status !== "OK")
      .map(k => a.roles[k].status === "UNAVAILABLE"
        ? `${ROLES.find(r => r.key === k)?.title} is unavailable, so fusion ranked on the remaining roles and redistributed its weight`
        : `${ROLES.find(r => r.key === k)?.title} is degraded (its input data is flagged), so its result is used with lower confidence`),
    ...(supported.length > 1 ? [`More than one cause fits the data: ${supported.map(x => formatRiskType(x.type).toLowerCase()).join(" and ")}`] : []),
  ];

  const feed = a.data_freshness.pressure_feed;
  const missingRoles = (["temporal", "hydraulic", "reports"] as RoleKey[]).filter(k => a.roles[k]?.status === "UNAVAILABLE");
  const reviewRules = [
    { rule: "Confidence below 60 %", now: `confidence is ${confidence(a.confidence)}`, hit: a.confidence < 0.6 },
    { rule: "Pattern that always needs a person (report-driven, data artifact, unclassified)", now: `pattern is ${formatRiskType(a.risk_type).toLowerCase()}`, hit: ["report_driven_suspicion", "reports_need_verification", "data_artifact", "likely_data_artifact", "unclassified"].includes(a.risk_type) },
    { rule: "An intelligence role is unavailable", now: missingRoles.length ? `${missingRoles.join(", ")} unavailable` : "all 3 roles available", hit: missingRoles.length > 0 },
    { rule: "Pressure feed stale or offline", now: `feed is ${feed}`, hit: feed === "stale" || feed === "offline" },
  ];

  return <section className="ops-panel">
    <div className="ops-section-head"><h2>How the decision was made</h2><span className="ops-tag" data-tone={a.review_required ? "warn" : "good"}>{a.review_required ? "Human review required" : "No review flag"}</span></div>
    <div className="model-content">
      <p><strong>Decision</strong> · {formatRiskType(a.risk_type)} · {a.recommended_action}</p>

      <h3>Hypotheses considered</h3>
      {a.alternatives_considered.length ? <ul className="limitations">
        {supported.map(x => <li key={x.type}><strong>{formatRiskType(x.type)}</strong>: supported, {x.supported}</li>)}
        {ruledOut.map(x => <li key={x.type}><strong>{formatRiskType(x.type)}</strong>: ruled out, {x.ruled_out}</li>)}
      </ul> : <p className="muted-copy">No alternative causes were evaluated for this area.</p>}

      <h3>Where signals disagree or are missing</h3>
      {conflicts.length ? <ul className="limitations">{conflicts.map(c => <li key={c}>{c}</li>)}</ul> : <p className="muted-copy">All available roles agree; no role is missing.</p>}

      <h3>Human review check</h3>
      <p className="muted-copy">Fusion flags an area for human review (no crew may be sent without a person confirming the evidence) if <strong>any</strong> rule below is triggered. Confidence levels: high ≥ 75 %, medium 50–75 %, low &lt; 50 %.</p>
      <ul className="review-rules">
        {reviewRules.map(r => <li key={r.rule} data-hit={r.hit || undefined}>
          <span aria-hidden="true">{r.hit ? "●" : "○"}</span>
          <span><strong>{r.rule}</strong><small> · {r.now}</small></span>
          <b>{r.hit ? "triggered" : "passed"}</b>
        </li>)}
      </ul>
      <p className={a.review_required ? "console-notice" : "muted-copy"} role="status">{a.review_required ? `Result: human review required (${reviewRules.filter(r => r.hit).length} rule${reviewRules.filter(r => r.hit).length === 1 ? "" : "s"} triggered).` : "Result: no review flag. A person still decides whether to assign a crew."}</p>

      <h3>How confidence was built ({confidence(a.confidence)}, {a.confidence_level})</h3>
      {steps.length ? <ol className="confidence-steps">
        {steps.map((s, i) => <li key={i} data-tone={s.tone}><span>{s.text}</span>{s.effect && <b>{s.effect}</b>}</li>)}
      </ol> : <p className="muted-copy">No confidence steps returned.</p>}
      {!!steps.length && <p className="priority-total">
        agreement {Math.min(1, agreement).toFixed(2)} × freshness {freshness.toFixed(2)} × completeness {completeness.toFixed(2)} = {rawConf.toFixed(2)}
        {rawConf > 0.95 ? " → capped at 0.95" : ""} → <b>{confidence(a.confidence)}</b> ({a.confidence_level}: high ≥ 75 %, medium 50–75 %, low &lt; 50 %)
      </p>}

      <h3>How the priority score of {number(a.priority_score)} / 100 was calculated</h3>
      <p className="muted-copy">Priority = sum of (factor score × weight). Policy {a.policy_version}. A factor without data is left out and the remaining weights are scaled up so they still add to 100 %{rows.some(r => r.score == null) ? ` (here: ${rows.filter(r => r.score == null).map(r => r.label.split(" (")[0].toLowerCase()).join(", ")} had no data, so each other weight was divided by ${wsum.toFixed(2)})` : ""}.</p>
      <ol className="priority-breakdown">
        {rows.map(r => {
          const ev = a.evidence.filter(e => r.codes.test(e.code));
          return <li key={r.key} data-missing={r.score == null || undefined}>
            <div className="priority-line">
              <strong>{r.label}</strong>
              <span className="priority-math">
                {r.score == null
                  ? <>no data · weight {Math.round(r.weight * 100)} % redistributed</>
                  : <>{number(r.score)} × {(r.eff * 100).toFixed(1)} %{r.eff.toFixed(3) !== r.weight.toFixed(3) ? <small> (base {Math.round(r.weight * 100)} %)</small> : null} = <b>{r.points!.toFixed(1)} pts</b></>}
              </span>
            </div>
            {r.score != null && <div className="priority-bar" aria-hidden="true"><span style={{ width: `${Math.min(100, (r.points! / Math.max(total, 1)) * 100)}%` }} /></div>}
            <details>
              <summary>How the {r.label.split(" (")[0].toLowerCase()} score is worked out{ev.length ? ` · ${ev.length} evidence line${ev.length === 1 ? "" : "s"}` : ""}</summary>
              <p className="muted-copy">{r.rule}</p>
              <EvidenceList rows={ev} empty="No evidence lines for this factor." />
            </details>
          </li>;
        })}
      </ol>
      <p className="priority-total">
        {rows.filter(r => r.points != null).map(r => r.points!.toFixed(1)).join(" + ")} = <b>{total.toFixed(1)}</b>
        {a.priority_score != null && Math.abs(total - a.priority_score) > 0.15 && <span className="muted-copy"> (engine reported {number(a.priority_score)})</span>}
      </p>

      {!!a.caveats.length && <><h3>Caveats</h3><ul className="limitations">{a.caveats.map(c => <li key={c}>{c}</li>)}</ul></>}
      {!!a.human_decides.length && <><h3>Left for people to decide</h3><ul className="limitations">{a.human_decides.map(c => <li key={c}>{c}</li>)}</ul></>}
    </div>
  </section>;
}
