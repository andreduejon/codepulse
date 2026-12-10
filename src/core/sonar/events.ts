/** Sonar's Dashboard events: each analysis's quality gate, and each scan still waiting in Sonar's queue. */
import { type DashboardEvent, fact, runEvents } from "../dashboard/events";
import type { StatusCategory } from "../status";
import { SONAR_ID } from "./id";
import { SONAR_RATING_KINDS, SONAR_RATING_NAMES, type SonarAnalysis, type SonarQueuedScan } from "./types";

const GATE_STATUS: Record<SonarAnalysis["gate"], StatusCategory> = { passed: "pass", failed: "fail", none: "unknown" };
const GATE_TEXT: Record<SonarAnalysis["gate"], string> = {
  passed: "quality gate passed",
  failed: "quality gate failed",
  none: "analysed",
};

/** The ratings in one line: `Security A, Reliability D, …`; null without any. */
export function sonarRatingsLine(analysis: Pick<SonarAnalysis, "measures">): string | null {
  const ratings = SONAR_RATING_KINDS.flatMap(kind => {
    const rating = analysis.measures.ratings[kind];
    return rating ? [`${SONAR_RATING_NAMES[kind]} ${rating}`] : [];
  });
  return ratings.length > 0 ? ratings.join(", ") : null;
}

/** A percent as the details show it: `84.6%`. */
export const sonarPercentText = (value: number | null) =>
  value === null ? null : `${Number.isInteger(value) ? value : value.toFixed(1)}%`;

export function sonarEvents(
  app: string,
  analyses: readonly SonarAnalysis[],
  queued: readonly SonarQueuedScan[] = [],
): DashboardEvent[] {
  const done = runEvents(
    app,
    SONAR_ID,
    analyses.map(analysis => ({ ...analysis, id: analysis.key, updatedAt: analysis.date, headSha: analysis.sha })),
    analysis => ({
      status: GATE_STATUS[analysis.gate],
      text: `${analysis.projectName} ${GATE_TEXT[analysis.gate]}`,
      url: analysis.url,
      // An analysis of its project: a later one on the same branch passing its gate fixes a failed gate before it.
      subject: `project:${analysis.project}`,
      ...(analysis.branch ? { branch: analysis.branch } : {}),
      facts: [
        ...fact("Project", analysis.projectName),
        ...fact("Ratings", sonarRatingsLine(analysis)),
        ...fact("Coverage", sonarPercentText(analysis.measures.coverage)),
      ],
    }),
  );
  const waiting = runEvents(
    app,
    SONAR_ID,
    // Its time: since when it waits, or since when Sonar analyses it (as a running build's start).
    queued.map(scan => ({ ...scan, updatedAt: scan.startedAt ?? scan.submittedAt, headSha: scan.sha })),
    // Queued until Sonar starts it, then running: as a CI run.
    scan => ({
      status: scan.startedAt === null ? "queued" : "running",
      text: `${scan.projectName} ${scan.startedAt === null ? "queued" : "running"}`,
      subject: `project:${scan.project}`,
      branch: scan.branch,
      // When it came is the event's own time, beside it.
      facts: [...fact("Project", scan.projectName)],
    }),
  );
  return [...done, ...waiting];
}
