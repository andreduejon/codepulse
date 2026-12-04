/** Sonar's graph columns: what the Last analysis column says under the mouse. */
import { expect, test } from "bun:test";
import type { SonarQueuedScan } from "../../../core/sonar/types";
import { analysedTip } from "./graph-columns";

const scan = (id: string, branch: string, submittedAt: string): SonarQueuedScan => ({
  id,
  project: "42_shop:web",
  projectName: "shop",
  branch,
  submittedAt,
  sha: "a".repeat(40),
});
const date = (iso: string) => iso.slice(0, 16);

test("the Last analysis column's tooltip names each scan waiting in Sonar's queue, then the last analysis", () => {
  expect(analysedTip(null, date)).toBeNull();
  expect(
    analysedTip({ sha: "a".repeat(40), analyses: [], queued: [scan("t1", "main", "2026-12-02T10:00:00+0000")] }, date),
  ).toBe("Queued in Sonar since 2026-12-02T10:00");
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
    ["2 scans queued in Sonar", "shop · main since 2026-12-02T10:00", "shop · main since 2026-12-02T11:30"].join("\n"),
  );
});
