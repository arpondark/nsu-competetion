import { expect, test } from "bun:test";
import { formatScore } from "../lib/assessment";
import { placeholderAssessment } from "../lib/adapters";

test("measured zero stays distinct from missing evidence", () => {
  expect(formatScore(0)).toBe("0");
  expect(formatScore(null)).toBe("Unavailable");
  expect(formatScore(undefined)).toBe("Unavailable");
});

test("a missing assessment carries no priority, role score or confidence", () => {
  const assessment = placeholderAssessment("DMA-GUL-014");
  expect(assessment.pending).toBe(true);
  expect(assessment.priority_score).toBeNull();
  expect(assessment.confidence).toBeNull();
  expect(assessment.confidence_level).toBe("unavailable");
  expect(Object.values(assessment.scores)).toEqual([null, null, null, null, null]);
});
