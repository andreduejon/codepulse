/** Sonar's Dashboard events for scans in its queue: waiting its turn, or being analysed. */
import { expect, test } from "bun:test";
import { sonarEvents } from "./events";
import type { SonarQueuedScan } from "./types";

const scan = (id: string, startedAt: string | null): SonarQueuedScan => ({
  id,
  project: "42_shop:web",
  projectName: "shop",
  branch: "main",
  submittedAt: "2026-12-02T10:00:00+0000",
  startedAt,
  sha: "a".repeat(40),
});

test("a scan waiting in Sonar's queue is a waiting event; one Sonar analyses is running, from when it started", () => {
  const [waiting, analysing] = sonarEvents("/repo", [], [scan("t1", null), scan("t2", "2026-12-03T09:00:00+0000")]);
  expect(waiting).toMatchObject({ status: "running", waiting: true, text: "shop queued in Sonar" });
  expect(waiting?.time).toBe(Date.parse("2026-12-02T10:00:00Z"));
  expect(analysing).toMatchObject({ status: "running", text: "shop analysing in Sonar" });
  expect(analysing?.waiting).toBeUndefined();
  expect(analysing?.time).toBe(Date.parse("2026-12-03T09:00:00Z"));
});
