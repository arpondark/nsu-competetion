import { describe, expect, test } from "bun:test";
import {
  CASE_STATUS_LABELS,
  CONFIDENCE_LEVEL_LABELS,
  FEED_STATE_LABELS,
  RESOLUTION_CODES,
  RISK_TYPE_LABELS,
  WORK_ORDER_LABELS,
  findBannedWords,
} from "../lib/wording";
import { MOCK_ASSESSMENTS } from "../lib/mocks";

describe("wording discipline", () => {
  test("approved risk labels contain no banned words", () => {
    for (const label of Object.values(RISK_TYPE_LABELS)) {
      expect(findBannedWords(label)).toEqual([]);
    }
  });

  test("work order, status, confidence, feed, and resolution labels contain no banned words", () => {
    const allLabels = [
      ...Object.values(WORK_ORDER_LABELS),
      ...Object.values(CASE_STATUS_LABELS),
      ...Object.values(CONFIDENCE_LEVEL_LABELS),
      ...Object.values(FEED_STATE_LABELS),
      ...RESOLUTION_CODES.map((c) => c.label),
    ];
    for (const label of allLabels) {
      expect(findBannedWords(label)).toEqual([]);
    }
  });

  test("illegal_connection_review maps to Connection review (category only)", () => {
    expect(WORK_ORDER_LABELS.illegal_connection_review).toBe(
      "Connection review (category only)"
    );
  });

  test("mock assessments contain no banned words in UI-facing text", () => {
    for (const item of MOCK_ASSESSMENTS) {
      expect(findBannedWords(item.recommended_action)).toEqual([]);
      for (const ev of item.evidence) {
        expect(findBannedWords(ev.text)).toEqual([]);
      }
      for (const caveat of item.caveats) {
        expect(findBannedWords(caveat)).toEqual([]);
      }
      if (item.explanation?.en) {
        expect(findBannedWords(item.explanation.en)).toEqual([]);
      }
    }
  });

  test("findBannedWords catches prohibited terms", () => {
    expect(findBannedWords("Suspected water theft")).toEqual(["theft"]);
    expect(findBannedWords("Illegal connection confirmed leak")).toEqual([
      "illegal",
      "confirmed leak",
    ]);
    expect(findBannedWords("Culprit identified for fraud")).toEqual([
      "fraud",
      "culprit",
    ]);
  });
});
