import type { SonarAnalysis, SonarCommitData } from "./types";
import { sonarTime } from "./values";

export function latestAnalyses(analyses: readonly SonarAnalysis[]): SonarAnalysis[] {
  const newest = new Map<string, SonarAnalysis>();
  for (const analysis of analyses) {
    const id = `${analysis.project}\0${analysis.sonarBranch ?? ""}`;
    const held = newest.get(id);
    if (!held || sonarTime(analysis.date) > sonarTime(held.date)) newest.set(id, analysis);
  }
  return [...newest.values()].sort((a, b) => sonarTime(b.date) - sonarTime(a.date));
}

export function shownAnalysis(data: Pick<SonarCommitData, "analyses"> | null): SonarAnalysis | null {
  const latest = latestAnalyses(data?.analyses ?? []);
  return latest.find(analysis => analysis.gate === "failed") ?? latest[0] ?? null;
}

export function hasSeveralProjects(
  data: Pick<SonarCommitData, "analyses" | "queued"> | null,
  configured: number,
): boolean {
  if (configured > 1) return true;
  return new Set([...(data?.analyses ?? []), ...(data?.queued ?? [])].map(run => run.project)).size > 1;
}

export function sonarRunName(run: { projectName: string; branch: string | null }, severalProjects: boolean): string {
  if (!run.branch) return run.projectName;
  return severalProjects ? `${run.projectName} · ${run.branch}` : run.branch;
}

export function sonarBadgeCounts(analysis: SonarAnalysis | null): Record<string, number> {
  return Object.fromEntries(
    Object.entries(analysis?.measures.issues ?? {}).filter(
      (entry): entry is [string, number] => entry[1] !== undefined,
    ),
  );
}
