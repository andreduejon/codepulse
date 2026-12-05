/** Sonar's graph columns: what the Last analysis column says under the mouse. */
import { expect, test } from "bun:test";
import type { SonarQueuedScan } from "../../../core/sonar/types";
import { analysedTip } from "./graph-columns";

const scan = (id: string, branch: string, submittedAt: string, startedAt: string | null = null): SonarQueuedScan => ({
  id,
  project: "42_shop:web",
  projectName: "shop",
  branch,
  submittedAt,
  startedAt,
  sha: "a".repeat(40),
});
const date = (iso: string) => iso.slice(0, 16);

test("the Last analysis column's tooltip names each scan waiting in Sonar's queue, then the last analysis", () => {
  expect(analysedTip(null, date)).toBeNull();
  expect(
    analysedTip({ sha: "a".repeat(40), analyses: [], queued: [scan("t1", "main", "2026-12-02T10:00:00+0000")] }, date),
  ).toBe("Queued since 2026-12-02T10:00");
  expect(
    analysedTip(
      {
        sha: "a".repeat(40),
        analyses: [],
        queued: [scan("t1", "main", "2026-12-02T10:00:00+0000"), scan("t2", "main", "2026-12-02T11:30:00+0000")],
      },
      date,
    ),
  ).toBe(
    ["2 scans in Sonar's queue", "main queued since 2026-12-02T10:00", "main queued since 2026-12-02T11:30"].join("\n"),
  );
  // Several projects configured: each names its project before its branch.
  expect(
    analysedTip(
      {
        sha: "a".repeat(40),
        analyses: [],
        queued: [scan("t1", "main", "2026-12-02T10:00:00+0000"), scan("t2", "develop", "2026-12-02T11:30:00+0000")],
      },
      date,
      2,
    ),
  ).toBe(
    [
      "2 scans in Sonar's queue",
      "shop · main queued since 2026-12-02T10:00",
      "shop · develop queued since 2026-12-02T11:30",
    ].join("\n"),
  );
  // One Sonar has started on: running, since it started.
  expect(
    analysedTip(
      {
        sha: "a".repeat(40),
        analyses: [],
        queued: [scan("t1", "main", "2026-12-02T10:00:00+0000", "2026-12-03T09:15:00+0000")],
      },
      date,
    ),
  ).toBe("Running since 2026-12-03T09:15");
  // With several projects, one scan alone says whose too.
  expect(
    analysedTip(
      { sha: "a".repeat(40), analyses: [], queued: [scan("t1", "main", "2026-12-02T10:00:00+0000")] },
      date,
      2,
    ),
  ).toBe("shop · main queued since 2026-12-02T10:00");
});
