import type { DmaAssessment, ModelEvidence } from "@/lib/types";
import { confidence, humanize, number } from "@/lib/operations";
import { formatRiskType } from "@/lib/wording";
import { formatDhakaDateTime } from "@/lib/time";

const models = [
  ["temporal", "Temporal Anomaly Intelligence", "water_anomaly", "temporal"],
  ["hydraulic", "Hydraulic Stress Intelligence", "hydraulic", "hydraulic"],
  ["citizen_nlp", "Multilingual Citizen NLP", "complaint", "reports"],
] as const;

function evidenceValue(value: unknown): string {
  if (typeof value === "number") return number(value);
  if (typeof value === "string") return value.includes("T") && value.endsWith("Z") && Number.isFinite(Date.parse(value)) ? formatDhakaDateTime(value) : humanize(value);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.map(evidenceValue).join(", ") || "None";
  if (value && typeof value === "object") return Object.entries(value).map(([name, entry]) => `${humanize(name)}: ${evidenceValue(entry)}`).join(" · ");
  return "Unavailable";
}

export function EvidenceRows({ rows, empty }: { rows?: ModelEvidence[]; empty: string }) {
  return rows?.length ? <ul className="evidence-rows">{rows.map((entry, i) => (
    <li key={`${entry.code}-${i}`}><details><summary>{humanize(entry.code)} <small>{humanize(entry.source)}</small></summary>
      <dl>{Object.entries(entry.detail).map(([key, value]) => <div key={key}><dt>{humanize(key)}</dt><dd>{evidenceValue(value)}</dd></div>)}</dl>
    </details></li>
  ))}</ul> : <p className="muted-copy">{empty}</p>;
}

export function ModelEvidencePanels({ assessment }: { assessment: DmaAssessment }) {
  const detail = assessment.data_freshness.prediction;
  return <div className="model-grid">
    {models.map(([key, title, scoreKey, alias]) => {
      const result = detail?.model_results[key];
      const score = result?.score ?? assessment.scores[scoreKey];
      const state = result?.status ?? assessment.roles[alias]?.status;
      return <section className="ops-panel model-card" key={key}>
        <div className="ops-section-head"><h2>{title}</h2></div>
        <div className="model-content">
          <div className="model-top"><strong>{number(score)} <small>/ 100</small></strong><span className="ops-tag" data-tone={state === "operational" ? "good" : state === "degraded" ? "warn" : "bad"}>{humanize(state)}</span></div>
          {score != null && <meter min={0} max={100} value={score} aria-label={title + " score"} />}
          <p>Reliability {confidence(result?.reliability)} · {formatDhakaDateTime(result?.observation_timestamp)}</p>
          <h3>Supporting evidence</h3><EvidenceRows rows={result?.supporting_evidence} empty="No supporting evidence available." />
          <h3>Conflicting evidence</h3><EvidenceRows rows={result?.contradictory_evidence} empty="No conflicting evidence reported." />
          <h3>Data limitations</h3><ul className="limitations">{[...(result?.missing_evidence ?? []).map(humanize), ...(result?.limitations ?? [])].map((entry) => <li key={entry}>{entry}</li>)}</ul>
          {!result?.limitations?.length && !result?.missing_evidence?.length && <p className="muted-copy">No limitations reported.</p>}
        </div>
      </section>;
    })}
  </div>;
}

export function FusionEvidence({ assessment }: { assessment: DmaAssessment }) {
  const fused = assessment.data_freshness.prediction;
  return <section className="ops-panel">
    <div className="ops-section-head"><h2>How the decision was made</h2></div>
    <div className="model-content">
      <p><strong>Primary hypothesis</strong> · {formatRiskType(fused?.primary_pattern ?? assessment.risk_type)}</p>
      {!!assessment.alternatives_considered.length && <p><strong>Other hypotheses</strong> · {assessment.alternatives_considered.map(a => formatRiskType(a.type)).join(" · ")}</p>}
      <p><strong>Action reasoning</strong> · {(fused?.review_reasons.length ? fused.review_reasons : assessment.confidence_reasons).map(humanize).join(" · ") || "No decision reason returned."}</p>
      <h3>Conflicting signals</h3><EvidenceRows rows={fused?.conflicting_evidence} empty="No conflicts returned by fusion." />
      <details><summary>Model weights, confidence adjustments and priority factors</summary>
        <dl className="ops-readings">
          <div><dt>Effective model weights</dt><dd>{evidenceValue(fused?.effective_role_weights)}</dd></div>
          <div><dt>Confidence adjustments and shared evidence</dt><dd>{evidenceValue(fused?.confidence_components)}</dd></div>
          <div><dt>Operational impact factors</dt><dd>{evidenceValue(fused?.impact_components)}</dd></div>
          <div><dt>Priority score</dt><dd>{number(assessment.priority_score)}</dd></div>
        </dl>
      </details>
    </div>
  </section>;
}
