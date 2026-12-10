/** One status model for every CI provider: a run's or job's category and whether its jobs settled. */

export type StatusCategory = "pass" | "fail" | "cancelled" | "skipped" | "running" | "queued" | "unknown";

/** A run still waiting to start: GitHub's queued, waiting (for an approval), requested and pending. */
const QUEUED = new Set(["queued", "waiting", "requested", "pending"]);

export function categorize(status: string, conclusion: string | null): StatusCategory {
  if (status !== "completed") return QUEUED.has(status) ? "queued" : "running";
  switch (conclusion) {
    case "success":
      return "pass";
    case "failure":
    case "failed":
    case "unstable":
    case "timed_out":
    case "startup_failure":
      return "fail";
    case "cancelled":
      return "cancelled";
    case "skipped":
    case "neutral":
      return "skipped";
    default:
      return "unknown";
  }
}

/**
 * Not finished: running, or queued to run. The graph's badges count both as running, so a queued run is read again
 * until it ends, as a running one is.
 */
export const underway = (category: StatusCategory): boolean => category === "running" || category === "queued";

/** Every job and step has finished: only then can a run's jobs be cached as final. */
export function jobsSettled(jobs: readonly { status: string; steps: readonly { status: string }[] }[]): boolean {
  return jobs.every(job => job.status === "completed" && job.steps.every(step => step.status === "completed"));
}
