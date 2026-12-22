import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { MouseButtons } from "@opentui/core/testing";
import { createSignal } from "solid-js";
import * as jobList from "../../../adapters/jenkins/job-list";
import * as config from "../../../adapters/settings/config";
import * as configWrite from "../../../adapters/settings/config-write";
import type { ListedJenkinsJob } from "../../../core/jenkins/job-list";
import type { CodepulseConfig } from "../../../core/settings/config";
import { testRender } from "../../../testing/render";
import { MOUSE_RENDER_OPTS, rgba, screenHelpers } from "../../../testing/ui-harness";
import { waitFor, waitForFrame } from "../../../testing/wait";
import { defaultPorts, PortsContext } from "../../context/ports";
import { AppStateContext, createAppState } from "../../context/state";
import { createThemeState, ThemeContext } from "../../context/theme";
import type { RepoSettings } from "../../types/repo-settings";
import MenuDialog from "./menu-dialog";

const TOKEN = "CODEPULSE_MENU_SERVER_LIST_TOKEN";
const SERVER = "https://ci.example.com";
const job = (path: string) =>
  `${SERVER}/${path
    .split("/")
    .map(name => `job/${name}`)
    .join("/")}`;
const SHOP = job("shop");
const NIGHTLY = job("demo/shop-nightly");
const SHARED = job("storefront");
const built = (repo: string) => [`https://github.com/demo/${repo}.git`];
/** Jenkins' jobs: the one listed already, one more built from shop, one named after it, the group's other app's. */
const JOBS: ListedJenkinsJob[] = [
  { url: SHOP, path: "shop", remotes: built("shop") },
  { url: NIGHTLY, path: "demo/shop-nightly", remotes: built("shop") },
  { url: job("team/shop-deploy"), path: "team/shop-deploy", remotes: [] },
  { url: job("demo/shop-web"), path: "demo/shop-web", remotes: built("shop-web") },
];

let restore: (() => void)[] = [];
beforeEach(() => {
  process.env[TOKEN] = "token";
  defaultPorts().providers.lookups.clear();
  const write = spyOn(configWrite, "writeConfig").mockReturnValue(true);
  const read = spyOn(config, "getRepoDisplayConfig").mockReturnValue({});
  restore = [() => write.mockRestore(), () => read.mockRestore(), () => delete process.env[TOKEN]];
});
afterEach(() => {
  for (const undo of restore) undo();
});

/**
 * Menu → Providers with New job edited: Jenkins answers when the test says (`answer`), another repository uses
 * `SHARED`, and this one lists `SHOP` already.
 */
async function openNewJob(height: number) {
  let answer: (jobs: ListedJenkinsJob[]) => void = () => {};
  const listed = spyOn(jobList, "listJenkinsJobs").mockImplementation(
    () => new Promise<ListedJenkinsJob[]>(resolve => (answer = resolve)),
  );
  restore.push(() => listed.mockRestore());
  const ports = defaultPorts();
  const settings = {
    ...ports.settings,
    knownRepos: () => [{ path: "/repo/storefront" }],
    loadMany: () =>
      new Map<string, CodepulseConfig>([["/repo/storefront", { providers: { jenkins: { jobs: [{ url: SHARED }] } } }]]),
  } as typeof ports.settings;
  const [jenkins, setJenkins] = createSignal({
    enabled: true,
    username: "me",
    tokenEnvVar: TOKEN,
    fetchDepth: 20,
    cacheLimit: 200,
    autoRefreshSeconds: 120,
    jobs: [{ url: SHOP }],
  });
  const others = new Map<string, ReturnType<typeof createSignal<unknown>>>();
  const signalOf = (definition: { key: string; settings: { defaults: unknown } }) => {
    if (definition.key === "jenkins") return [jenkins, setJenkins as (next: unknown) => void] as const;
    const known = others.get(definition.key) ?? createSignal<unknown>(definition.settings.defaults);
    others.set(definition.key, known);
    return [known[0], known[1] as (next: unknown) => void] as const;
  };
  const providerSettings = {
    of: (definition: never) => signalOf(definition)[0],
    set: (definition: never, next: unknown) => signalOf(definition)[1](next),
  } as unknown as RepoSettings;
  const setup = await testRender(
    () => {
      const app = createAppState(100, 0, 0);
      app.actions.setRepoPath("/repo/shop");
      app.actions.setRemoteUrl("git@github.com:demo/shop.git");
      app.actions.setMenuTab("providers");
      return (
        <PortsContext.Provider value={{ ...ports, settings }}>
          <ThemeContext.Provider value={createThemeState()}>
            <AppStateContext.Provider value={app}>
              <MenuDialog
                onClose={() => {}}
                onReload={() => {}}
                onFetch={() => {}}
                onViewBranch={() => {}}
                providerSettings={providerSettings}
              />
            </AppStateContext.Provider>
          </ThemeContext.Provider>
        </PortsContext.Provider>
      );
    },
    { ...MOUSE_RENDER_OPTS, width: 80, height },
  );
  const screen = screenHelpers(setup);
  await screen.flush();
  for (let presses = 0; presses < 40 && !screen.frame().includes("New job"); presses++) await screen.key("ARROW_DOWN");
  await screen.click("New job", MouseButtons.LEFT);
  await waitForFrame(setup, "↓ open list");
  const theme = createThemeState().theme();
  /** The row the list's chosen value is on, by the colour it is drawn in: -1 when it doesn't show. */
  const chosenRow = (label: string) =>
    setup
      .captureSpans()
      .lines.findIndex(line =>
        line.spans.some(span => span.text.includes(label) && span.bg.equals(rgba(theme.backgroundElement))),
      );
  return { setup, screen, jenkins, answer: (jobs: ListedJenkinsJob[]) => answer(jobs), chosenRow, listed };
}

for (const height of [24, 20])
  test(`at 80x${height}, New job's list lands on Jenkins' first job as it answers, keeps the chosen one in view as it is typed, and Tab saves that one`, async () => {
    const { setup, screen, jenkins, answer, chosenRow } = await openNewJob(height);
    try {
      await screen.key("ARROW_DOWN");
      // Before Jenkins answers, the other repository's job is the first there is.
      await waitForFrame(setup, frame => frame.includes("Loading from Jenkins…") && frame.includes("storefront"));
      answer(JOBS);
      const frame = await waitForFrame(setup, "Built from shop");
      // The server's first job that can be chosen, not the one chosen before it answered, nor the one listed already.
      expect(chosenRow("demo/shop-nightly")).toBeGreaterThanOrEqual(0);
      expect(frame).toMatch(/│ shop\s+✓ │/);
      await screen.type("shop-");
      await waitFor(() => chosenRow("demo/shop-nightly") >= 0);
      // The chosen line shows above the field, not under it.
      expect(chosenRow("demo/shop-nightly")).toBeLessThan(screen.lineIndex("New job"));
      expect(screen.frame()).toContain("enter choose");
      await screen.key("TAB");
      await waitFor(() => jenkins().jobs.length === 2);
      expect(jenkins().jobs).toEqual([{ url: SHOP }, { url: NIGHTLY }]);
    } finally {
      await setup.dispose();
    }
  });

test("typed down to the one listed already, nothing is chosen: Enter saves what was typed", async () => {
  const { setup, screen, answer } = await openNewJob(24);
  try {
    await screen.key("ARROW_DOWN");
    answer(JOBS);
    await waitForFrame(setup, "Built from shop");
    await screen.type("com/job/shop");
    await waitForFrame(setup, frame => !frame.includes("shop-nightly") && frame.includes("✓"));
    expect(screen.frame()).not.toContain("enter choose");
    expect(screen.frame()).toContain("enter save");
  } finally {
    await setup.dispose();
  }
});

test("after a resize, the list opened again hangs from where the field is now, not over it", async () => {
  const { setup, screen, answer, chosenRow } = await openNewJob(24);
  try {
    await screen.key("ARROW_DOWN");
    answer(JOBS);
    await waitForFrame(setup, "Built from shop");
    setup.resize(80, 20);
    // The screen resized: the list closes.
    await waitForFrame(setup, frame => !frame.includes("Built from shop"));
    await screen.key("ARROW_DOWN");
    await screen.type("night");
    await waitFor(() => chosenRow("demo/shop-nightly") >= 0);
    const field = screen.line("New job");
    expect(field).toContain("night");
    expect(field).not.toContain("│");
    expect(chosenRow("demo/shop-nightly")).not.toBe(screen.lineIndex("New job"));
  } finally {
    await setup.dispose();
  }
});

test("Jenkins' jobs are asked once: the field left and opened again lists what it answered", async () => {
  const { setup, screen, answer, listed } = await openNewJob(24);
  try {
    await screen.key("ARROW_DOWN");
    answer(JOBS);
    await waitForFrame(setup, "Built from shop");
    await screen.keys("ESCAPE", "ESCAPE");
    await waitForFrame(setup, frame => !frame.includes("↓ open list"));
    await screen.click("New job", MouseButtons.LEFT);
    await screen.key("ARROW_DOWN");
    await waitForFrame(setup, "Built from shop");
    expect(listed).toHaveBeenCalledTimes(1);
  } finally {
    await setup.dispose();
  }
});

test("the wheel scrolling the chosen job out of the list chooses one it shows: Tab never saves one unseen", async () => {
  const { setup, screen, jenkins, answer, chosenRow } = await openNewJob(20);
  try {
    await screen.key("ARROW_DOWN");
    answer(JOBS);
    await waitForFrame(setup, "Built from shop");
    const { x, y } = screen.point("demo/shop-nightly");
    for (let wheel = 0; wheel < 3; wheel++) await setup.mockMouse.scroll(x, y, "down");
    await screen.flush();
    expect(chosenRow("demo/shop-nightly")).toBe(-1);
    const seen = ["team/shop-deploy", "demo/shop-web"].find(path => chosenRow(path) >= 0);
    expect(seen).toBeDefined();
    await screen.key("TAB");
    await waitFor(() => jenkins().jobs.length === 2);
    expect(jenkins().jobs[1]).toEqual({ url: job(seen ?? "") });
  } finally {
    await setup.dispose();
  }
});

test("an address listed already, typed whole: the footer says so, and has no save", async () => {
  const { setup, screen, answer } = await openNewJob(24);
  try {
    await screen.key("ARROW_DOWN");
    answer(JOBS);
    await waitForFrame(setup, "Built from shop");
    await screen.type(SHOP);
    const frame = await waitForFrame(setup, "Already listed");
    expect(frame).toMatch(/│ shop\s+✓ │/);
    expect(frame).not.toContain("enter save");
    await screen.key("ESCAPE");
    expect(await waitForFrame(setup, "↓ open list")).not.toContain("enter save");
  } finally {
    await setup.dispose();
  }
});

test("a path listed already, typed whole: Tab saves no other job holding it, and the footer says so", async () => {
  const { setup, screen, jenkins, answer } = await openNewJob(24);
  try {
    await screen.key("ARROW_DOWN");
    answer(JOBS);
    await waitForFrame(setup, "Built from shop");
    await screen.type("shop");
    const frame = await waitForFrame(setup, "Already listed");
    expect(frame).not.toContain("enter choose");
    await screen.key("TAB");
    await waitForFrame(setup, "Already listed");
    expect(jenkins().jobs).toEqual([{ url: SHOP }]);
  } finally {
    await setup.dispose();
  }
});

test("a path listed already, then ↓ to a job that isn't: the footer no longer says it is listed", async () => {
  const { setup, screen, answer, chosenRow } = await openNewJob(24);
  try {
    await screen.key("ARROW_DOWN");
    answer(JOBS);
    await waitForFrame(setup, "Built from shop");
    await screen.type("shop");
    await waitForFrame(setup, "Already listed");
    await screen.key("ARROW_DOWN");
    await waitFor(() => chosenRow("demo/shop-nightly") >= 0);
    expect(await waitForFrame(setup, "enter choose")).not.toContain("Already listed");
  } finally {
    await setup.dispose();
  }
});

test("New job left empty: Enter leaves it, and a click on another tab opens that tab", async () => {
  const { setup, screen } = await openNewJob(24);
  try {
    await screen.key("RETURN");
    await waitForFrame(setup, frame => !frame.includes("↓ open list"));
    await screen.click("New job", MouseButtons.LEFT);
    await waitForFrame(setup, "↓ open list");
    await screen.click("Repository", MouseButtons.LEFT);
    await waitForFrame(setup, "Enter group…");
  } finally {
    await setup.dispose();
  }
});

test("the screen shrunk while a field is edited, its row is brought into view: Tab never saves a value unseen", async () => {
  const { setup, screen } = await openNewJob(45);
  try {
    await screen.type("https://ci.example/job/new");
    await waitForFrame(setup, "ci.example/job/new");
    setup.resize(80, 20);
    await waitForFrame(setup, frame => /New job.*ci\.example\/job\/new/.test(frame));
  } finally {
    await setup.dispose();
  }
});

test("the wheel over the Menu's other rows doesn't move them while a field is edited: its list stays under it", async () => {
  const { setup, screen, answer } = await openNewJob(20);
  try {
    await screen.key("ARROW_DOWN");
    answer(JOBS);
    await waitForFrame(setup, "Built from shop");
    const field = screen.lineIndex("New job");
    const y = screen.lineIndex("Cache count");
    for (const direction of ["up", "up", "down", "down", "down"] as const)
      await setup.mockMouse.scroll(screen.point("Cache count").x, y, direction);
    await screen.flush();
    expect(screen.lineIndex("New job")).toBe(field);
    expect(screen.frame()).toContain("Built from shop");
    expect(screen.frame()).toContain("enter choose");
  } finally {
    await setup.dispose();
  }
});

test("the screen shrunk while a job is selected, its row is brought into view: f never removes a job unseen", async () => {
  const { setup, screen, chosenRow } = await openNewJob(45);
  try {
    await screen.key("ESCAPE");
    await waitForFrame(setup, frame => !frame.includes("↓ open list"));
    await screen.key("ARROW_DOWN");
    await waitForFrame(setup, "f remove");
    expect(chosenRow(SHOP)).toBeGreaterThanOrEqual(0);
    setup.resize(80, 20);
    await waitFor(async () => {
      await setup.renderOnce();
      return chosenRow(SHOP) >= 0;
    });
  } finally {
    await setup.dispose();
  }
});
