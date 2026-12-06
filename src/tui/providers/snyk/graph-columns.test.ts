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
  const scanned = snykGraphColumns({ getCommitData: () => scan(), isScanning: () => false });
  expect(scanned.opens?.("a".repeat(40), undefined)).toEqual([SNYK_ID, undefined]);
  const none = snykGraphColumns({ getCommitData: () => null, isScanning: () => false });
  expect(none.opens?.("a".repeat(40), undefined)).toEqual([undefined, undefined]);
});

test("a stale scan's time says how old it is, then after a blank line why that matters; a recent one only when it ran", () => {
  const scannedAt = "2026-08-21T10:00:00.000Z";
  const now = Date.parse(scannedAt) + 8 * 86_400_000 + 60_000;
  const recent = snykScanTimeTip(scannedAt, now, false);
  expect(recent).toEqual({ text: expect.not.stringContaining("Scanned") });
  const when = "text" in recent ? recent.text : "";
  const stale = snykScanTimeTip(scannedAt, now, true);
  expect(stale).toMatchObject({
    text: `Scanned 8 days ago, ${when}\n\nNew vulnerabilities may have been published since last scan. Rescan commit.`,
    marked: { part: `8 days ago, ${when}` },
  });
  expect(snykScanTimeTip(scannedAt, Date.parse(scannedAt) + 86_400_000, true)).toMatchObject({
    text: expect.stringMatching(/^Scanned 1 day ago, /),
  });
});
