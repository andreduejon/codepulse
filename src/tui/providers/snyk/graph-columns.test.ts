import { describe, expect, test } from "bun:test";
import { SNYK_ID } from "../../../core/snyk/id";
import type { SnykScanResult } from "../../../core/snyk/types";
import { UNCOMMITTED_PLACEHOLDER } from "../../constants";
import { severityColumnWidth, snykGraphColumns, snykScanLabel, snykScanTimeTip } from "./graph-columns";

const scan = (partial = false): SnykScanResult => ({
  sha: "a".repeat(40),
  scannedAt: "2026-08-21T10:00:00.000Z",
  includesDev: true,
  dependencyProjects: [],
  counts: { critical: 0, high: 0, medium: 0, low: 0 },
  findings: [],
  ...(partial ? { partial: true, failedProjects: 1 } : {}),
});

describe("snykScanLabel", () => {
  test("keeps the scan date for partial and complete scans", () => {
    expect(snykScanLabel(scan(true))).toBe(snykScanLabel(scan()));
    expect(snykScanLabel(scan())).not.toBe(UNCOMMITTED_PLACEHOLDER);
    expect(snykScanLabel(scan())).not.toBe("partial");
  });

  test("shows a placeholder when the commit has not been scanned", () => {
    expect(snykScanLabel(null)).toBe(UNCOMMITTED_PLACEHOLDER);
  });
});

describe("severityColumnWidth", () => {
  test("fits four single-digit chips", () => {
    expect(
      severityColumnWidth([
        {
          sha: "a".repeat(40),
          badge: "pass",
          passCount: 1,
          failCount: 0,
          runningCount: 0,
          severityCounts: { critical: 0, high: 0, medium: 0, low: 0 },
          latestRunAt: "2026-08-21T10:00:00.000Z",
          latestStatus: "pass",
        },
      ]),
    ).toBe(21);
  });
});

test("a click on its severities opens the Vulnerabilities tab; on a commit not scanned, or on Last scan, it only selects", () => {
  const scanned = snykGraphColumns({ getSummary: () => scan(), isScanning: () => false, toolMissing: () => false });
  expect(scanned.opens?.("a".repeat(40), undefined)).toEqual([SNYK_ID, undefined]);
  const none = snykGraphColumns({ getSummary: () => null, isScanning: () => false, toolMissing: () => false });
  expect(none.opens?.("a".repeat(40), undefined)).toEqual([undefined, undefined]);
});

test("a stale scan's time is its date, in the warning colour, then after a blank line why that matters", () => {
  const scannedAt = "2026-08-21T10:00:00.000Z";
  const recent = snykScanTimeTip(scannedAt, false);
  const when = "text" in recent ? recent.text : "";
  expect(when).not.toBe("");
  expect(snykScanTimeTip(scannedAt, true)).toMatchObject({
    text: `${when}\n\nNew vulnerabilities may have been published since last scan. Rescan commit.`,
    marked: { part: when },
  });
});
