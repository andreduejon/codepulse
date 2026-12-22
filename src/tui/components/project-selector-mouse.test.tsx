import { expect, spyOn, test } from "bun:test";
import { resolve } from "node:path";
import { type BoxRenderable, InputRenderable, ScrollBoxRenderable } from "@opentui/core";
import { MouseButtons } from "@opentui/core/testing";
import { createSignal, Show } from "solid-js";
import packageJson from "../../../package.json";
import * as configWrite from "../../adapters/settings/config-write";
import type { GitPort } from "../../core/git/port";
import type { KnownRepoInfo } from "../../core/settings/config";
import { testRender } from "../../testing/render";
import { MOUSE_RENDER_OPTS, rgba, screenHelpers, withSetup } from "../../testing/ui-harness";
import { eventually, settle } from "../../testing/wait";
import { defaultPorts, PortsContext, resolvePorts } from "../context/ports";
import { createThemeState, ThemeContext } from "../context/theme";
import ProjectSelector from "./project-selector";

/** Every made-up path is a repository's top folder: a path that is none is refused (project-selector-edges.test.tsx). */
const repositoriesAnywhere = { ...defaultPorts().git, getRepoRoot: async (path: string) => path } as GitPort;

async function mountSelector(knownRepos: KnownRepoInfo[], currentRepo = "/repo/mouse-current") {
  const theme = createThemeState();
  const selected: string[] = [];
  const [open, setOpen] = createSignal(true);
  let cancelled = 0;
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <PortsContext.Provider value={resolvePorts({ git: repositoriesAnywhere })}>
          <Show when={open()}>
            <ProjectSelector
              knownRepos={knownRepos}
              currentRepo={currentRepo}
              onSelectRepo={path => selected.push(path)}
              onCancel={() => {
                cancelled++;
                setOpen(false);
              }}
            />
          </Show>
        </PortsContext.Provider>
      </ThemeContext.Provider>
    ),
    { ...MOUSE_RENDER_OPTS, width: 110, height: 40 },
  );
  const screen = screenHelpers(setup);
  await screen.flush();
  const span = (label: string) =>
    setup.captureSpans().lines[screen.point(label).y]?.spans.find(s => s.text.includes(label));
  return { ...setup, ...screen, span, theme: theme.theme(), selected, open, setOpen, cancelled: () => cancelled };
}

test("repo selector hover, mouse selection, path draft, Escape and keyboard share in-app behavior", async () => {
  const remove = spyOn(configWrite, "removeRepoConfig").mockReturnValue(true);
  const d = await mountSelector([
    { path: "/repo/mouse-alpha", appName: "Alpha", group: "Group A" },
    { path: "/repo/mouse-beta", appName: "Beta", group: "Group A" },
    { path: "/repo/mouse-current", appName: "Current", group: "Group B" },
  ]);
  const destroy = spyOn(d.renderer, "destroy");
  try {
    const input = d.findNode(InputRenderable);
    const highlight = rgba(d.theme.backgroundElement);
    for (const label of ["Group A", "Group B", "Alpha"]) expect(d.span(label)?.fg).toEqual(rgba(d.theme.accent));
    await d.move("Beta");
    // The hover shows, and clears once the mouse is gone: on a slow runner a frame later.
    await eventually(async () => {
      await d.flush();
      expect(d.span("Beta")?.bg).toEqual(highlight);
    });
    expect(d.span("Alpha")?.fg).toEqual(rgba(d.theme.accent));
    expect(input.focused).toBe(false);
    expect(d.selected).toEqual([]);
    await d.move();
    await eventually(async () => {
      await d.flush();
      expect(d.span("Beta")?.bg).not.toEqual(highlight);
    });
    await d.move("Enter custom path…");
    await eventually(async () => {
      await d.flush();
      expect((input.parent as BoxRenderable).backgroundColor).toEqual(highlight);
    });
    expect(input.focused).toBe(false);
    await d.move();
    await eventually(async () => {
      await d.flush();
      expect((input.parent as BoxRenderable).backgroundColor).not.toEqual(highlight);
    });

    for (const label of ["Group A", "Group B", "Current (current)"]) {
      await d.move(label);
      expect(d.span(label)?.bg).not.toEqual(highlight);
      await d.click(label);
      expect(d.span("Alpha")?.fg).toEqual(rgba(d.theme.accent));
    }
    const group = d.point("Group B");
    await d.click({ x: group.x, y: group.y - 1 });
    expect(d.span("Alpha")?.fg).toEqual(rgba(d.theme.accent));
    await d.click("Beta", MouseButtons.RIGHT);
    expect(d.selected).toEqual([]);
    await d.click("Beta");
    expect(d.selected).toEqual(["/repo/mouse-beta"]);
    await d.key("RETURN");
    expect(d.selected).toEqual(["/repo/mouse-beta", "/repo/mouse-beta"]);
    await d.keys("ARROW_UP", "RETURN");
    expect(d.selected.at(-1)).toBe("/repo/mouse-alpha");
    await d.keys("ARROW_DOWN", "ARROW_DOWN");
    expect(input.focused).toBe(true);
    await d.key("ESCAPE");
    expect(input.focused).toBe(false);

    await d.click("Enter custom path…", MouseButtons.RIGHT);
    expect(input.focused).toBe(false);
    await d.click("Enter custom path…");
    expect(input.focused).toBe(true);
    await d.type("/repo/draft-jkq");
    await d.move("Beta");
    expect(input.focused).toBe(true);
    expect(input.value).toBe("/repo/draft-jkq");
    await d.type("-more");
    expect(input.value).toBe("/repo/draft-jkq-more");
    await d.click({ x: input.x + 2, y: input.y });
    expect(input.cursorOffset).toBe(2);
    expect(input.value).toBe("/repo/draft-jkq-more");
    await d.move("esc list");
    await eventually(async () => {
      await d.flush();
      expect(d.span("list")?.fg).toEqual(rgba(d.theme.foreground));
    });
    expect(d.span("list")?.bg).not.toEqual(highlight);
    await d.move();
    await eventually(async () => {
      await d.flush();
      expect(d.span("list")?.fg).toEqual(rgba(d.theme.foregroundMuted));
    });
    await d.click("esc list", MouseButtons.RIGHT);
    expect(input.focused).toBe(true);
    expect(input.value).toBe("/repo/draft-jkq-more");
    await d.click("esc list");
    expect(input.focused).toBe(false);
    expect(input.value).toBe("");
    expect(d.cancelled()).toBe(0);
    await d.click("Enter custom path…");
    await d.type("/repo/keyboard-draft");
    await d.key("ESCAPE");
    expect(input.value).toBe("");
    expect(input.focused).toBe(false);
    await d.click("Enter custom path…");
    await d.type("/repo/mouse-custom");
    const selections = d.selected.length;
    await d.move("enter open");
    expect(d.selected).toHaveLength(selections);
    await d.click("enter open", MouseButtons.RIGHT);
    expect(d.selected).toHaveLength(selections);
    expect(input.value).toBe("/repo/mouse-custom");
    await d.click("enter open");
    expect(d.selected).toHaveLength(selections + 1);
    expect(d.selected.at(-1)).toBe(resolve("/repo/mouse-custom"));
    await d.key("RETURN");
    expect(d.selected.at(-1)).toBe(resolve("/repo/mouse-custom"));
    await d.key("ESCAPE");

    await d.move("Beta");
    await d.move("f forget");
    expect(remove).not.toHaveBeenCalled();
    await d.click("f forget", MouseButtons.RIGHT);
    expect(remove).not.toHaveBeenCalled();
    expect(d.frame()).toContain("Alpha");
    await d.click("f forget");
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith("/repo/mouse-alpha");
    expect(d.frame()).not.toContain("Alpha");
    expect(d.frame()).toContain("Beta");
    await d.click("esc back", MouseButtons.RIGHT);
    expect(d.cancelled()).toBe(0);
    await d.click("esc back");
    expect(d.cancelled()).toBe(1);
    expect(d.open()).toBe(false);
    d.setOpen(true);
    await d.flush();
    await d.key("ESCAPE");
    expect(d.cancelled()).toBe(2);
    d.setOpen(true);
    await d.flush();
    await d.move("q quit");
    expect(destroy).not.toHaveBeenCalled();
    await d.click("q quit", MouseButtons.RIGHT);
    expect(destroy).not.toHaveBeenCalled();
    const quit = d.point("q quit");
    await d.mockMouse.click(quit.x, quit.y);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(d.cancelled()).toBe(2);
  } finally {
    destroy.mockRestore();
    await d.dispose();
    remove.mockRestore();
  }
});

test("a drag over a repository opens nothing; a click on it still does", async () => {
  await withSetup(await mountSelector([{ path: "/repo/mouse-alpha", appName: "Alpha", group: "Group A" }]), async d => {
    const alpha = d.point("Alpha", 0);
    await d.mockMouse.drag(alpha.x, alpha.y, alpha.x + "Alpha".length, alpha.y);
    await d.flush();
    await settle();
    expect(d.selected).toEqual([]);
    await d.click("Alpha");
    await eventually(() => expect(d.selected).toEqual(["/repo/mouse-alpha"]));
  });
});

test("Escape closes a focused path input when there are no saved repos", async () => {
  await withSetup(await mountSelector([]), async d => {
    const input = d.findNode(InputRenderable);
    expect(input.focused).toBe(true);
    await d.type("/repo/no-saved-draft");
    await d.click("esc back");
    expect(d.open()).toBe(false);
    d.setOpen(true);
    await d.flush();
    await d.key("ESCAPE");
    expect(d.open()).toBe(false);
  });
});

test("repo selector wheel scrolls and keyboard reaches the path row", async () => {
  const repos = Array.from({ length: 30 }, (_, i) => ({
    path: `/repo/mouse-scroll-${i}`,
    appName: `Repo ${String(i).padStart(2, "0")}`,
    group: "Scrollable repos",
  }));
  await withSetup(await mountSelector(repos, "/repo/mouse-other"), async d => {
    const scrollbox = d.findNode(ScrollBoxRenderable);
    const input = d.findNode(InputRenderable);
    await d.mockMouse.scroll(scrollbox.x + 6, scrollbox.y + 2, "down");
    await d.flush();
    expect(scrollbox.scrollTop).toBeGreaterThan(0);
    expect(d.selected).toEqual([]);
    const top = scrollbox.scrollTop;
    await d.mockMouse.scroll(scrollbox.x + 6, scrollbox.y + 2, "up");
    await d.flush();
    expect(scrollbox.scrollTop).toBeLessThan(top);
    for (let i = 0; i < 30; i++) await d.key("ARROW_DOWN");
    expect(input.focused).toBe(true);
    expect(scrollbox.scrollTop).toBeGreaterThan(0);
    expect(d.frame()).toContain("Enter custom path…");
    await d.key("ESCAPE");
    expect(input.focused).toBe(false);
    expect(scrollbox.scrollTop).toBe(0);
  });
});

test("the version's row says at its left which way the list has more", async () => {
  const repos = Array.from({ length: 24 }, (_, i) => ({
    path: `/repo/many-${i}`,
    appName: `Many ${i}`,
    group: "Many",
  }));
  await withSetup(await mountSelector(repos), async d => {
    // The row less the card's left rule.
    const versionRow = () => (d.rows()[d.lineIndex(`v${packageJson.version}`)] ?? "").replace("│", "").trim();
    await eventually(() => expect(versionRow().startsWith("↓  more")).toBe(true));
    for (let i = 0; i < 40; i++) await d.key("ARROW_DOWN");
    await eventually(() => expect(versionRow().startsWith("↑  more")).toBe(true));
  });
});

test("the version's row has nothing at its left when the list all shows", async () => {
  await withSetup(await mountSelector([{ path: "/repo/one", appName: "One", group: "One" }]), async d => {
    expect((d.rows()[d.lineIndex(`v${packageJson.version}`)] ?? "").replace("│", "").trim()).toBe(
      `v${packageJson.version}`,
    );
  });
});
