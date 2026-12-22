import { expect, spyOn, test } from "bun:test";
import { resolve } from "node:path";
import * as dashboardLoad from "../../adapters/dashboard/load";
import * as dashboardSeen from "../../adapters/dashboard/seen";
import type { DashboardEvent, DashboardSeen } from "../../core/dashboard/events";
import { type MountAppOptions, mountApp } from "../../testing/app-harness";
import { withSetup } from "../../testing/ui-harness";
import { eventually, pause, waitForFrame } from "../../testing/wait";

const repo = resolve("/repo/dashboard-seen");
const time = Date.now() - 60_000;
const events: DashboardEvent[] = [
  { id: "fix", app: repo, source: "git", time, status: null, sha: "a".repeat(40), text: "fix(cart): round totals" },
];

/** The app on its Dashboard, with when it was last left `left`, and the spies reading and saving it. */
async function launch(left: DashboardSeen | null, opts: MountAppOptions = {}) {
  let read!: ReturnType<typeof spyOn>;
  let write!: ReturnType<typeof spyOn>;
  const app = await mountApp({
    repo,
    events,
    height: 50,
    config: { startView: "dashboard" },
    ...opts,
    extraSpies: () => {
      read = spyOn(dashboardSeen, "readSeen").mockReturnValue(left);
      write = spyOn(dashboardSeen, "writeSeen").mockImplementation(() => {});
      return [read, write, ...(opts.extraSpies?.() ?? [])];
    },
  });
  return Object.assign(app, { read, write });
}

test("the Dashboard reads when it was last left as it shows, saves it once as it is left, and :reload does neither", async () => {
  const left = { newest: time - 3_600_000, left: time - 3_600_000 };
  await withSetup(await launch(left), async a => {
    const { read, write } = a;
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

test("left before its events were read, the Dashboard keeps the time saved: nothing was seen", async () => {
  const left = { newest: time - 3_600_000, left: time - 3_600_000 };
  // The events are never read: the Dashboard is left while it still reads them.
  const reading = () => [spyOn(dashboardLoad, "loadAppEvents").mockImplementation(() => new Promise(() => {}))];
  await withSetup(await launch(left, { extraSpies: reading }), async a => {
    await eventually(() => expect(a.read).toHaveBeenCalledTimes(1));
    a.actions.setActiveProviderView("git");
    await a.flush();
    // Something not done: the leaving's effects ran at once, so a moment is enough.
    await pause(50);
    expect(a.write).not.toHaveBeenCalled();
  });
});

test("a filtered Dashboard saves the newest event it showed, not a newer one its filter hid", async () => {
  const hidden: DashboardEvent = {
    id: "deploy",
    app: repo,
    source: "git",
    time: time + 30_000,
    status: "fail",
    sha: "b".repeat(40),
    text: "deploy: broken",
  };
  await withSetup(await launch(null, { events: [...events, hidden] }), async a => {
    await waitForFrame(a.setup, "deploy: broken");
    await a.key("/");
    await a.type("round");
    await a.key("RETURN");
    await eventually(() => expect(a.frame()).not.toContain("deploy: broken"));
    a.actions.setActiveProviderView("git");
    await eventually(() => expect(a.write).toHaveBeenCalledTimes(1));
    expect(a.write.mock.calls[0]?.[2].newest).toBe(time);
  });
});
