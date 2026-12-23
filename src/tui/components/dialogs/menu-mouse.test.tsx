import { expect, mock, spyOn, test } from "bun:test";
import { InputRenderable, ScrollBoxRenderable } from "@opentui/core";
import { MouseButtons } from "@opentui/core/testing";
import { createSignal, Show } from "solid-js";
import * as config from "../../../adapters/settings/config";
import * as configWrite from "../../../adapters/settings/config-write";
import type { GitHubSettings as GitHubMenuConfig } from "../../../core/github/definition";
import type { JenkinsSettings as JenkinsMenuConfig } from "../../../core/jenkins/definition";
import type { OpenShiftSettings as OpenShiftMenuConfig } from "../../../core/openshift/definition";
import type { ConfigInfo } from "../../../core/settings/config";
import type { SnykSettings as SnykMenuConfig } from "../../../core/snyk/service";
import type { SonarSettings } from "../../../core/sonar/definition";
import { DEFAULT_SONAR_CONFIG } from "../../../core/sonar/types";
import { testRender } from "../../../testing/render";
import { descendants, MOUSE_RENDER_OPTS, rgba, screenHelpers, withSetup } from "../../../testing/ui-harness";
import { eventually, waitForFrame } from "../../../testing/wait";
import { AppStateContext, createAppState } from "../../context/state";
import { createThemeState, ThemeContext } from "../../context/theme";
import * as clipboard from "../../hooks/use-clipboard";
import type { RepoSettings } from "../../types/repo-settings";
import MenuDialog from "./menu-dialog";

async function renderMenu(height = 60, configInfo?: ConfigInfo) {
  const write = spyOn(configWrite, "writeConfig").mockReturnValue(true);
  const read = spyOn(config, "getRepoDisplayConfig").mockReturnValue({});
  const copy = mock((_text: string, _id: string) => {});
  const clipboardSpy = spyOn(clipboard, "useClipboard").mockImplementation(() => ({
    copiedId: () => null,
    copyToClipboard: copy,
  }));
  const theme = createThemeState();
  const [open, setOpen] = createSignal(true);
  const close = mock(() => setOpen(false));
  const [github, setGithub] = createSignal<GitHubMenuConfig>({
    enabled: true,
    tokenEnvVar: "GITHUB_TOKEN",
    trustedEnterpriseHost: undefined,
    fetchDepth: 20,
    cacheLimit: 200,
    autoRefreshSeconds: 120,
  });
  const [jenkins, setJenkins] = createSignal<JenkinsMenuConfig>({
    enabled: true,
    tokenEnvVar: "JENKINS_TOKEN",
    fetchDepth: 20,
    cacheLimit: 200,
    autoRefreshSeconds: 120,
    jobs: [],
  });
  const [snyk, setSnyk] = createSignal<SnykMenuConfig>({
    enabled: false,
    tokenEnvVar: "SNYK_TOKEN",
    autoScanBranches: [],
    scanLatestTag: false,
    maxCachedScans: 200,
    staleAfterDays: 7,
    rescanStale: true,
  });
  const [openshift, setOpenShift] = createSignal<OpenShiftMenuConfig>({
    enabled: false,
    serverUrl: "",
    consoleUrl: "",
    tokenEnvVar: "OPENSHIFT_TOKEN",
    namespaces: [],
    commitShaAnnotation: "dev/commit-sha",
    cacheLimit: 200,
    fetchDepth: 20,
    autoRefreshSeconds: 120,
  });
  const [sonar, setSonar] = createSignal<SonarSettings>({ ...DEFAULT_SONAR_CONFIG });
  const signals: Record<string, [() => unknown, (next: never) => void]> = {
    github: [github, setGithub],
    jenkins: [jenkins, setJenkins],
    snyk: [snyk, setSnyk],
    openshift: [openshift, setOpenShift],
    sonar: [sonar, setSonar],
  };
  const providerSettings = {
    of: (definition: { key: string }) => signals[definition.key]?.[0],
    set: (definition: { key: string }, next: never) => signals[definition.key]?.[1](next),
  } as unknown as RepoSettings;
  const fetch = mock(() => {});
  const reload = mock(() => {});
  const cache = mock(() => {});
  const dialog = mock((_id: "theme") => {});
  const branch = mock((_name: string | null) => {});
  let app!: ReturnType<typeof createAppState>;
  const setup = await testRender(
    () => {
      app = createAppState(100, 0, 0);
      app.actions.setRepoPath("/repo/menu-mouse");
      app.actions.setRemoteUrl("https://github.com/owner/menu-mouse.git");
      app.actions.setCurrentBranch("main");
      app.actions.setBranches([
        { name: "main", isCurrent: true, isRemote: false, lastCommitHash: "abc" },
        { name: "feature-mouse", isCurrent: false, isRemote: false, lastCommitHash: "def" },
      ]);
      return (
        <ThemeContext.Provider value={theme}>
          <AppStateContext.Provider value={app}>
            <Show when={open()}>
              <MenuDialog
                onClose={close}
                onReload={reload}
                onFetch={fetch}
                onOpenDialog={dialog}
                onOpenCache={cache}
                onViewBranch={branch}
                configInfo={configInfo}
                providerSettings={providerSettings}
              />
            </Show>
          </AppStateContext.Provider>
        </ThemeContext.Provider>
      );
    },
    { ...MOUSE_RENDER_OPTS, width: 110, height },
  );
  const screen = screenHelpers(setup);
  await screen.flush();
  const span = (label: string) =>
    setup.captureSpans().lines[screen.point(label).y]?.spans.find(s => s.text.includes(label));
  const click = async (
    label: string,
    button: typeof MouseButtons.LEFT | typeof MouseButtons.RIGHT = MouseButtons.LEFT,
    offset = 0,
  ) => {
    const p = screen.point(label);
    await screen.click({ x: p.x, y: p.y + offset }, button);
  };
  const move = async (label?: string, offset = 0) => {
    const p = label ? screen.point(label) : { x: 0, y: 0 };
    await screen.move({ x: p.x, y: p.y + offset });
  };
  const input = () => descendants(setup.renderer.root).find((n): n is InputRenderable => n instanceof InputRenderable);
  return {
    ...setup,
    ...screen,
    app,
    theme: theme.theme(),
    write,
    copy,
    close,
    fetch,
    reload,
    cache,
    dialog,
    branch,
    github,
    jenkins,
    snyk,
    openshift,
    span,
    click,
    move,
    input,
    dispose: async () => {
      try {
        await setup.dispose();
      } finally {
        clipboardSpy.mockRestore();
        read.mockRestore();
        write.mockRestore();
      }
    },
  };
}

test("menu config path copies full long Windows path with mouse and keyboard", async () => {
  const path = `C:\\Users\\Test User\\${"long-directory\\".repeat(8)}config.json`;
  await withSetup(
    await renderMenu(80, { globalPath: path, globalExists: true, hasRepoOverrides: true, warnings: [] }),
    async m => {
      await m.click("config.json");
      expect(m.copy).toHaveBeenLastCalledWith(path, "Config file");
      expect(m.frame()).toContain("enter copy");
      await m.key("RETURN");
      expect(m.copy).toHaveBeenCalledTimes(2);
      expect(m.copy).toHaveBeenLastCalledWith(path, "Config file");
    },
  );
});

test("repository Actions includes Inspect cache, activated by left click or keyboard without changing settings", async () => {
  await withSetup(await renderMenu(), async m => {
    expect(m.point("Actions").y).toBeLessThan(m.point("Inspect cache").y);
    expect(m.point("Inspect cache").y).toBeLessThan(m.point("Preferences").y);
    await m.click("Inspect cache", MouseButtons.RIGHT);
    expect(m.cache).not.toHaveBeenCalled();
    await m.click("Inspect cache");
    expect(m.cache).toHaveBeenCalledTimes(1);
    await m.key("RETURN");
    expect(m.cache).toHaveBeenCalledTimes(2);
    expect(m.fetch).not.toHaveBeenCalled();
    expect(m.reload).not.toHaveBeenCalled();
    expect(m.write).not.toHaveBeenCalled();
  });
});

test("menu tabs hover across all three rows and switch by left click; keyboard tabs still work", async () => {
  await withSetup(await renderMenu(), async m => {
    const providers = m.point("Providers");
    for (const offset of [-1, 0, 1]) {
      await m.move("Providers", offset);
      // The hover shows, and clears once the mouse is gone: on a slow runner a frame later.
      await eventually(async () => {
        await m.flush();
        expect(m.span("Providers")?.fg).toEqual(rgba(m.theme.foreground));
      });
      expect(m.cellAt(providers.x, providers.y - 1)?.fg).toEqual(rgba(m.theme.foreground));
      expect(m.span("Repository")?.fg).toEqual(rgba(m.theme.accent));
      await m.move();
      await eventually(async () => {
        await m.flush();
        expect(m.span("Providers")?.fg).toEqual(rgba(m.theme.foregroundMuted));
      });
      expect(m.cellAt(providers.x, providers.y - 1)?.fg).toEqual(rgba(m.theme.border));
      await m.click("Providers", MouseButtons.RIGHT, offset);
      expect(m.app.state.menuTab()).toBe("repository");
      await m.click("Providers", MouseButtons.LEFT, offset);
      expect(m.app.state.menuTab()).toBe("providers");
      expect(m.span("Providers")?.fg).toEqual(rgba(m.theme.accent));
      expect(m.cellAt(providers.x, providers.y - 1)?.fg).toEqual(rgba(m.theme.accent));
      await m.click("Repository", MouseButtons.LEFT, offset);
    }
    await m.key("ARROW_RIGHT");
    expect(m.app.state.menuTab()).toBe("branch");
    await m.key("ARROW_LEFT");
    expect(m.app.state.menuTab()).toBe("repository");
  });
});

test("menu row hover never selects; clicks share copy, action, dialog, toggle, cycle, section and branch dispatch", async () => {
  await withSetup(await renderMenu(), async m => {
    const origin = "https://github.com/owner/menu-mouse.git";
    const highlight = rgba(m.theme.backgroundElement);
    for (const label of [
      "Group",
      "Fetch remote",
      "Colour theme",
      "Page size",
      "Show all branches",
      "/repo/menu-mouse",
    ]) {
      await m.move(label);
      await eventually(async () => {
        await m.flush();
        expect(m.span(label)?.bg).toEqual(highlight);
      });
      expect(m.span(origin)?.fg).toEqual(rgba(m.theme.accent));
      expect(m.input()).toBeUndefined();
      await m.move();
      await eventually(async () => {
        await m.flush();
        expect(m.span(label)?.bg).not.toEqual(highlight);
      });
    }
    await m.click("Origin");
    expect(m.copy).not.toHaveBeenCalled();
    await m.click("Fetch remote", MouseButtons.RIGHT);
    expect(m.fetch).not.toHaveBeenCalled();
    await m.click("Fetch remote");
    expect(m.fetch).toHaveBeenCalledTimes(1);
    await m.key("RETURN");
    expect(m.fetch).toHaveBeenCalledTimes(2);
    await m.click("/repo/menu-mouse");
    expect(m.copy).toHaveBeenLastCalledWith("/repo/menu-mouse", "Directory");
    await m.click("Colour theme");
    expect(m.dialog).toHaveBeenLastCalledWith("theme");
    await m.click("Show all branches");
    expect(m.app.state.showAllBranches()).toBe(false);
    await m.click("Page size");
    expect(m.app.state.maxCount()).not.toBe(100);
    expect(m.reload).toHaveBeenCalledTimes(2);
    expect(m.write).toHaveBeenCalledTimes(2);
    await m.click("Providers");
    for (const label of ["GitHub", "Last refresh", "Allow host"]) {
      await m.move(label);
      expect(m.span(label)?.bg).not.toEqual(highlight);
      await m.click(label);
      expect(m.input()).toBeUndefined();
      expect(m.write).toHaveBeenCalledTimes(2);
    }
    await m.click("Cache count");
    expect(m.github().cacheLimit).toBe(500);
    await m.click("GitHub", MouseButtons.LEFT, 1);
    expect(m.github().enabled).toBe(false);
    await m.click("Branches");
    for (const label of ["Checked out", "main", "Clear filter"]) {
      await m.click(label);
      expect(m.branch).not.toHaveBeenCalled();
      expect(m.close).not.toHaveBeenCalled();
    }
    await m.move("feature-mouse");
    await eventually(async () => {
      await m.flush();
      expect(m.span("feature-mouse")?.bg).toEqual(highlight);
    });
    expect(m.span("feature-mouse")?.fg).toEqual(rgba(m.theme.foreground));
    await m.move();
    await eventually(async () => {
      await m.flush();
      expect(m.span("feature-mouse")?.bg).not.toEqual(highlight);
    });
    await m.click("Local");
    expect(m.frame()).not.toContain("feature-mouse");
    await m.key("RETURN");
    expect(m.frame()).toContain("feature-mouse");
    await m.click("feature-mouse");
    expect(m.branch).toHaveBeenLastCalledWith("refs/heads/feature-mouse");
    expect(m.close).toHaveBeenCalledTimes(1);
  });
});

test("a drag over a menu toggle changes and writes nothing; a click on it still toggles", async () => {
  await withSetup(await renderMenu(), async m => {
    const label = m.point("Show all branches", 0);
    await m.mockMouse.drag(label.x, label.y, label.x + "Show all branches".length, label.y);
    await m.flush();
    expect(m.app.state.showAllBranches()).toBe(true);
    expect(m.write).not.toHaveBeenCalled();
    await m.click("Show all branches");
    expect(m.app.state.showAllBranches()).toBe(false);
  });
});

test("menu mouse and keyboard cycle large cache limits while fetch size remains bounded", async () => {
  await withSetup(await renderMenu(), async m => {
    await m.click("Providers");
    await m.click("Cache count");
    expect(m.github().cacheLimit).toBe(500);
    for (const limit of [1000, 50, 100, 200] as const) {
      await m.key("RETURN");
      expect(m.github().cacheLimit).toBe(limit);
      expect(m.github().fetchDepth).toBe(20);
      expect(m.write).toHaveBeenLastCalledWith(
        expect.objectContaining({ providers: { github: expect.objectContaining({ cacheLimit: limit }) } }),
        "/repo/menu-mouse",
      );
    }
    for (const limit of [500, 1000, 50, 100, 200] as const) {
      await m.click("Cache count");
      expect(m.github().cacheLimit).toBe(limit);
    }
    await m.click("Fetch size");
    expect(m.github().fetchDepth).toBe(50);
    await m.key("RETURN");
    expect(m.github().fetchDepth).toBe(10);
    await m.key("RETURN");
    expect(m.github().fetchDepth).toBe(20);
    expect(m.github().cacheLimit).toBe(200);
  });
});

test("menu editable clicks preserve caret and drafts, save before navigation, reject invalid drafts and cancel before close", async () => {
  await withSetup(await renderMenu(), async m => {
    await m.click("Group");
    const input = m.input();
    if (!input) throw new Error("Clicking Group must create a native input");
    expect(input.focused).toBe(true);
    await m.type("draft");
    await m.move("App name");
    expect(m.input()).toBe(input);
    expect(input.focused).toBe(true);
    expect(input.value).toBe("draft");
    await m.mockMouse.click(input.x + 1, input.y);
    await m.flush();
    expect(m.input()).toBe(input);
    expect(input.value).toBe("draft");
    expect(input.cursorOffset).toBe(1);
    await m.click("Group");
    expect(input.value).toBe("draft");
    expect(m.write).not.toHaveBeenCalled();
    await m.click("App name");
    expect(m.write).toHaveBeenLastCalledWith(expect.objectContaining({ group: "draft" }), "/repo/menu-mouse");
    expect(m.input()?.value).toBe("");
    await m.type("mouse app");
    await m.click("Providers");
    expect(m.write).toHaveBeenLastCalledWith(expect.objectContaining({ appName: "mouse app" }), "/repo/menu-mouse");
    expect(m.app.state.menuTab()).toBe("providers");
    expect(m.input()).toBeUndefined();
    await m.click("Repository");
    const writes = m.write.mock.calls.length;
    await m.click("Group");
    expect(m.input()?.value).toBe("draft");
    await m.key("ESCAPE");
    expect(m.input()).toBeUndefined();
    await m.key("RETURN");
    expect(m.input()?.focused).toBe(true);
    await m.key("END");
    await m.type(" saved");
    await m.key("RETURN");
    expect(m.write).toHaveBeenLastCalledWith(expect.objectContaining({ group: "draft saved" }), "/repo/menu-mouse");
    expect(m.input()).toBeUndefined();
    await m.click("Group");
    await m.type(" abandoned");
    await m.click("Fetch remote");
    expect(m.write).toHaveBeenCalledTimes(writes + 2);
    expect(m.fetch).toHaveBeenCalledTimes(1);
    expect(m.input()).toBeUndefined();
    await m.click("esc close");
    expect(m.close).toHaveBeenCalledTimes(1);
  });
});

test("Group and App name take 64 characters at most: what is typed past them is left out, and Enter saves it", async () => {
  await withSetup(await renderMenu(), async m => {
    for (const [label, key] of [
      ["Group", "group"],
      ["App name", "appName"],
    ] as const) {
      await m.click(label);
      await m.type("x".repeat(70));
      expect(m.input()?.value).toBe("x".repeat(64));
      await m.key("RETURN");
      expect(m.input()).toBeUndefined();
      expect(m.write).toHaveBeenLastCalledWith(expect.objectContaining({ [key]: "x".repeat(64) }), "/repo/menu-mouse");
    }
  });
});

test("menu footer Enter activates, starts editing and saves; Escape cancels without closing or writing", async () => {
  await withSetup(await renderMenu(100), async m => {
    await m.click("Fetch remote");
    expect(m.fetch).toHaveBeenCalledTimes(1);
    await m.move("enter confirm");
    await m.click("enter confirm", MouseButtons.RIGHT);
    expect(m.fetch).toHaveBeenCalledTimes(1);
    await m.click("enter confirm");
    expect(m.fetch).toHaveBeenCalledTimes(2);
    await m.click("Group");
    await m.click("esc cancel");
    expect(m.input()).toBeUndefined();
    expect(m.close).not.toHaveBeenCalled();
    await m.move("enter edit");
    await m.click("enter edit", MouseButtons.RIGHT);
    expect(m.input()).toBeUndefined();
    await m.click("enter edit");
    expect(m.input()?.focused).toBe(true);
    await m.type("footer group");
    const draft = m.input();
    await m.move("enter save");
    await m.click("enter save", MouseButtons.RIGHT);
    expect(m.input()).toBe(draft);
    expect(m.input()?.value).toBe("footer group");
    expect(m.write).not.toHaveBeenCalled();
    await m.click("enter save");
    expect(m.write).toHaveBeenCalledTimes(1);
    expect(m.write).toHaveBeenLastCalledWith(expect.objectContaining({ group: "footer group" }), "/repo/menu-mouse");
    expect(m.input()).toBeUndefined();
    await m.click("enter edit");
    await m.key("END");
    await m.type(" abandoned");
    const abandoned = m.input();
    await m.move("esc cancel");
    await m.click("esc cancel", MouseButtons.RIGHT);
    expect(m.input()).toBe(abandoned);
    expect(m.input()?.value).toBe("footer group abandoned");
    expect(m.write).toHaveBeenCalledTimes(1);
    await m.click("esc cancel");
    expect(m.input()).toBeUndefined();
    expect(m.write).toHaveBeenCalledTimes(1);
    expect(m.close).not.toHaveBeenCalled();
    await m.click("enter edit");
    expect(m.input()?.value).toBe("footer group");
    await m.click("esc cancel");
    await m.click("Providers");
    await m.click("New job");
    await m.click("esc cancel");
    await m.click("enter edit");
    expect(m.input()?.focused).toBe(true);
    await m.click("enter save");
    // Empty, it holds nothing to add: Enter leaves it.
    expect(m.input()).toBeUndefined();
    expect(m.write).toHaveBeenCalledTimes(1);
    await m.click("enter edit");
    const url = "https://jenkins.example.com/job/footer/";
    await m.type(url);
    await m.click("enter save");
    expect(m.jenkins().jobs).toEqual([{ url }]);
    expect(m.write).toHaveBeenCalledTimes(2);
    expect(m.input()).toBeUndefined();
    expect(m.span("New job")?.fg).toEqual(rgba(m.theme.accent));
    await m.click("enter edit");
    expect(m.input()?.value).toBe("");
    await m.type("https://jenkins.example.com/job/abandoned/");
    await m.click("esc cancel");
    expect(m.jenkins().jobs).toEqual([{ url }]);
    expect(m.write).toHaveBeenCalledTimes(2);
    expect(m.input()).toBeUndefined();
    expect(m.close).not.toHaveBeenCalled();
  });
});

test("saving an inserting provider draft keeps the clicked target, including repeated row labels", async () => {
  await withSetup(await renderMenu(100), async m => {
    await m.click("Providers");
    await m.click("New job");
    await m.type("https://jenkins.example.com/job/mouse/");
    await m.click("Snyk", MouseButtons.LEFT, 1);
    expect(m.jenkins().jobs).toEqual([{ url: "https://jenkins.example.com/job/mouse/" }]);
    expect(m.snyk().enabled).toBe(true);
    expect(m.github().enabled).toBe(true);
    expect(m.jenkins().enabled).toBe(true);
    expect(m.input()).toBeUndefined();
    await m.key("RETURN");
    expect(m.snyk().enabled).toBe(false);
  });
});

test("Enter saves provider additions once, exits input, retains selection and supports repeated editing", async () => {
  await withSetup(await renderMenu(100), async m => {
    await m.click("Providers");
    for (const provider of [
      {
        label: "New job",
        values: ["https://jenkins.example.com/job/first/", "https://jenkins.example.com/job/second/"],
        entries: () => m.jenkins().jobs.map(job => job.url),
      },
      {
        enable: "OpenShift",
        label: "New namespace",
        values: ["first-namespace", "second-namespace"],
        entries: () => m.openshift().namespaces,
      },
      {
        enable: "Snyk",
        label: "New branch",
        values: ["main", "feature-mouse"],
        entries: () => m.snyk().autoScanBranches,
      },
    ]) {
      if (provider.enable) await m.click(provider.enable, MouseButtons.LEFT, 1);
      await m.click(provider.label);
      await m.move();
      const writes = m.write.mock.calls.length;
      for (const [index, value] of provider.values.entries()) {
        await m.type(value);
        expect(m.input()?.value).toBe(value);
        await m.key("RETURN");
        expect(provider.entries()).toEqual(provider.values.slice(0, index + 1));
        expect(m.write).toHaveBeenCalledTimes(writes + index + 1);
        expect(m.input()).toBeUndefined();
        expect(m.span(provider.label)?.fg).toEqual(rgba(m.theme.accent));
        await m.key("RETURN");
        expect(m.input()?.focused).toBe(true);
        expect(m.input()?.value).toBe("");
        await m.key("RETURN");
        expect(m.input()).toBeUndefined();
        expect(m.write).toHaveBeenCalledTimes(writes + index + 1);
        await m.key("RETURN");
        expect(m.input()?.value).toBe("");
      }
      await m.type("invalid value");
      const invalid = m.input();
      await m.key("RETURN");
      expect(m.input()).toBe(invalid);
      expect(m.input()?.value).toBe("invalid value");
      expect(provider.entries()).toEqual(provider.values);
      expect(m.write).toHaveBeenCalledTimes(writes + 2);
      // A click elsewhere saves the draft first: refused, it leaves the field open.
      await m.click("Repository");
      expect(m.app.state.menuTab()).toBe("providers");
      expect(m.input()).toBe(invalid);
      await m.key("ESCAPE");
      expect(m.input()).toBeUndefined();
      expect(m.close).not.toHaveBeenCalled();
      await m.key("RETURN");
      expect(m.input()?.value).toBe("");
      await m.key("ESCAPE");
    }
  });
});

test("menu native wheel scrolls without selecting or activating; keyboard navigation and Escape are unchanged", async () => {
  await withSetup(await renderMenu(30), async m => {
    const scrollbox = m.findNode(ScrollBoxRenderable);
    const { x, y } = m.point("/repo/menu-mouse");
    await m.mockMouse.scroll(x, y, "down");
    await m.flush();
    expect(scrollbox.scrollTop).toBeGreaterThan(0);
    expect(m.copy).not.toHaveBeenCalled();
    expect(m.write).not.toHaveBeenCalled();
    expect(m.fetch).not.toHaveBeenCalled();
    expect(m.input()).toBeUndefined();
    await m.key("RETURN");
    expect(m.copy).toHaveBeenLastCalledWith("https://github.com/owner/menu-mouse.git", "URL");
    await m.keys("ARROW_DOWN", "RETURN");
    expect(m.copy).toHaveBeenLastCalledWith("/repo/menu-mouse", "Directory");
    await m.key("ARROW_DOWN");
    expect(m.input()).toBeUndefined();
    await m.key("RETURN");
    expect(m.input()?.focused).toBe(true);
    await m.key("ESCAPE");
    expect(m.close).not.toHaveBeenCalled();
    await m.key("ESCAPE");
    expect(m.close).toHaveBeenCalledTimes(1);
  });
});

test("typing q into a menu field edits it instead of quitting; q quits again once editing ends", async () => {
  const m = await renderMenu();
  const destroy = spyOn(m.renderer, "destroy").mockImplementation(() => {});
  try {
    await m.click("Group");
    expect(m.input()?.focused).toBe(true);
    await m.type("quality");
    expect(m.input()?.value).toBe("quality");
    expect(destroy).not.toHaveBeenCalled();
    await m.key("RETURN");
    expect(m.write).toHaveBeenLastCalledWith(expect.objectContaining({ group: "quality" }), "/repo/menu-mouse");
    await m.type("q");
    expect(destroy).toHaveBeenCalledTimes(1);
  } finally {
    destroy.mockRestore();
    await m.dispose();
  }
});

test("f runs the Fetch remote hotkey on rows that cannot be forgotten", async () => {
  await withSetup(await renderMenu(), async m => {
    expect(m.frame()).toContain("Fetch remote");
    await m.key("f");
    expect(m.fetch).toHaveBeenCalledTimes(1);
  });
});

test("Last fetch says fetching only during a remote fetch, not while paging in history", async () => {
  await withSetup(await renderMenu(), async m => {
    m.app.actions.setFetching(true, true);
    await m.flush();
    expect(m.frame()).not.toContain("fetching…");
    m.app.actions.setFetching(true);
    await m.flush();
    expect(m.frame()).toContain("fetching…");
  });
});

test("Showing names the current branch when all branches are off, and (all branches) when on", async () => {
  await withSetup(await renderMenu(), async m => {
    m.app.actions.setShowAllBranches(false);
    await m.click("Branches");
    const showing = () => m.rows()[m.lineIndex("Showing") + 1] ?? "";
    expect(showing()).toContain("main");
    expect(m.frame()).not.toContain("(all branches)");
    m.app.actions.setShowAllBranches(true);
    await m.flush();
    expect(showing()).toContain("(all branches)");
  });
});

test("on a small screen the Branches tab opens with its selected row in view, as its footer's enter names it", async () => {
  await withSetup(await renderMenu(20), async m => {
    await m.click("Branches");
    await waitForFrame(m, "enter collapse");
    // The footer's Enter collapses the Local section: that row is on screen, not below it.
    await waitForFrame(m, "Local (2)");
  });
});

test("on a small screen (80x20) the Menu still lists several rows and fits the screen", async () => {
  await withSetup(await renderMenu(20), async m => {
    const list = descendants(m.renderer.root).find((n): n is ScrollBoxRenderable => n instanceof ScrollBoxRenderable);
    expect(list).toBeDefined();
    expect(list?.viewport.height ?? 0).toBeGreaterThanOrEqual(7);
    expect(m.point("Menu").y).toBeGreaterThanOrEqual(1);
    expect(m.frame()).toContain("esc");
  });
});
