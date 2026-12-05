/** How a commit's analyses and queued scans are named in a list. */
import { expect, test } from "bun:test";
import { hasSeveralProjects, sonarRunName } from "./commit-data";
import type { SonarAnalysis, SonarQueuedScan } from "./types";

const scan = (project: string, branch: string): SonarQueuedScan => ({
  id: `${project}-${branch}`,
  project,
  projectName: project.split(":").pop() ?? project,
  branch,
  submittedAt: "2026-12-02T10:00:00+0000",
  startedAt: null,
  sha: "a".repeat(40),
});

test("a run is named by its branch, as a CI run, its project in front only when there are several", () => {
  const web = scan("42_shop:web", "main");
  const api = scan("42_shop:api", "main");
  // One project configured and only its own on the commit: the branch alone.
  expect(hasSeveralProjects({ analyses: [], queued: [web] }, 1)).toBe(false);
  expect(sonarRunName(web, false)).toBe("main");
  // Several configured, though the commit has one project's only: the project too, so rows read the same everywhere.
  expect(hasSeveralProjects({ analyses: [], queued: [web] }, 2)).toBe(true);
  expect(sonarRunName(web, true)).toBe("web · main");
  // Two projects on the commit (one held from before it was forgotten): the project too.
  expect(hasSeveralProjects({ analyses: [], queued: [web, api] }, 1)).toBe(true);
  expect(hasSeveralProjects(null, 0)).toBe(false);
  // A pull request's analysis has no branch: its project.
  const pullRequest = { projectName: "web", branch: null } satisfies Pick<SonarAnalysis, "projectName" | "branch">;
  expect(sonarRunName(pullRequest, false)).toBe("web");
});
