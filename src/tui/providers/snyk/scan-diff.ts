import { findingIdentity } from "../../../core/snyk/parser";
import type { SnykFinding, SnykScanResult } from "../../../core/snyk/types";

export const diffKey = (finding: SnykFinding) => `${findingIdentity(finding)}:${finding.dependency}`;

export function diffSnykScans(
  findings: readonly SnykFinding[],
  parentFindings: readonly SnykFinding[],
): { added: Set<SnykFinding>; fixed: SnykFinding[] } {
  const before = new Set(parentFindings.map(diffKey));
  const after = new Set(findings.map(diffKey));
  return {
    added: new Set(findings.filter(finding => !before.has(diffKey(finding)))),
    fixed: parentFindings.filter(finding => !after.has(diffKey(finding))),
  };
}

function failedTargets(scan: SnykScanResult): Set<string> | null {
  if (!scan.partial) return new Set();
  const named = scan.failedTargets ?? [];
  return named.length >= (scan.failedProjects ?? 1) ? new Set(named) : null;
}

export function compareSnykScans(
  scan: SnykScanResult,
  parent: SnykScanResult,
): { added: Set<SnykFinding>; fixed: SnykFinding[] } | null {
  const here = failedTargets(scan);
  const there = failedTargets(parent);
  if (!here || !there) return null;
  const failed = new Set([...here, ...there]);
  const findings = [...scan.findings, ...parent.findings];
  if (failed.size > 0 && findings.some(finding => finding.targetFile === null)) return null;
  const compared = (finding: SnykFinding) => finding.targetFile === null || !failed.has(finding.targetFile);
  return diffSnykScans(scan.findings.filter(compared), parent.findings.filter(compared));
}

export interface SnykBaseline {
  sha: string;
  scan: SnykScanResult;
  stepsBack: number;
}

/**
 * The first parent's scan, or else the nearest scanned commit further down the first-parent line, so a commit still
 * compares when its parent was never scanned. `null` when nothing below it has a scan.
 */
export function findSnykBaseline(
  sha: string,
  firstParentOf: (sha: string) => string | undefined,
  scanOf: (sha: string) => SnykScanResult | null | undefined,
): SnykBaseline | null {
  let stepsBack = 0;
  for (let current = firstParentOf(sha); current; current = firstParentOf(current)) {
    stepsBack++;
    const scan = scanOf(current);
    if (scan) return { sha: current, scan, stepsBack };
  }
  return null;
}

export function snykBaselineNote(baseline: SnykBaseline): string {
  const short = baseline.sha.slice(0, 7);
  return baseline.stepsBack === 1 ? `against parent ${short}` : `against ${short}, ${baseline.stepsBack} commits back`;
}
