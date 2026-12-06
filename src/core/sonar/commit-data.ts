/** Which of a commit's analyses count, which the graph shows, and what its badges count. */
import type { SonarAnalysis, SonarCommitData } from "./types";
import { sonarTime } from "./values";

/**
 * The newest analysis of each project and branch: a commit analysed again counts as its newest analysis says (an
 * earlier failure fixed since doesn't), newest first.
 */
export function latestAnalyses(analyses: readonly SonarAnalysis[]): SonarAnalysis[] {
  const newest = new Map<string, SonarAnalysis>();
  for (const analysis of analyses) {
    const id = `${analysis.project}\0${analysis.sonarBranch ?? ""}`;
    const held = newest.get(id);
    if (!held || sonarTime(analysis.date) > sonarTime(held.date)) newest.set(id, analysis);
  }
  return [...newest.values()].sort((a, b) => sonarTime(b.date) - sonarTime(a.date));
}

/** The analysis a row shows: of each project's and branch's newest, a failed one first, else the newest. */
export function shownAnalysis(data: Pick<SonarCommitData, "analyses"> | null): SonarAnalysis | null {
  const latest = latestAnalyses(data?.analyses ?? []);
  return latest.find(analysis => analysis.gate === "failed") ?? latest[0] ?? null;
}

/**
 * Whether the analyses and scans are told apart by their project too: the repository has several projects (configured,
 * or among the commit's), else each is told by its branch alone.
 */
export function hasSeveralProjects(
  data: Pick<SonarCommitData, "analyses" | "queued"> | null,
  configured: number,
): boolean {
  if (configured > 1) return true;
  return new Set([...(data?.analyses ?? []), ...(data?.queued ?? [])].map(run => run.project)).size > 1;
}

/**
 * What names an analysis or a queued scan in a list, as a CI run is named: its branch, with its project in front when
 * there are several (two rows of one branch would read the same). A pull request's has no branch: its project.
 */
export function sonarRunName(run: { projectName: string; branch: string | null }, severalProjects: boolean): string {
  if (!run.branch) return run.projectName;
  return severalProjects ? `${run.projectName} · ${run.branch}` : run.branch;
}

/**
 * The open issues of each software quality (and the hotspots to review) the badges count: only those Sonar measured.
 */
export function sonarBadgeCounts(analysis: SonarAnalysis | null): Record<string, number> {
  return Object.fromEntries(
    Object.entries(analysis?.measures.issues ?? {}).filter(
      (entry): entry is [string, number] => entry[1] !== undefined,
    ),
  );
}
