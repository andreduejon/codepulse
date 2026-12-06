import { describe, expect, test } from "bun:test";
import { isStaleSnykScan, SNYK_STALE_DAYS, snykStaleDaysLabel, snykStaleDaysOf } from "./stale-scans";

const NOW = Date.parse("2026-03-02T11:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

describe("stale Snyk scans", () => {
  test("a scan older than the days is stale; one exactly that old, newer, or unreadable is not", () => {
    expect(isStaleSnykScan(NOW - 7 * DAY - 1, NOW, 7)).toBe(true);
    expect(isStaleSnykScan(new Date(NOW - 8 * DAY).toISOString(), NOW, 7)).toBe(true);
    expect(isStaleSnykScan(NOW - 7 * DAY, NOW, 7)).toBe(false);
    expect(isStaleSnykScan(NOW - 2 * DAY, NOW, 1)).toBe(true);
    expect(isStaleSnykScan(NOW - 2 * DAY, NOW, 3)).toBe(false);
    expect(isStaleSnykScan("not a date", NOW, 1)).toBe(false);
  });

  test("the menu's values read back as their days; one it doesn't know is the default", () => {
    expect(SNYK_STALE_DAYS.map(snykStaleDaysLabel)).toEqual([
      "1 day",
      "3 days",
      "5 days",
      "7 days",
      "10 days",
      "14 days",
    ]);
    for (const days of SNYK_STALE_DAYS) expect(snykStaleDaysOf(snykStaleDaysLabel(days))).toBe(days);
    expect(snykStaleDaysOf("2 days")).toBe(7);
  });
});
