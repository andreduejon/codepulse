import { expect, test } from "bun:test";
import type { SnykScanResult } from "../../../core/snyk/types";
import { type SnykDetailSource, snykVulnerabilitiesDetail } from "./detail-entry";
import { finding } from "./test-findings";
import { VULNERABILITY_LEGEND } from "./vulnerabilities-model";

const scan = (sha: string, findings: SnykScanResult["findings"]) => ({ sha, findings }) as SnykScanResult;

test("a commit with no findings left still explains the marks of the FIXED rows it shows", () => {
  const scans = new Map([
    ["parent", scan("parent", [finding("SNYK-JS-LODASH-1", "lodash", "4.17.20")])],
    ["child", scan("child", [])],
    ["clean", scan("clean", [])],
  ]);
  const firstParents: Record<string, string> = { child: "parent", clean: "child" };
  const source: SnykDetailSource = {
    getCommitData: sha => scans.get(sha) ?? null,
    firstParentOf: sha => firstParents[sha],
    scanCommit: async () => null,
  };
  // The child fixed lodash's vulnerability: FIXED shows it, with its fix dot.
  expect(snykVulnerabilitiesDetail.legend(source, "child")).toEqual(VULNERABILITY_LEGEND);
  // Nothing found and nothing fixed: no rows to explain.
  expect(snykVulnerabilitiesDetail.legend(source, "clean")).toBeNull();
});
