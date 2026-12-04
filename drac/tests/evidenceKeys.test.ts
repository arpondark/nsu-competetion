import { expect, test } from "bun:test";
import { keyedEvidence } from "../lib/assessment";
import type { EvidenceEntry } from "../lib/types";

const report: EvidenceEntry = {
  code: "citizen.reported_symptoms",
  metric: "reported_symptoms",
  text: "Reported symptoms of low pressure",
  source_ids: ["RPT-1"],
  observed_at: "2025-12-01T14:00:00Z",
};

test("evidence keys distinguish source identities and measurements with the same wording", () => {
  const secondReport = { ...report, source_ids: ["RPT-2"] };
  const laterReport = { ...report, observed_at: "2025-12-01T15:00:00Z" };
  const differentValue = { ...report, value: 0 };
  const entries = [report, secondReport, laterReport, differentValue];
  const keyed = keyedEvidence(entries);

  expect(new Set(keyed.map(({ key }) => key)).size).toBe(entries.length);
  expect(keyedEvidence([...entries].reverse()).map(({ key }) => key))
    .toEqual(keyed.map(({ key }) => key).reverse());
});

test("identical evidence gets occurrence keys without dropping entries or changing source references", () => {
  const first = { ...report, source_ids: ["RPT-2", "RPT-1"] };
  const same = { ...report, source_ids: ["RPT-1", "RPT-2"] };
  const distinct = { ...report, source_ids: ["RPT-3"] };
  const keyed = keyedEvidence([first, same, first]);
  const interleaved = keyedEvidence([distinct, first, same, first]);

  expect(keyed.map(({ item }) => item)).toEqual([first, same, first]);
  expect(first.source_ids).toEqual(["RPT-2", "RPT-1"]);
  expect(keyedEvidence([same])[0].key).toBe(keyed[0].key);
  expect(new Set(keyed.map(({ key }) => key)).size).toBe(3);
  expect(interleaved.slice(1).map(({ key }) => key)).toEqual(keyed.map(({ key }) => key));
});
