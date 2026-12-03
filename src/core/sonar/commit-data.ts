/** Which of a commit's analyses the graph shows, and what its badges count. */
import type { SonarAnalysis, SonarCommitData } from "./types";

/** The analysis a row shows: the newest, but a failed gate first (another project's on the same commit). */
export function shownAnalysis(data: Pick<SonarCommitData, "analyses"> | null): SonarAnalysis | null {
  const analyses = data?.analyses ?? [];
  return analyses.find(analysis => analysis.gate === "failed") ?? analyses[0] ?? null;
}

/** The open issues of each software quality (and the hotspots to review) the badges count: only those Sonar measured. */
export function sonarBadgeCounts(analysis: SonarAnalysis | null): Record<string, number> {
  return Object.fromEntries(
    Object.entries(analysis?.measures.issues ?? {}).filter(
      (entry): entry is [string, number] => entry[1] !== undefined,
    ),
  );
}
