import { describe, expect, test } from "bun:test";
import {
  formatDhakaDateTime,
  formatRelativeToSimClock,
  formatUtcTooltip,
} from "../lib/time";

describe("Dhaka UTC+6 time formatting", () => {
  test("converts UTC midnight boundary to Dhaka time with date", () => {
    expect(formatDhakaDateTime("2025-12-01T18:00:00Z")).toBe(
      "2 Dec, 00:00 Dhaka"
    );
    expect(formatDhakaDateTime("2025-12-01T14:32:00Z")).toBe(
      "1 Dec, 20:32 Dhaka"
    );
  });

  test("formats UTC tooltip cleanly", () => {
    expect(formatUtcTooltip("2025-12-01T14:32:00Z")).toBe(
      "2025-12-01 14:32 UTC"
    );
  });

  test("computes relative time against simulated clock", () => {
    expect(
      formatRelativeToSimClock(
        "2025-12-01T14:00:00Z",
        "2025-12-01T18:00:00Z"
      )
    ).toBe("4 h ago");
  });
});
