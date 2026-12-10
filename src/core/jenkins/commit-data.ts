/** Jenkins' builds per commit: the details' data and the graph's badges. */
import type { GraphBadge } from "../provider-model";
import { categorize, underway } from "../status";
import type { JenkinsCommitData, JenkinsRun } from "./types";

export function buildJenkinsCommitDataMap(runs: JenkinsRun[], resolved: boolean): Map<string, JenkinsCommitData> {
  const map = new Map<string, JenkinsCommitData>();
  for (const run of runs) {
    const existing = map.get(run.headSha) ?? { sha: run.headSha, runs: [], resolved };
    existing.runs.push(run);
    existing.resolved = resolved;
    map.set(run.headSha, existing);
  }
  for (const data of map.values()) data.runs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return map;
}

export function buildJenkinsGraphBadges(runs: JenkinsRun[]): Map<string, GraphBadge> {
  const map = new Map<string, GraphBadge>();
  const underwayStatus = new Map<string, "running" | "queued">();
  for (const run of runs) {
    const badge = map.get(run.headSha) ?? {
      sha: run.headSha,
      badge: "unknown" as const,
      passCount: 0,
      failCount: 0,
      runningCount: 0,
      latestRunAt: run.updatedAt,
      latestStatus: "unknown" as const,
    };
    const own = categorize(run.status, run.conclusion);
    // Queued counts as running here: the graph reads a running commit again until it ends.
    const category = underway(own) ? "running" : own;
    if (category === "running") badge.runningCount++;
    else if (category === "pass") badge.passCount++;
    else if (category === "fail") badge.failCount++;
    else badge.unknownCount = (badge.unknownCount ?? 0) + 1;
    if (run.updatedAt >= badge.latestRunAt) {
      badge.latestRunAt = run.updatedAt;
      badge.latestStatus = own === "pass" || own === "fail" || own === "running" || own === "queued" ? own : "unknown";
    }
    // A build underway outweighs the latest: running while any runs, else queued while any waits.
    if (own === "running" || (own === "queued" && underwayStatus.get(run.headSha) !== "running"))
      underwayStatus.set(run.headSha, own);
    badge.badge =
      badge.failCount > 0 ? "fail" : badge.runningCount > 0 ? "running" : badge.passCount > 0 ? "pass" : "unknown";
    map.set(run.headSha, badge);
  }
  for (const [sha, status] of underwayStatus) {
    const badge = map.get(sha);
    if (badge) badge.latestStatus = status;
  }
  return map;
}
