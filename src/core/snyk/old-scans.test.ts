import { describe, expect, test } from "bun:test";
import { isOldSnykScan, SNYK_OLD_SCAN_DAYS, snykOldScanDaysLabel, snykOldScanDaysOf } from "./old-scans";

const NOW = Date.parse("2026-03-02T11:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

describe("old Snyk scans", () => {
  test("a scan older than the days is old; one exactly that old, newer, or unreadable is not", () => {
    expect(isOldSnykScan(NOW - 7 * DAY - 1, NOW, 7)).toBe(true);
    expect(isOldSnykScan(new Date(NOW - 8 * DAY).toISOString(), NOW, 7)).toBe(true);
    expect(isOldSnykScan(NOW - 7 * DAY, NOW, 7)).toBe(false);
    expect(isOldSnykScan(NOW - 2 * DAY, NOW, 1)).toBe(true);
    expect(isOldSnykScan(NOW - 2 * DAY, NOW, 3)).toBe(false);
    expect(isOldSnykScan("not a date", NOW, 1)).toBe(false);
  });

  test("the menu's values read back as their days; one it doesn't know is the default", () => {
    expect(SNYK_OLD_SCAN_DAYS.map(snykOldScanDaysLabel)).toEqual([
      "1 day",
      "3 days",
      "5 days",
      "7 days",
      "10 days",
      "14 days",
    ]);
    for (const days of SNYK_OLD_SCAN_DAYS) expect(snykOldScanDaysOf(snykOldScanDaysLabel(days))).toBe(days);
    expect(snykOldScanDaysOf("2 days")).toBe(7);
  });
});
