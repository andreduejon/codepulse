import { expect, mock, test } from "bun:test";
import { ScrollBoxRenderable } from "@opentui/core";
import { MouseButtons } from "@opentui/core/testing";
import { createSignal, Show } from "solid-js";
import { testRender } from "../../../testing/render";
import { descendants, rgba, screenHelpers, withSetup } from "../../../testing/ui-harness";
import { eventually, waitFor, waitForFrame } from "../../../testing/wait";
import { type CustomTheme, createThemeState, ThemeContext, themeNames, themes } from "../../context/theme";
import { getStandardDialogFrame, NOT_SAVED } from "./dialog-chrome";
import ThemeDialog from "./theme-dialog";

const derivedTheme: CustomTheme = {
  id: "custom-nord",
  base: "nord",
  overrides: ["accent", "warning", "graphColors"],
  theme: {
    ...themes.nord,
    name: "Custom Nord",
    accent: "#123456",
    graphColors: ["#112233", ...themes.nord.graphColors.slice(1), "#fedcba"],
  },
};
const standaloneTheme: CustomTheme = {
  id: "custom-standalone",
  overrides: ["accent", "graphColors"],
  theme: { ...themes["catppuccin-mocha"], name: "Standalone" },
};

async function mountTheme(
  opts: {
    initial?: string;
    custom?: CustomTheme[];
    accentOverride?: string;
    width?: number;
    height?: number;
    mouse?: boolean;
    /** Whether the settings file takes the theme chosen: it does unless false. */
    saves?: boolean;
  } = {},
) {
  const theme = createThemeState(opts.initial ?? "catppuccin-mocha", opts.custom ?? []);
  const [open, setOpen] = createSignal(true);
  const onClose = mock(() => setOpen(false));
  const onSelect = mock((_name: string): boolean => opts.saves ?? true);
  const override = opts.accentOverride;
  const value = override ? { ...theme, theme: () => ({ ...theme.theme(), accent: override }) } : theme;
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={value}>
        <Show when={open()}>
          <ThemeDialog onClose={onClose} onSelect={onSelect} />
        </Show>
      </ThemeContext.Provider>
    ),
    {
      width: opts.width ?? 100,
      height: opts.height ?? 40,
      ...(opts.mouse ? { useMouse: true, enableMouseMovement: true } : {}),
    },
  );
  const s = screenHelpers(setup);
  await s.flush();
  const rowStarts = (label: string) => {
    const lines = s.rows();
    const y = lines.findIndex(line => line.trim().startsWith(label));
    expect(y).toBeGreaterThanOrEqual(0);
    return { y, x: lines[y].indexOf(label) + 1, text: lines[y], spans: setup.captureSpans().lines[y].spans };
  };
  const span = (label: string, starts = false) => {
    const y = starts ? rowStarts(label).y : s.point(label).y;
    return setup.captureSpans().lines[y]?.spans.find(sp => sp.text.includes(label));
  };
  const marker = (label: string, symbol: string, starts = false) => {
    const y = starts ? rowStarts(label).y : s.point(label).y;
    return setup.captureSpans().lines[y]?.spans.find(sp => sp.text.includes(symbol));
  };
  return { ...setup, ...s, theme, open, setOpen, onClose, onSelect, rowStarts, span, marker };
}

test("custom registries stay instance-local and leave predefined themes unchanged", () => {
  const originals = structuredClone(themes);
  const first = createThemeState(derivedTheme.id, [derivedTheme]);
  const alternate = { ...derivedTheme, theme: { ...derivedTheme.theme, accent: "#654321" } };
  const second = createThemeState(derivedTheme.id, [alternate, standaloneTheme]);
  const builtin = createThemeState();
  expect(first.theme()).toEqual(derivedTheme.theme);
  expect(second.theme()).toEqual(alternate.theme);
  expect(first.themes[standaloneTheme.id]).toBeUndefined();
  expect(builtin.themes[derivedTheme.id]).toBeUndefined();
  first.setTheme("nord");
  expect(first.theme()).toEqual(originals.nord);
  expect(second.themeName()).toBe(derivedTheme.id);
  expect(second.theme().accent).toBe("#654321");
  expect(themes).toEqual(originals);
  expect(themeNames).toEqual(Object.keys(originals));
});

test.each(["escape", "click"])(
  "custom sections skip headings, save custom IDs, and %s close restores the last applied custom",
  async close => {
    await withSetup(
      await mountTheme({ initial: "olive-garden", custom: [derivedTheme, standaloneTheme], mouse: true }),
      async d => {
        expect(d.rowStarts("Predefined").y).toBeLessThan(d.rowStarts(themes[themeNames[0]].name).y);
        expect(d.rowStarts("Custom").y).toBe(d.rowStarts(themes["olive-garden"].name).y + 2);
        expect(d.rows()[d.rowStarts("Custom").y - 1].trim()).toBe("");
        expect(d.rowStarts("Custom").y).toBeLessThan(d.rowStarts("Custom Nord").y);
        expect(d.frame()).not.toContain("*");
        expect(d.frame()).toContain("Standalone");
        expect(d.frame()).not.toContain("Standalone *");
        for (const builtin of Object.values(themes)) expect(d.frame()).toContain(builtin.name);
        for (const heading of ["Predefined", "Custom"]) {
          const r = d.rowStarts(heading);
          expect(r.spans.find(s => s.text.includes(heading))?.fg).toEqual(rgba(d.theme.theme().accent));
          await d.click({ x: r.x, y: r.y });
          expect(d.theme.themeName()).toBe("olive-garden");
          expect(d.onSelect).not.toHaveBeenCalled();
        }
        await d.key("ARROW_DOWN");
        expect(d.theme.themeName()).toBe(derivedTheme.id);
        expect(d.marker("Custom Nord", "█", true)?.fg).toEqual(rgba(derivedTheme.theme.accent));
        expect(d.marker(themes["olive-garden"].name, "✓", true)).toBeDefined();
        expect(d.onSelect).not.toHaveBeenCalled();
        await d.key("ARROW_UP");
        expect(d.theme.themeName()).toBe("olive-garden");
        await d.key("j");
        expect(d.theme.themeName()).toBe(derivedTheme.id);
        await d.key("k");
        expect(d.theme.themeName()).toBe("olive-garden");
        await d.key("ARROW_DOWN");
        if (close === "escape") {
          d.mockInput.pressEnter();
          await d.flush();
        } else {
          const r = d.rowStarts("Custom Nord");
          await d.click({ x: r.x, y: r.y });
        }
        expect(d.open()).toBe(true);
        expect(d.onSelect).toHaveBeenCalledTimes(1);
        expect(d.onSelect).toHaveBeenCalledWith(derivedTheme.id);
        expect(d.marker("Custom Nord", "✓", true)?.bg).toEqual(rgba(derivedTheme.theme.accent));
        expect(d.marker("Custom Nord", "✓", true)?.fg).toEqual(rgba(derivedTheme.theme.background));
        expect(d.marker("Custom Nord", "█", true)).toBeUndefined();
        await d.key("ARROW_DOWN");
        expect(d.theme.themeName()).toBe(standaloneTheme.id);
        expect(d.marker("Standalone", "█", true)?.fg).toEqual(rgba(standaloneTheme.theme.accent));
        await d.key("ARROW_DOWN");
        expect(d.theme.themeName()).toBe(standaloneTheme.id);
        if (close === "escape") {
          d.mockInput.pressEscape();
          await waitFor(() => !d.open());
          await d.flush();
        } else {
          await d.click("esc close");
        }
        expect(d.open()).toBe(false);
        expect(d.theme.themeName()).toBe(derivedTheme.id);
        expect(d.onSelect).toHaveBeenCalledTimes(1);
      },
    );
  },
);

test("selected custom details show metadata, mark only colors that differ from the base, and use effective swatches", async () => {
  await withSetup(
    await mountTheme({ initial: derivedTheme.id, custom: [derivedTheme, standaloneTheme], accentOverride: "#abcdef" }),
    async d => {
      expect(d.theme.themeName()).toBe(derivedTheme.id);
      expect(d.marker("Custom Nord", "✓", true)?.bg).toEqual(rgba(derivedTheme.theme.accent));
      await d.key("d");
      expect(d.marker("Custom Nord", "✓", true)?.bg).toEqual(rgba(derivedTheme.theme.accent));
      const metadata = () => {
        const heading = d.rowStarts("Custom Nord");
        const valueEnd = heading.text.indexOf("✓") - 1;
        expect(d.rowStarts("id").y).toBe(heading.y + 1);
        expect(d.rowStarts("id").text.trim()).toMatch(/^id\s+custom-nord$/);
        expect(d.rowStarts("base").y).toBe(heading.y + 2);
        expect(d.rowStarts("base").text.trim()).toMatch(/^base\s+Nord \(nord\)$/);
        for (const [label, value] of [
          ["id", derivedTheme.id],
          ["base", `${themes.nord.name} (${derivedTheme.base})`],
        ]) {
          expect(d.rowStarts(label).text.indexOf(value) + value.length).toBe(valueEnd);
          expect(d.rowStarts(label).spans.find(sp => sp.text.includes(value))?.fg).toEqual(
            rgba(d.theme.theme().foregroundMuted),
          );
        }
      };
      metadata();
      expect(d.rowStarts("background").y).toBe(d.rowStarts("Custom Nord").y + 4);
      expect(d.rows()[d.rowStarts("base").y + 1].trim()).toBe("");
      expect(d.rowStarts("Custom Nord").text).not.toContain("*");
      const fgOf = (label: string, text: string) => d.rowStarts(label).spans.find(sp => sp.text.includes(text))?.fg;
      const foreground = rgba(d.theme.theme().foreground);
      const muted = rgba(d.theme.theme().foregroundMuted);
      expect(d.rowStarts("accent").text).toMatch(new RegExp(`accent\\s+${themes.nord.accent} → #123456 █`));
      expect(d.marker("accent", "█", true)?.fg).toEqual(rgba("#123456"));
      expect(fgOf("accent", "accent")).toEqual(foreground);
      expect(fgOf("accent", "#123456")).toEqual(foreground);
      expect(fgOf("accent", themes.nord.accent)).toEqual(muted);
      expect(d.rowStarts("warning").text).toMatch(new RegExp(`warning\\s+${themes.nord.warning} █`));
      expect(d.rowStarts("warning").text).not.toContain("→");
      expect(fgOf("warning", "warning")).toEqual(muted);
      expect(d.rowStarts("background").text).toMatch(new RegExp(`background\\s+${themes.nord.background} █`));
      expect(fgOf("background", "background")).toEqual(muted);
      expect(d.rowStarts("background").text).not.toContain("→");
      expect(d.marker("background", "█", true)?.fg).toEqual(rgba(themes.nord.background));
      const captures = [d.captureSpans()];
      let seen = d.frame();
      for (let page = 0; page < 4; page++) {
        await d.key("\u001b[6~");
        captures.push(d.captureSpans());
        seen += `\n${d.frame()}`;
        metadata();
      }
      expect(seen).not.toContain("*");
      expect(seen).not.toContain("—");
      derivedTheme.theme.graphColors.forEach((hex, index) => {
        const label = `graph colour ${index + 1}`;
        const baseHex = themes.nord.graphColors[index];
        const value = baseHex !== undefined && baseHex !== hex ? `${baseHex} → ${hex}` : hex;
        expect(seen).toMatch(new RegExp(`graph colour ${index + 1}\\s+${value} █`));
        const graphRow = captures.flatMap(c => c.lines).find(l => l.spans.some(sp => sp.text.trim() === label));
        expect(graphRow?.spans.find(sp => sp.text.trim() === label)?.fg).toEqual(baseHex !== hex ? foreground : muted);
        expect(graphRow?.spans.find(sp => sp.text.includes("█"))?.fg).toEqual(rgba(hex));
      });
      await d.keys("d", "ARROW_DOWN");
      expect(d.theme.themeName()).toBe(standaloneTheme.id);
      await d.key("d");
      expect(d.rowStarts("Standalone").text).not.toContain("*");
      expect(d.rowStarts("id").text.trim()).toMatch(/^id\s+custom-standalone$/);
      expect(d.rowStarts("base").text.trim()).toMatch(/^base\s+none \(standalone\)$/);
      expect(d.rowStarts("id").y).toBe(d.rowStarts("Standalone").y + 1);
      expect(d.rowStarts("base").y).toBe(d.rowStarts("Standalone").y + 2);
      expect(d.rowStarts("background").y).toBe(d.rowStarts("Standalone").y + 4);
      expect(d.rows()[d.rowStarts("base").y + 1].trim()).toBe("");
      const standaloneValueEnd = d.rowStarts("Standalone").text.indexOf("█") - 1;
      for (const [label, value] of [
        ["id", standaloneTheme.id],
        ["base", "none (standalone)"],
      ]) {
        expect(d.rowStarts(label).text.indexOf(value) + value.length).toBe(standaloneValueEnd);
      }
      expect(d.frame()).not.toContain("*");
      expect(d.frame()).not.toContain("→");
      expect(d.rowStarts("accent").text).toMatch(new RegExp(`accent\\s+${themes["catppuccin-mocha"].accent} █`, "i"));
    },
  );
});

test("long custom names preserve markers and long IDs wrap within details metadata", async () => {
  const custom = {
    ...derivedTheme,
    id: `long-${"x".repeat(59)}`,
    theme: { ...derivedTheme.theme, name: "x".repeat(64) },
  };
  await withSetup(await mountTheme({ initial: custom.id, custom: [custom], width: 90, height: 30 }), async d => {
    const appliedRow = () => d.line("✓");
    expect(appliedRow()).not.toContain("*");
    expect(appliedRow()).not.toContain(custom.theme.name);
    await d.key("d");
    expect(appliedRow()).not.toContain("*");
    expect(appliedRow()).not.toContain(custom.theme.name);
    const idY = d.rowStarts("id ").y;
    const baseY = d.rowStarts("base ").y;
    expect(baseY).toBeGreaterThan(idY + 1);
    const idRows = d.rows().slice(idY, baseY);
    expect(idRows.map(line => line.trim().replace(/^id\s+/, "")).join("")).toBe(custom.id);
    const valueEnd = appliedRow().indexOf("✓") - 1;
    for (const line of idRows) expect(line.trimEnd().length).toBeLessThanOrEqual(valueEnd);
  });
});

test("theme footer select hover is text-only and only left-click saves without closing", async () => {
  await withSetup(await mountTheme({ mouse: true }), async d => {
    const originalTheme = d.theme.themeName();
    expect(d.frame()).toContain("Predefined");
    expect(d.frame()).not.toContain("Custom");
    expect(d.marker(themes[originalTheme].name, "✓")?.bg).toEqual(rgba(themes[originalTheme].accent));
    expect(d.marker(themes[originalTheme].name, "✓")?.fg).toEqual(rgba(themes[originalTheme].background));
    await d.move("Nord");
    expect(d.theme.themeName()).toBe(originalTheme);
    await d.keys("ARROW_DOWN", "ARROW_DOWN", "ARROW_DOWN");
    expect(d.theme.themeName()).toBe("nord");
    expect(d.onClose).not.toHaveBeenCalled();
    expect(d.onSelect).not.toHaveBeenCalled();
    expect(d.marker(themes[originalTheme].name, "✓")?.bg).toEqual(rgba(themes[originalTheme].accent));
    expect(d.marker("Nord", "█")?.fg).toEqual(rgba(themes.nord.accent));
    expect(d.marker("Nord", "✓")).toBeUndefined();
    await d.key("d");
    expect(d.marker("Nord", "█")?.fg).toEqual(rgba(themes.nord.accent));
    const p = d.point("enter select");
    const selectSpan = () => d.captureSpans().lines[p.y]?.spans.find(s => s.text.includes("select"));
    const before = selectSpan();
    expect(before?.fg).toEqual(rgba(d.theme.theme().foregroundMuted));
    await d.move(p);
    await eventually(async () => {
      await d.flush();
      expect(selectSpan()?.fg).toEqual(rgba(d.theme.theme().foreground));
    });
    expect(selectSpan()?.bg).toEqual(before?.bg);
    expect(d.onClose).not.toHaveBeenCalled();
    expect(d.theme.themeName()).toBe("nord");
    await d.click(p, MouseButtons.RIGHT);
    expect(d.onClose).not.toHaveBeenCalled();
    expect(d.open()).toBe(true);
    expect(d.theme.themeName()).toBe("nord");
    expect(d.onSelect).not.toHaveBeenCalled();
    await d.click(p);
    expect(d.onClose).not.toHaveBeenCalled();
    expect(d.onSelect).toHaveBeenCalledTimes(1);
    expect(d.onSelect).toHaveBeenCalledWith("nord");
    expect(d.open()).toBe(true);
    expect(d.frame()).toContain("Colour theme");
    expect(d.theme.themeName()).toBe("nord");
    expect(d.marker("Nord", "✓")?.bg).toEqual(rgba(themes.nord.accent));
    expect(d.marker("Nord", "✓")?.fg).toEqual(rgba(themes.nord.background));
    expect(d.marker("Nord", "█")).toBeUndefined();
    await d.key("d");
    expect(d.marker("Nord", "✓")?.bg).toEqual(rgba(themes.nord.accent));
    expect(d.marker(themes[originalTheme].name, "✓")).toBeUndefined();
    expect(d.captureSpans().lines[d.point(themes[originalTheme].name).y].spans.map(s => s.bg)).not.toContainEqual(
      rgba(themes[originalTheme].accent),
    );
    await d.key("ARROW_DOWN");
    expect(d.theme.themeName()).not.toBe("nord");
    expect(d.marker("Nord", "✓")?.bg).toEqual(rgba(themes.nord.accent));
    expect(d.marker(d.theme.theme().name, "█")?.fg).toEqual(rgba(themes[d.theme.themeName()].accent));
    d.mockInput.pressEnter();
    await d.flush();
    const appliedTheme = d.theme.themeName();
    expect(d.marker(d.theme.theme().name, "✓")?.bg).toEqual(rgba(themes[appliedTheme].accent));
    expect(d.marker("Nord", "✓")).toBeUndefined();
    expect(d.onSelect).toHaveBeenCalledTimes(2);
    await d.key("ARROW_DOWN");
    d.mockInput.pressEscape();
    await waitFor(() => !d.open());
    await d.flush();
    expect(d.onClose).toHaveBeenCalledTimes(1);
    expect(d.open()).toBe(false);
    expect(d.theme.themeName()).toBe(appliedTheme);
    expect(d.onSelect).toHaveBeenCalledTimes(2);
  });
});

test("a drag over a theme's row picks nothing; a click still does", async () => {
  await withSetup(await mountTheme({ mouse: true }), async d => {
    const at = d.point("Nord", 0);
    await d.mockMouse.drag(at.x, at.y, at.x + "Nord".length - 1, at.y);
    await d.flush();
    expect(d.theme.themeName()).toBe("catppuccin-mocha");
    expect(d.onSelect).not.toHaveBeenCalled();
    await d.click("Nord");
    expect(d.onSelect).toHaveBeenLastCalledWith("nord");
  });
});

test("hover only highlights, click and Enter save without closing, close discards preview, wheel only scrolls", async () => {
  await withSetup(await mountTheme({ custom: [derivedTheme], mouse: true }), async d => {
    const originalTheme = d.theme.themeName();
    const originalBackground = d.span("Nord")?.bg;
    expect(d.marker("Nord", "█")).toBeUndefined();
    await d.move("Nord");
    expect(d.theme.themeName()).toBe(originalTheme);
    // The hover shows, and clears once the mouse is gone: on a slow runner a frame later.
    await eventually(async () => {
      await d.flush();
      expect(d.span("Nord")?.bg).toEqual(rgba(d.theme.theme().backgroundElement));
    });
    expect(d.span("Nord")?.fg).toEqual(rgba(d.theme.theme().accent));
    expect(d.marker("Nord", "█")?.fg).toEqual(rgba(themes.nord.accent));
    expect(d.marker(themes[originalTheme].name, "✓")).toBeDefined();
    expect(d.span(themes[originalTheme].name)?.bg).toEqual(rgba(d.theme.theme().backgroundElement));
    expect(d.onSelect).not.toHaveBeenCalled();
    await d.move();
    await eventually(async () => {
      await d.flush();
      expect(d.span("Nord")?.bg).toEqual(originalBackground);
    });
    expect(d.span("Nord")?.fg).toEqual(rgba(d.theme.theme().foreground));
    expect(d.marker("Nord", "█")).toBeUndefined();
    await d.move("Custom Nord");
    await eventually(async () => {
      await d.flush();
      expect(d.span("Custom Nord")?.fg).toEqual(rgba(d.theme.theme().accent));
    });
    expect(d.marker("Custom Nord", "█")?.fg).toEqual(rgba(derivedTheme.theme.accent));
    expect(d.theme.themeName()).toBe(originalTheme);
    expect(d.onSelect).not.toHaveBeenCalled();
    await d.move();
    await d.key("ARROW_DOWN");
    expect(d.theme.themeName()).toBe("tokyo-night");
    expect(d.onSelect).not.toHaveBeenCalled();
    await d.click("Nord", MouseButtons.RIGHT);
    expect(d.theme.themeName()).toBe("tokyo-night");
    expect(d.onSelect).not.toHaveBeenCalled();
    await d.click("Nord");
    expect(d.span("Nord")?.bg).toEqual(rgba(d.theme.theme().backgroundElement));
    expect(d.marker("Nord", "✓")?.bg).toEqual(rgba(themes.nord.accent));
    expect(d.marker("Nord", "█")).toBeUndefined();
    expect(d.theme.themeName()).toBe("nord");
    expect(d.open()).toBe(true);
    expect(d.onSelect).toHaveBeenCalledTimes(1);
    expect(d.onSelect).toHaveBeenLastCalledWith("nord");
    await d.move();
    expect(d.span("Nord")?.bg).toEqual(rgba(d.theme.theme().backgroundElement));
    await d.click("Nord", MouseButtons.RIGHT);
    expect(d.open()).toBe(true);
    expect(d.theme.themeName()).toBe("nord");
    expect(d.onSelect).toHaveBeenCalledTimes(1);
    await d.click("Nord");
    expect(d.open()).toBe(true);
    expect(d.onSelect).toHaveBeenCalledTimes(2);
    d.mockInput.pressEnter();
    await d.flush();
    expect(d.open()).toBe(true);
    expect(d.theme.themeName()).toBe("nord");
    expect(d.onSelect).toHaveBeenCalledTimes(3);
    expect(d.onSelect).toHaveBeenLastCalledWith("nord");
    await d.key("ARROW_DOWN");
    const savedTheme = d.theme.themeName();
    expect(savedTheme).not.toBe("nord");
    d.mockInput.pressEnter();
    await d.flush();
    expect(d.open()).toBe(true);
    expect(d.onSelect).toHaveBeenCalledTimes(4);
    expect(d.onSelect).toHaveBeenLastCalledWith(savedTheme);
    await d.key("ARROW_DOWN");
    expect(d.theme.themeName()).not.toBe(savedTheme);
    await d.move("esc close");
    await eventually(async () => {
      await d.flush();
      expect(d.span("close")?.fg).toEqual(rgba(d.theme.theme().foreground));
    });
    expect(d.span("close")?.bg).not.toEqual(rgba(d.theme.theme().backgroundElementActive));
    await d.click("esc close", MouseButtons.RIGHT);
    expect(d.open()).toBe(true);
    await d.click("esc close");
    expect(d.open()).toBe(false);
    expect(d.theme.themeName()).toBe(savedTheme);
    expect(d.onSelect).toHaveBeenCalledTimes(4);

    d.setOpen(true);
    d.resize(100, 22);
    await d.flush();
    const scrollbox = d.findNode(ScrollBoxRenderable);
    scrollbox.scrollTo(0);
    await d.flush();
    await d.move({ x: scrollbox.x + 6, y: scrollbox.y + 1 });
    const top = scrollbox.scrollTop;
    await d.mockMouse.scroll(scrollbox.x + 6, scrollbox.y + 1, "down");
    await d.flush();
    expect(scrollbox.scrollTop).toBeGreaterThan(top);
    expect(d.open()).toBe(true);
    expect(d.theme.themeName()).toBe(savedTheme);
    expect(d.onSelect).toHaveBeenCalledTimes(4);
    d.mockInput.pressEscape();
    await waitFor(() => !d.open());
    await d.flush();
    expect(d.open()).toBe(false);
    expect(d.theme.themeName()).toBe(savedTheme);
  });
});

test.each(["escape", "click"])("%s close restores the original theme when no preview was saved", async close => {
  await withSetup(await mountTheme({ mouse: true }), async d => {
    const originalTheme = d.theme.themeName();
    await d.key("ARROW_DOWN");
    expect(d.theme.themeName()).not.toBe(originalTheme);
    if (close === "escape") {
      d.mockInput.pressEscape();
      await waitFor(() => !d.open());
      await d.flush();
    } else {
      await d.click("esc close");
    }
    expect(d.open()).toBe(false);
    expect(d.theme.themeName()).toBe(originalTheme);
    expect(d.onSelect).not.toHaveBeenCalled();
  });
});

test("picker and details share capped terminal-clamped dimensions and preserve preview on d toggle", async () => {
  await withSetup(await mountTheme(), async d => {
    await d.key("ARROW_DOWN");
    const preview = d.theme.themeName();
    expect(preview).toBe("tokyo-night");
    for (const [width, height, dialogWidth, dialogHeight] of [
      [100, 40, 72, 32],
      [90, 30, 72, 25],
      [60, 22, 56, 18],
      [60, 14, 56, 10],
      [60, 12, 56, 8],
    ]) {
      d.resize(width, height);
      await d.flush();
      const dialog = d.renderer.root.getChildren()[0].getChildren()[0];
      const bounds = () => ({ x: dialog.x, y: dialog.y, width: dialog.width, height: dialog.height });
      const pickerBounds = bounds();
      expect(dialog.width).toBe(dialogWidth);
      expect(dialog.height).toBe(dialogHeight);
      expect(dialog.y).toBeGreaterThanOrEqual(2);
      expect(dialog.y + dialog.height).toBeLessThanOrEqual(height - 2);
      await d.key("d");
      expect(bounds()).toEqual(pickerBounds);
      expect(d.frame()).toContain("d themes");
      const hintsY = d.lineIndex("d themes");
      expect(d.rows()[hintsY].trim()).toMatch(/^(↓ {2}more\s+)?enter select · ↑\/↓ scroll · d themes$/);
      expect(d.rows()[hintsY - 1].trim()).toBe("");
      if (height >= 22) expect(d.frame()).toContain(themes[preview].name);
      expect(d.theme.themeName()).toBe(preview);
      await d.key("d");
      expect(bounds()).toEqual(pickerBounds);
      expect(d.frame()).toContain("d details");
      expect(d.theme.themeName()).toBe(preview);
      if (height >= 22) expect(d.span(themes[preview].name)?.bg).toEqual(rgba(d.theme.theme().backgroundElement));
      expect(d.onSelect).not.toHaveBeenCalled();
    }
  });
});

test("details replace theme list without resizing, pin predefined metadata, and restore selection on toggle", async () => {
  await withSetup(await mountTheme({ accentOverride: "#abcdef", width: 120, mouse: true }), async d => {
    const bounds = () => ({ title: d.point("Colour theme"), footerY: d.point("enter select").y });
    await d.click("Nord");
    const originalBounds = bounds();
    const badgeX = d.rows()[d.point("Nord").y].indexOf("✓");
    const pickerSignature = d.marker("Nord", "✓");
    expect(pickerSignature?.bg).toEqual(rgba(themes.nord.accent));
    expect(pickerSignature?.fg).toEqual(rgba(themes.nord.background));
    expect(pickerSignature?.text).toBe("✓");
    expect(d.theme.themeName()).toBe("nord");
    expect(d.frame()).not.toContain("active element");
    expect(d.frame()).toContain("d details");
    await d.key("p");
    expect(d.frame()).toContain("d details");
    expect(d.frame()).not.toContain("active element");
    await d.click("d details", MouseButtons.RIGHT);
    expect(d.frame()).not.toContain("active element");
    await d.click("d details");
    expect(bounds()).toEqual(originalBounds);
    for (const s of [
      "HEX",
      "Preview",
      "page up/page down",
      "Active element",
      "backgroundElementActive",
      "Catppuccin Mocha",
    ])
      expect(d.frame()).not.toContain(s);
    for (const s of ["active element", "muted text"]) expect(d.frame()).toContain(s);
    const selected = d.point("Nord");
    expect(d.rows()[selected.y].indexOf("✓")).toBe(badgeX);
    const detailsSignature = d.marker("Nord", "✓");
    expect(detailsSignature?.text).toBe(pickerSignature?.text);
    expect(detailsSignature?.fg).toEqual(pickerSignature?.fg);
    expect(detailsSignature?.bg).toEqual(pickerSignature?.bg);
    expect(detailsSignature?.bg).not.toEqual(rgba("#abcdef"));
    const id = d.point("id");
    const idRow = d.rows()[id.y];
    expect(id.y).toBe(selected.y + 1);
    expect(idRow.trim()).toMatch(/^id\s+nord$/);
    expect(idRow.indexOf("nord") + "nord".length).toBe(badgeX - 1);
    expect(d.captureSpans().lines[id.y].spans.find(s => s.text.includes("nord"))?.fg).toEqual(
      rgba(d.theme.theme().foregroundMuted),
    );
    expect(d.frame()).not.toMatch(/^\s*base\s/m);
    const background = d.point("background");
    expect(background.y).toBe(selected.y + 3);
    expect(d.rows()[selected.y + 2].trim()).toBe("");
    const backgroundRow = d.rows()[background.y];
    expect(backgroundRow.indexOf("█")).toBe(badgeX);
    expect(backgroundRow.slice(badgeX - d.theme.theme().background.length - 1, badgeX + 1)).toBe(
      `${d.theme.theme().background} █`,
    );
    const bgSpans = d.captureSpans().lines[background.y].spans;
    expect(bgSpans.find(s => s.text.includes("background"))?.fg).toEqual(rgba(d.theme.theme().foregroundMuted));
    expect(bgSpans.find(s => s.text.includes(d.theme.theme().background))?.fg).toEqual(
      rgba(d.theme.theme().foregroundMuted),
    );
    expect(d.span("Nord")?.fg).toEqual(rgba("#abcdef"));
    expect(d.frame()).toContain(d.theme.theme().background);
    expect(d.onSelect).toHaveBeenCalledTimes(1);
    expect(d.onSelect).toHaveBeenCalledWith("nord");
    await d.key("ARROW_DOWN");
    const accentLine = d.rows().findIndex(l => l.includes("accent") && l.includes(`${d.theme.theme().accent} █`));
    expect(accentLine).toBeGreaterThanOrEqual(0);
    expect(d.captureSpans().lines[accentLine].spans.find(s => s.text.includes("█"))?.fg).toEqual(
      rgba(d.theme.theme().accent),
    );
    expect(d.open()).toBe(true);
    expect(d.theme.themeName()).toBe("nord");
    d.resize(90, 30);
    await d.flush();
    const narrowBounds = bounds();
    expect(d.frame()).toContain("active element");
    expect(d.frame()).toContain("█");
    expect(d.frame()).not.toContain("██");
    expect(d.frame()).toContain("d themes");
    const scrollboxes = descendants(d.renderer.root).filter(
      (n): n is ScrollBoxRenderable => n instanceof ScrollBoxRenderable,
    );
    expect(scrollboxes).toHaveLength(1);
    const palette = scrollboxes[0];
    palette.scrollTo(0);
    await d.flush();
    const pinnedHeadingY = d.point("Nord").y;
    const pinnedIdY = d.point("id").y;
    let seen = d.frame();
    for (let page = 0; page < 8; page++) {
      await d.key("\u001b[6~");
      seen += `\n${d.frame()}`;
      expect(d.point("Nord").y).toBe(pinnedHeadingY);
      expect(d.point("id").y).toBe(pinnedIdY);
      expect(d.frame()).toMatch(/^\s*id\s+nord\s*$/m);
      expect(d.frame()).not.toMatch(/^\s*base\s/m);
    }
    expect(palette.scrollTop).toBeGreaterThan(0);
    for (const [field, value] of Object.entries(d.theme.theme())) {
      if (field === "name") continue;
      if (Array.isArray(value))
        for (const [index, hex] of value.entries())
          expect(seen).toMatch(new RegExp(`graph colour ${index + 1}\\s+${hex} █`));
      else expect(seen).toContain(value);
    }
    const bottom = palette.scrollTop;
    await d.key("ARROW_UP");
    expect(palette.scrollTop).toBeLessThan(bottom);
    await d.key("\u001b[5~");
    expect(palette.scrollTop).toBeLessThan(bottom);
    expect(d.theme.themeName()).toBe("nord");
    await d.mockMouse.scroll(palette.x + 3, palette.y + 1, "up");
    await d.flush();
    expect(d.open()).toBe(true);
    await d.key("p");
    expect(d.frame()).toContain("d themes");
    await d.key("d");
    expect(bounds()).toEqual(narrowBounds);
    expect(d.frame()).not.toContain("active element");
    expect(d.frame()).toContain("d details");
    for (const value of Object.values(themes)) expect(d.frame()).toContain(value.name);
    expect(d.span("Nord")?.bg).toEqual(rgba(d.theme.theme().backgroundElement));
    await d.click("d details");
    expect(bounds()).toEqual(narrowBounds);
    expect(d.frame()).toContain("active element");
    expect(d.theme.themeName()).toBe("nord");
    d.mockInput.pressEscape();
    await waitFor(() => !d.open());
    await d.flush();
    expect(d.open()).toBe(false);
    expect(d.theme.themeName()).toBe("nord");
    expect(d.onSelect).toHaveBeenCalledTimes(1);
  });
});

test("one empty row separates the last color from the footer, and the footer sits one row above the bottom edge like the title below the top", async () => {
  await withSetup(await mountTheme({ initial: derivedTheme.id, custom: [derivedTheme] }), async d => {
    await d.key("d");
    const footer = d.lineIndex("enter select");
    const title = d.lineIndex("Colour theme");
    expect(footer).toBeGreaterThan(0);
    expect(d.rows()[title + 1].trim()).toBe("");
    expect(d.rows()[title + 2].trim()).not.toBe("");
    expect(d.rows()[footer - 1].trim()).toBe("");
    expect(d.rows()[footer - 2].trim()).not.toBe("");
    expect(footer - title).toBe(Math.min(32, getStandardDialogFrame({ width: 100, height: 40 }).height) - 3);
  });
});

test("the footer says at its left which way the list, then the details, has more", async () => {
  await withSetup(await mountTheme({ initial: "codepulse-original", height: 22 }), async d => {
    const left = () => d.rows()[d.lineIndex("enter select")]?.trim() ?? "";
    await eventually(() => expect(left().startsWith("↓  more")).toBe(true));
    for (let i = 0; i < 30; i++) await d.key("ARROW_DOWN");
    await eventually(() => expect(left().startsWith("↑  more")).toBe(true));
    await d.key("d");
    await eventually(() => expect(left().startsWith("↓  more")).toBe(true));
  });
});

test("the footer's left stays empty when the list all shows", async () => {
  await withSetup(await mountTheme({ height: 40 }), async d => {
    expect(d.rows()[d.lineIndex("enter select")]?.trim().startsWith("enter select")).toBe(true);
  });
});

test("a theme the settings file couldn't take holds for the session, and the footer says it isn't saved", async () => {
  await withSetup(await mountTheme({ saves: false }), async d => {
    expect(d.frame()).not.toContain(NOT_SAVED);
    await d.key("j");
    await d.key("RETURN");
    expect(d.onSelect).toHaveBeenCalledTimes(1);
    expect(d.frame()).toContain(NOT_SAVED);
  });
});

test("the selected theme stays in view after the details and back, and after the dialog shrinks", async () => {
  const last = themes[themeNames[themeNames.length - 1]].name;
  await withSetup(await mountTheme({ initial: "codepulse-original", height: 22 }), async d => {
    for (let i = 0; i < themeNames.length; i++) await d.key("ARROW_DOWN");
    await waitForFrame(d, last);
    await d.key("d");
    await d.key("d");
    await waitForFrame(d, frame => frame.includes("d details") && frame.includes(last));
  });
  await withSetup(await mountTheme({ initial: "codepulse-original", height: 45 }), async d => {
    for (let i = 0; i < themeNames.length; i++) await d.key("ARROW_DOWN");
    await waitForFrame(d, last);
    d.resize(80, 20);
    await waitForFrame(d, last);
  });
});
