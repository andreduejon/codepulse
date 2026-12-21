import { expect, spyOn, test } from "bun:test";
import { resolve } from "node:path";
import * as dashboardSeen from "../../adapters/dashboard/seen";
import type { DashboardEvent } from "../../core/dashboard/events";
import { mountApp } from "../../testing/app-harness";
import { withSetup } from "../../testing/ui-harness";
import { eventually } from "../../testing/wait";

const repo = resolve("/repo/dashboard-seen");
const time = Date.now() - 60_000;
const events: DashboardEvent[] = [
  { id: "fix", app: repo, source: "git", time, status: null, sha: "a".repeat(40), text: "fix(cart): round totals" },
];

test("the Dashboard reads when it was last left as it shows, saves it once as it is left, and :reload does neither", async () => {
  const left = { newest: time - 3_600_000, left: time - 3_600_000 };
  const spies = () => [
    spyOn(dashboardSeen, "readSeen").mockReturnValue(left),
    spyOn(dashboardSeen, "writeSeen").mockImplementation(() => {}),
  ];
  let read!: ReturnType<typeof spyOn>;
  let write!: ReturnType<typeof spyOn>;
  const app = await mountApp({
    repo,
    events,
    height: 50,
    config: { startView: "dashboard" },
    extraSpies: () => {
      const made = spies();
      [read, write] = made;
      return made;
    },
  });
  await withSetup(app, async a => {
    const lineShows = () =>
      eventually(async () => {
        await a.flush();
        expect(a.frame()).toContain("↑ new since you last looked");
      });
    await lineShows();
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0]?.[1]).toBe(repo);
    // A reload is no leaving: the line stays, nothing is read or saved.
    await a.key(":");
    await a.type("reload");
    await a.key("RETURN");
    await lineShows();
    expect([read.mock.calls.length, write.mock.calls.length]).toEqual([1, 0]);
    // Left: saved once, with the newest event shown and the time it was left.
    const before = Date.now();
    a.actions.setActiveProviderView("git");
    await eventually(() => expect(write).toHaveBeenCalledTimes(1));
    const [, path, seen] = write.mock.calls[0] ?? [];
    expect(path).toBe(repo);
    expect(seen.newest).toBe(time);
    expect(seen.left).toBeGreaterThanOrEqual(before);
    // Back: read again.
    a.actions.setActiveProviderView("dashboard");
    await eventually(() => expect(read).toHaveBeenCalledTimes(2));
    expect(write).toHaveBeenCalledTimes(1);
  });
});
