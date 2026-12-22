import { expect, test } from "bun:test";
import { ScrollBoxRenderable } from "@opentui/core";
import { MouseButtons } from "@opentui/core/testing";
import { createSignal, Show } from "solid-js";
import packageJson from "../../../../package.json";
import { addDebugEvent, clearDebugEvents } from "../../../core/debug-events";
import { testRender } from "../../../testing/render";
import { MOUSE_RENDER_OPTS, rgba, screenHelpers } from "../../../testing/ui-harness";
import { eventually, waitForFrame } from "../../../testing/wait";
import { createThemeState, ThemeContext } from "../../context/theme";
import { KEYBINDS } from "../../keybinds";
import DebugDialog from "./debug-dialog";
import HelpDialog from "./help-dialog";

async function mountDialog(initial: "help" | "debug") {
  const theme = createThemeState();
  const [dialog, setDialog] = createSignal<"help" | "debug" | null>(initial);
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <Show when={dialog() === "help"}>
          <HelpDialog onClose={() => setDialog(null)} />
        </Show>
        <Show when={dialog() === "debug"}>
          <DebugDialog gitColor={theme.theme().gitBg} onClose={() => setDialog(null)} />
        </Show>
      </ThemeContext.Provider>
    ),
    { ...MOUSE_RENDER_OPTS, width: 110 },
  );
  const screen = screenHelpers(setup);
  await screen.flush();
  const span = (label: string) =>
    setup.captureSpans().lines[screen.point(label).y]?.spans.find(s => s.text.includes(label));
  return { ...setup, ...screen, span, theme: theme.theme(), dialog, setDialog };
}

test("Help tabs hover and click. Help and Debug support wheel and clickable close", async () => {
  const d = await mountDialog("help");
  try {
    const sections = KEYBINDS.general.filter(row => row.kind === "section").map(row => row.label);
    expect(sections).toContain("Colour theme");
    expect(sections).not.toContain("Theme inspector");
    expect(sections).not.toContain("Configuration and Windows");
    const themeStart = KEYBINDS.general.findIndex(row => row.kind === "section" && row.label === "Colour theme");
    const themeEnd = KEYBINDS.general.findIndex(row => row.kind === "section" && row.label === "Help");
    expect(
      KEYBINDS.general
        .slice(themeStart + 1, themeEnd)
        .filter(r => r.kind === "binding")
        .map(r => r.key),
    ).toEqual(["↑/↓  or  j/k", "shift ↑/↓", "enter", "esc", "d", "page up/page down"]);
    const header = d.line("esc close");
    expect(header).toContain("Help");
    expect(header).not.toContain("codepulse");
    expect(d.frame()).toContain(`codepulse v${packageJson.version}`);
    const versionRow = d.line(`codepulse v${packageJson.version}`);
    expect(versionRow).toContain("switch tab");
    expect(versionRow).toContain("scroll");
    expect(d.span("General")?.fg).toEqual(rgba(d.theme.accent));
    const commands = d.point("Commands");
    const tabBorder = () => d.cellAt(commands.x, commands.y - 1)?.fg;
    await d.move(commands);
    // The hover shows, and clears once the mouse is gone: on a slow runner a frame later.
    await eventually(async () => {
      await d.flush();
      expect(d.span("Commands")?.fg).toEqual(rgba(d.theme.foreground));
    });
    expect(tabBorder()).toEqual(rgba(d.theme.foreground));
    expect(d.span("General")?.fg).toEqual(rgba(d.theme.accent));
    await d.move();
    await eventually(async () => {
      await d.flush();
      expect(d.span("Commands")?.fg).toEqual(rgba(d.theme.foregroundMuted));
    });
    expect(tabBorder()).toEqual(rgba(d.theme.border));
    await d.click("Commands", MouseButtons.RIGHT);
    expect(d.span("General")?.fg).toEqual(rgba(d.theme.accent));
    await d.click("Commands");
    expect(d.frame()).toContain(`codepulse v${packageJson.version}`);
    expect(d.span("Commands")?.fg).toEqual(rgba(d.theme.accent));
    expect(tabBorder()).toEqual(rgba(d.theme.accent));
    await d.click({ x: commands.x, y: commands.y + 1 });
    expect(d.span("Commands")?.fg).toEqual(rgba(d.theme.accent));
    const providers = d.point("Providers");
    await d.click({ x: providers.x, y: providers.y + 1 });
    expect(d.span("Providers")?.fg).toEqual(rgba(d.theme.accent));
    await d.click({ x: commands.x, y: commands.y - 1 });
    expect(d.span("Commands")?.fg).toEqual(rgba(d.theme.accent));
    await d.click("Providers");
    expect(d.span("Providers")?.fg).toEqual(rgba(d.theme.accent));
    await d.key("ARROW_LEFT");
    expect(d.span("Commands")?.fg).toEqual(rgba(d.theme.accent));
    await d.click("General");
    for (const kind of ["help", "debug"] as const) {
      if (kind === "debug") {
        for (let i = 0; i < 30; i++) addDebugEvent({ source: "Git", message: `Mouse test event ${i}` });
        d.setDialog("debug");
        await d.flush();
      }
      const scrollbox = d.findNode(ScrollBoxRenderable);
      const top = scrollbox.scrollTop;
      await d.mockMouse.scroll(scrollbox.x + 6, scrollbox.y + 1, "down");
      await d.flush();
      expect(scrollbox.scrollTop).toBeGreaterThan(top);
      await d.move("esc close");
      await eventually(async () => {
        await d.flush();
        expect(d.span("close")?.fg).toEqual(rgba(d.theme.foreground));
      });
      expect(d.span("close")?.bg).not.toEqual(rgba(d.theme.backgroundElementActive));
      await d.click("esc close", MouseButtons.RIGHT);
      expect(d.dialog()).toBe(kind);
      await d.click("esc close");
      expect(d.dialog()).toBeNull();
    }
  } finally {
    try {
      await d.dispose();
    } finally {
      clearDebugEvents();
    }
  }
});

test("Debug says under its list which way there is more, at the list's left with an empty line above", async () => {
  clearDebugEvents();
  for (let i = 0; i < 40; i++) addDebugEvent({ source: "Git", message: `Scroll test event ${i}` });
  const d = await mountDialog("debug");
  try {
    let frame = await waitForFrame(d, "↓  more");
    const rows = frame.split("\n");
    const at = rows.findIndex(row => row.includes("↓  more"));
    expect(rows[at - 1]?.trim()).toBe("");
    expect(rows[at]?.indexOf("↓  more")).toBe(rows[d.lineIndex("Provider")]?.indexOf("Provider"));
    await d.key("j");
    frame = await waitForFrame(d, "↑↓ more");
    await d.key("g", { shift: true });
    frame = await waitForFrame(d, "↑  more");
    expect(frame).not.toContain("↓");
  } finally {
    clearDebugEvents();
    await d.dispose();
  }
});

test("Debug keeps the marker's line empty when its list all shows", async () => {
  clearDebugEvents();
  addDebugEvent({ source: "Git", message: "only event" });
  const d = await mountDialog("debug");
  try {
    expect(d.frame()).toContain("only event");
    expect(d.frame()).not.toContain("more");
  } finally {
    clearDebugEvents();
    await d.dispose();
  }
});

test("Help says which way its tab has more before the version, at the footer's left", async () => {
  const d = await mountDialog("help");
  try {
    const version = `codepulse v${packageJson.version}`;
    const frame = await waitForFrame(d, `↓  more · ${version}`);
    const row = frame.split("\n")[d.lineIndex(version)] ?? "";
    // The marker where the list's keys start: the dialog's padding, as every footer's left.
    expect(row.indexOf("↓  more")).toBe(d.rows()[d.lineIndex("Open search mode")]?.indexOf("/"));
    await d.key("g", { shift: true });
    await waitForFrame(d, `↑  more · ${version}`);
  } finally {
    await d.dispose();
  }
});

test("Help's next tab starts at its top, whatever was scrolled on the last one", async () => {
  const d = await mountDialog("help");
  try {
    const scrollbox = () => d.findNode(ScrollBoxRenderable);
    await d.key("g", { shift: true });
    await waitForFrame(d, "↑  more");
    expect(scrollbox()?.scrollTop ?? 0).toBeGreaterThan(0);
    await d.key("ARROW_RIGHT");
    await d.flush();
    expect(scrollbox()?.scrollTop).toBe(0);
    await d.key("g", { shift: true });
    await d.flush();
    await d.click("General");
    await d.flush();
    expect(scrollbox()?.scrollTop).toBe(0);
  } finally {
    await d.dispose();
  }
});

test("Help pages with page down and page up, and its footer says so", async () => {
  const d = await mountDialog("help");
  try {
    const scrollbox = d.findNode(ScrollBoxRenderable);
    expect(d.line(`codepulse v${packageJson.version}`)).toContain("↑/↓ page up/down scroll");
    await d.key("\u001b[6~");
    expect(scrollbox.scrollTop).toBe(scrollbox.viewport.height);
    await d.key("\u001b[5~");
    expect(scrollbox.scrollTop).toBe(0);
  } finally {
    await d.dispose();
  }
});

test("Help's footer names page up and page down at 80 columns, whole", async () => {
  const theme = createThemeState();
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <HelpDialog onClose={() => {}} />
      </ThemeContext.Provider>
    ),
    { width: 80, height: 24 },
  );
  try {
    const frame = await waitForFrame(setup, `↓  more · codepulse v${packageJson.version}`);
    expect(frame).toContain("←/→ switch tab · ↑/↓ page up/down scroll");
  } finally {
    await setup.dispose();
  }
});

test("Help never breaks a line inside a parenthesis", async () => {
  const theme = createThemeState();
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <HelpDialog onClose={() => {}} />
      </ThemeContext.Provider>
    ),
    { ...MOUSE_RENDER_OPTS, height: 400 },
  );
  const screen = screenHelpers(setup);
  try {
    await waitForFrame(setup, "Commands");
    for (const tab of ["General", "Commands", "Providers"]) {
      await screen.click(tab);
      const frame = await waitForFrame(setup, `codepulse v${packageJson.version}`);
      expect(frame.split("\n").filter(row => row.trimEnd().endsWith("("))).toEqual([]);
    }
  } finally {
    await setup.dispose();
  }
});

test("Debug colours an error red whatever its source", async () => {
  clearDebugEvents();
  addDebugEvent({ source: "GitHub", message: "provider request failed", status: "error" });
  addDebugEvent({ source: "Git", message: "plain git event" });
  const d = await mountDialog("debug");
  try {
    expect(d.span("provider request failed")?.fg).toEqual(rgba(d.theme.error));
    expect(d.span("plain git event")?.fg).toEqual(rgba(d.theme.foreground));
  } finally {
    clearDebugEvents();
    await d.dispose();
  }
});

test("Debug marks a failed command or request in the status column", async () => {
  clearDebugEvents();
  addDebugEvent({ source: "Git", message: "git fetch --all --prune", status: "exit 128" });
  addDebugEvent({ source: "GitHub", message: "GET /runs", status: "401" });
  addDebugEvent({ source: "Snyk", message: "snyk test (failed)", status: "2", failed: true });
  addDebugEvent({ source: "Snyk", message: "snyk test (vulnerable)", status: "1", failed: false });
  addDebugEvent({ source: "GitHub", message: "POST /graphql", status: "200" });
  addDebugEvent({ source: "Git", message: "git status", status: "ok" });
  const d = await mountDialog("debug");
  try {
    const statusOf = (message: string, status: string) =>
      d.captureSpans().lines[d.lineIndex(message)]?.spans.find(span => span.text.trim() === status);
    const error = rgba(d.theme.error);
    const muted = rgba(d.theme.foregroundMuted);
    for (const [msg, st, col] of [
      ["git fetch --all --prune", "exit 128", error],
      ["GET /runs", "401", error],
      ["snyk test (failed)", "2", error],
      ["snyk test (vulnerable)", "1", muted],
      ["POST /graphql", "200", muted],
      ["git status", "ok", muted],
    ] as const) {
      expect(statusOf(msg, st)?.fg).toEqual(col);
    }
    expect(d.span("git fetch")?.fg).toEqual(rgba(d.theme.foreground));
  } finally {
    clearDebugEvents();
    await d.dispose();
  }
});
