import { expect, mock, spyOn, test } from "bun:test";
import { ScrollBoxRenderable } from "@opentui/core";
import { MouseButtons } from "@opentui/core/testing";
import { createSignal, Show } from "solid-js";
import * as browser from "../../../adapters/system/open-url";
import { testRender } from "../../../testing/render";
import { MOUSE_RENDER_OPTS, rgba, screenHelpers, withSetup } from "../../../testing/ui-harness";
import { eventually } from "../../../testing/wait";
import { createThemeState, ThemeContext } from "../../context/theme";
import JobLogDialog, { type JobLogContent } from "./job-log-dialog";

type JobLogDialogProps = Parameters<typeof JobLogDialog>[0];

async function mountJobLog(props: Partial<JobLogDialogProps>, width = 80, height = 30) {
  const theme = createThemeState();
  const [open, setOpen] = createSignal(true);
  const close = mock(() => setOpen(false));
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <Show when={open()}>
          <JobLogDialog
            provider="github-actions"
            job={{ id: 1, name: "job" }}
            jobs={[{ id: 1, name: "job" }]}
            run={{ name: "Build", runNumber: 1 }}
            fetchLog={async () => "ok"}
            onClose={close}
            {...props}
          />
        </Show>
      </ThemeContext.Provider>
    ),
    { ...MOUSE_RENDER_OPTS, width, height },
  );
  const screen = screenHelpers(setup);
  await screen.flush();
  return { ...setup, ...screen, theme: theme.theme(), open, setOpen, close };
}

async function renderLog(
  provider: "github-actions" | "jenkins",
  long: boolean | "wrapped" | "huge" = false,
  initialSearch?: string,
) {
  const jobs = [
    { id: 1, name: "first-job" },
    { id: 2, name: "empty-job" },
    { id: 3, name: "failed-job" },
  ];
  let resolveLog!: (text: string) => void;
  const pending = new Promise<string>(resolve => (resolveLog = resolve));
  const raw =
    long === "huge"
      ? Array.from({ length: 5_000 }, (_, i) => `row-${i + 1}`).join("\n")
      : long === "wrapped"
        ? Array.from({ length: 40 }, (_, i) => `line-${i + 1} ${"word ".repeat(40)}END-${i + 1}`).join("\n")
        : long
          ? Array.from({ length: 200 }, (_, i) => `row-${String(i + 1).padStart(3, "0")}`).join("\n")
          : [
              `normal ${"x".repeat(100)} WRAP-END`,
              "##[warning]warning-line",
              "##[error]error-line",
              "##[endgroup]",
            ].join("\n");
  const fetchLog = mock(async (job: { id: string | number; name: string }) => {
    if (job.id === 1) return long ? raw : pending;
    if (job.id === 2) return "";
    throw new Error("fake failure");
  });
  const openUrl = spyOn(browser, "openUrl").mockImplementation(async () => true);
  const [url, setUrl] = createSignal<string | undefined>("https://example.com/run/42");
  let d: Awaited<ReturnType<typeof mountJobLog>>;
  try {
    d = await mountJobLog({
      provider,
      job: jobs[0],
      jobs,
      run: {
        name: "Build",
        runNumber: 42,
        get url() {
          return url();
        },
      },
      fetchLog,
      initialSearch,
    });
  } catch (error) {
    openUrl.mockRestore();
    throw error;
  }
  return {
    ...d,
    scrollbox: () => d.findNode(ScrollBoxRenderable),
    fetchLog,
    openUrl,
    setUrl,
    resolve: () => resolveLog(raw),
    dispose: async () => {
      try {
        await d.dispose();
      } finally {
        openUrl.mockRestore();
      }
    },
  };
}

for (const provider of ["github-actions", "jenkins"] as const) {
  test(`${provider}: mouse/keyboard actions, hover, guarded navigation and terminal log cache`, async () => {
    await withSetup(await renderLog(provider), async d => {
      expect(d.frame()).toContain(provider === "jenkins" ? "Jenkins" : "GitHub");
      expect(d.frame()).toContain("fetching log…");
      expect(d.fetchLog.mock.calls.map(([job]) => job.id)).toEqual([1]);
      const footer = d.textNodes().filter(n => ["c view", "w wrap", "o open", " · ", "↑/↓"].includes(n.plainText));
      expect(footer.length).toBeGreaterThan(0);
      expect(footer.every(n => !n.selectable)).toBe(true);
      for (const label of ["next", "open", "view", "wrap", "close"]) {
        await d.move();
        const bg = d.cellOf(label)?.bg;
        await d.move(label);
        // The hover shows, and clears once the mouse is gone: on a slow runner a frame later.
        await eventually(async () => {
          await d.flush();
          expect(d.cellOf(label)?.fg).toEqual(rgba(d.theme.foreground));
        });
        expect(d.cellOf(label)?.bg).toEqual(bg);
        await d.move();
        await eventually(async () => {
          await d.flush();
          expect(d.cellOf(label)?.fg).toEqual(rgba(d.theme.foregroundMuted));
        });
        const before = d.frame();
        await d.click(label, MouseButtons.RIGHT);
        expect(d.frame()).toBe(before);
      }
      expect(d.openUrl).not.toHaveBeenCalled();
      expect(d.close).not.toHaveBeenCalled();
      const boundary = async (arrow: "←" | "→", key: "ARROW_LEFT" | "ARROW_RIGHT", alias: "h" | "l") => {
        await d.move();
        expect(d.frame()).not.toContain(arrow);
        const before = d.frame();
        await d.keys(key, alias);
        expect(d.frame()).toBe(before);
      };
      expect(d.frame()).toContain("→ next job");
      await boundary("←", "ARROW_LEFT", "h");
      await d.click("→ next");
      expect(d.frame()).toContain("← previous job · → next job");
      expect(d.frame()).toContain("No log output.");
      await d.key("h");
      expect(d.frame()).toContain("fetching log…");
      expect(d.fetchLog.mock.calls.map(([job]) => job.id)).toEqual([1, 2]);
      d.resolve();
      await d.flush();
      for (const s of ["normal", "warning-line", "error-line"]) expect(d.frame()).toContain(s);
      expect(d.frame()).not.toContain("WRAP-END");
      await d.click("c view");
      expect(d.frame()).toContain("issues only");
      expect(d.frame()).not.toContain("normal");
      expect(d.frame()).toContain("warning-line");
      await d.key("c");
      expect(d.frame()).toContain("errors only");
      expect(d.frame()).not.toContain("warning-line");
      expect(d.frame()).toContain("error-line");
      await d.click("c view");
      expect(d.frame()).toContain("raw");
      expect(d.frame()).toContain("##[endgroup]");
      await d.key("c");
      expect(d.frame()).toContain("normal");
      expect(d.frame()).not.toContain("##[endgroup]");
      await d.click("w wrap");
      expect(d.frame()).toContain("WRAP-END");
      expect(d.frame()).toContain("w nowrap");
      await d.key("w");
      expect(d.frame()).not.toContain("WRAP-END");
      expect(d.frame()).toContain("w wrap");
      await d.click("o open");
      await d.key("o");
      expect(d.openUrl.mock.calls).toEqual([["https://example.com/run/42"], ["https://example.com/run/42"]]);
      d.setUrl(undefined);
      await d.flush();
      expect(d.frame()).not.toContain("o open");
      await d.key("o");
      expect(d.openUrl).toHaveBeenCalledTimes(2);
      await d.key("l");
      expect(d.frame()).toContain("No log output.");
      await d.key("ARROW_RIGHT");
      expect(d.frame()).toContain("Failed to load log");
      expect(d.frame()).toContain("fake failure");
      await boundary("→", "ARROW_RIGHT", "l");
      expect(d.frame()).toContain("← previous job");
      await d.click("← previous");
      await d.key("ARROW_LEFT");
      expect(d.frame()).toContain("normal");
      await d.click("→ next");
      await d.click("→ next");
      await d.keys("c", "w");
      expect(d.fetchLog.mock.calls.map(([job]) => job.id)).toEqual([1, 2, 3]);
      await d.click("esc close");
      expect(d.open()).toBe(false);
      expect(d.close).toHaveBeenCalledTimes(1);
      d.setOpen(true);
      await d.flush();
      await d.key("ESCAPE");
      expect(d.open()).toBe(false);
      expect(d.close).toHaveBeenCalledTimes(2);
    });
  });
}

test("native wheel and keyboard use the same scroll position, including jumps and job/view resets", async () => {
  await withSetup(await renderLog("github-actions", true), async d => {
    const sb = d.scrollbox();
    expect(d.frame()).toContain("row-001");
    for (let i = 0; i < 12; i++) await d.mockMouse.scroll(sb.x + 8, sb.y + 2, "down");
    await d.flush();
    expect(sb.scrollTop).toBeGreaterThan(10);
    expect(d.frame()).not.toContain("row-001");
    const wheelTop = sb.scrollTop;
    await d.mockMouse.scroll(sb.x + 8, sb.y + 2, "up");
    await d.flush();
    expect(sb.scrollTop).toBeLessThan(wheelTop);
    const top = sb.scrollTop;
    await d.key("j");
    expect(sb.scrollTop).toBe(top + 1);
    await d.key("k");
    expect(sb.scrollTop).toBe(top);
    await d.key("ARROW_DOWN", { shift: true });
    expect(sb.scrollTop).toBe(top + 10);
    await d.key("ARROW_UP", { shift: true });
    expect(sb.scrollTop).toBe(top);
    await d.key("g", { shift: true });
    expect(d.frame()).toContain("row-200");
    await d.key("g");
    expect(sb.scrollTop).toBe(0);
    await d.mockMouse.scroll(sb.x + 8, sb.y + 2, "down");
    await d.flush();
    expect(sb.scrollTop).toBeGreaterThan(0);
    await d.key("g");
    expect(sb.scrollTop).toBe(0);
    await d.key("j");
    await d.click("c view");
    expect(sb.scrollTop).toBe(0);
    await d.keys("c", "c", "c", "j");
    await d.click("→ next");
    expect(sb.scrollTop).toBe(0);
    await d.click("← previous");
    expect(sb.scrollTop).toBe(0);
    expect(d.frame()).toContain("row-001");
    expect(d.fetchLog.mock.calls.map(([job]) => job.id)).toEqual([1, 2]);
  });
});

test("the line number column fits the largest number on screen, so the widest one starts at the text inset", async () => {
  await withSetup(await renderLog("github-actions", true), async d => {
    await d.flush();
    const titleX = d.line("GitHub").indexOf("GitHub");
    const numberAt = (label: string) => d.line(label).slice(titleX, d.line(label).indexOf(label)).trimEnd();
    expect(numberAt("row-010")).toBe("10");
    expect(numberAt("row-001")).toBe(" 1");
    await d.key("g", { shift: true });
    await d.flush();
    expect(numberAt("row-200")).toBe("200");
    expect(numberAt("row-199")).toBe("199");
    await d.key("g");
    await d.flush();
    expect(numberAt("row-010")).toBe("10");
  });
});

test("the current hit's number is inverted across the whole column width", async () => {
  await withSetup(await renderLog("github-actions", true), async d => {
    await d.flush();
    await d.key("/");
    await d.type("row-005");
    const spans = d.captureSpans().lines[d.lineIndex("row-005")]?.spans ?? [];
    const number = spans.find(span => span.text.trim() === "5");
    expect(number?.text).toBe(" 5");
    expect(number?.bg).toEqual(rgba(d.theme.accent));
  });
});

test("with wrap on, the line number column is as wide as the last line's from the start, and settles", async () => {
  await withSetup(await renderLog("github-actions", "wrapped"), async d => {
    await d.key("w");
    await d.flush();
    const titleX = d.line("GitHub").indexOf("GitHub");
    const numberAt = (label: string) => d.line(label).slice(titleX, d.line(label).indexOf(label)).trimEnd();
    expect(numberAt("line-1 ")).toBe(" 1");
    await d.key("g", { shift: true });
    await d.flush();
    expect(numberAt("line-40 ")).toBe("40");
    const settled = d.frame();
    await d.flush();
    await d.flush();
    expect(d.frame()).toBe(settled);
  });
});

test("with wrap on, G and repeated down reach the last wrapped row", async () => {
  await withSetup(await renderLog("github-actions", "wrapped"), async d => {
    await d.key("w");
    await d.key("g", { shift: true });
    expect(d.frame()).toContain("END-40");
    await d.key("g");
    expect(d.frame()).not.toContain("END-40");
    for (let i = 0; i < 20; i++) await d.key("ARROW_DOWN", { shift: true });
    expect(d.frame()).toContain("END-40");
  });
});

test("r fetches the current log again, retrying a failure, and warnings use the warning colour", async () => {
  await withSetup(await renderLog("github-actions"), async d => {
    await d.keys("l", "l");
    expect(d.frame()).toContain("fake failure");
    const calls = d.fetchLog.mock.calls.length;
    await d.key("r");
    expect(d.fetchLog.mock.calls.length).toBe(calls + 1);
    expect(d.frame()).toContain("fake failure");
    await d.click("r refresh");
    expect(d.fetchLog.mock.calls.length).toBe(calls + 2);
  });
});

test("only the last three logs shown are kept: one before them is read again, one that arrives after it was left is not kept", async () => {
  const jobs = [1, 2, 3, 4, 5].map(id => ({ id, name: `job-${id}` }));
  let held = false;
  let arrive!: () => void;
  const fetchLog = mock(async (job: { id: string | number }) => {
    if (job.id === 5 && !held) {
      held = true;
      await new Promise<void>(resolve => (arrive = resolve));
    }
    return `log of ${job.id}`;
  });
  await withSetup(await mountJobLog({ job: jobs[0], jobs, fetchLog }), async d => {
    const reads = () => fetchLog.mock.calls.map(([job]) => job.id);
    const show = async (key: "ARROW_LEFT" | "ARROW_RIGHT", id: number) => {
      await d.key(key);
      await eventually(() => expect(d.frame()).toContain(`log of ${id}`));
    };
    await eventually(() => expect(d.frame()).toContain("log of 1"));
    for (const id of [2, 3, 4]) await show("ARROW_RIGHT", id);
    await show("ARROW_LEFT", 3);
    await show("ARROW_LEFT", 2);
    expect(reads()).toEqual([1, 2, 3, 4]);
    await show("ARROW_LEFT", 1);
    expect(reads()).toEqual([1, 2, 3, 4, 1]);
    for (const id of [2, 3, 4]) await show("ARROW_RIGHT", id);
    expect(reads()).toEqual([1, 2, 3, 4, 1, 4]);
    // Job 5 arrives once three others were shown after it: it is read again when shown again.
    await d.key("ARROW_RIGHT");
    await eventually(() => expect(d.frame()).toContain("fetching log…"));
    for (const id of [4, 3, 2]) await show("ARROW_LEFT", id);
    arrive();
    await d.flush();
    for (const id of [3, 4, 5]) await show("ARROW_RIGHT", id);
    expect(reads()).toEqual([1, 2, 3, 4, 1, 4, 5, 2, 5]);
  });
});

test("warning lines use the theme's warning colour, not the provider accent", async () => {
  await withSetup(await renderLog("github-actions"), async d => {
    d.resolve();
    await d.flush();
    expect(d.cellOf("warning-line")?.fg).toEqual(rgba(d.theme.warning));
  });
});

test("/ searches the log: typing jumps to hits, n/N cycle them, q types, Esc clears then closes", async () => {
  await withSetup(await renderLog("github-actions"), async d => {
    d.resolve();
    await d.flush();
    await d.key("/");
    await d.type("quiet");
    expect(d.close).not.toHaveBeenCalled();
    expect(d.frame()).toContain("/ quiet");
    expect(d.frame()).toContain("0/0");
    for (let i = 0; i < "quiet".length; i++) await d.key("BACKSPACE");
    await d.type("-line");
    expect(d.frame()).toContain("1/2");
    await d.keys("RETURN", "n");
    expect(d.frame()).toContain("2/2");
    await d.key("n", { shift: true });
    expect(d.frame()).toContain("1/2");
    expect(d.cellOf("-line")?.bg).toEqual(rgba(d.theme.accent));
    await d.key("ESCAPE");
    expect(d.frame()).not.toContain("1/2");
    expect(d.close).not.toHaveBeenCalled();
    await d.key("ESCAPE");
    expect(d.close).toHaveBeenCalledTimes(1);
  });
});

test("the search bar sits between empty rows at the same dialog height, is one input bar with its count, and the current hit's number is inverted", async () => {
  await withSetup(await renderLog("github-actions"), async d => {
    d.resolve();
    await d.flush();
    const footerY = d.rows().findIndex(row => row.includes("n/N") || row.includes("c view"));
    const viewport = d.scrollbox().height;
    await d.key("/");
    await d.type("-line");
    expect(d.lineIndex("c view")).toBe(footerY);
    expect(d.scrollbox().height).toBe(viewport - 2);
    const barY = d.lineIndex("/ -line");
    expect(d.rows()[barY - 1].trim()).toBe("");
    expect(d.rows()[barY + 1].trim()).toBe("");
    const element = rgba(d.theme.backgroundElement);
    expect(d.cellOf("/ -line")?.bg).toEqual(element);
    expect(d.cellOf("1/2")?.bg).toEqual(element);
    const slashX = d.rows()[barY].indexOf("/ -line");
    const countEnd = d.rows()[barY].indexOf("1/2") + "1/2".length;
    const dialog = rgba(d.theme.background);
    expect(d.cellAt(slashX - 1, barY)?.bg).toEqual(dialog);
    expect(d.cellAt(slashX, barY)?.bg).toEqual(element);
    expect(d.cellAt(countEnd - 1, barY)?.bg).toEqual(element);
    expect(d.cellAt(countEnd, barY)?.bg).toEqual(dialog);
    const numberSpan = (label: string) =>
      d
        .captureSpans()
        .lines[d.lineIndex(label)]?.spans.find(span => /^\s*\d+\s*$/.test(span.text) && span.text.trim() !== "");
    expect(numberSpan("warning-line")?.text.trim()).toBe("2");
    expect(numberSpan("warning-line")?.bg).toEqual(rgba(d.theme.accent));
    expect(numberSpan("warning-line")?.fg).toEqual(rgba(d.theme.background));
    expect(numberSpan("error-line")?.fg).toEqual(rgba(d.theme.foregroundMuted));
    await d.key("RETURN");
    expect(d.cellOf("1/2")?.bg).not.toEqual(element);
  });
});

test("Esc clears the log search first, then closes the dialog", async () => {
  await withSetup(await renderLog("github-actions"), async d => {
    d.resolve();
    await d.flush();
    await d.key("/");
    await d.type("line");
    await d.keys("RETURN", "ESCAPE");
    expect(d.close).not.toHaveBeenCalled();
    await d.key("ESCAPE");
    expect(d.close).toHaveBeenCalledTimes(1);
  });
});

test("a kept search follows the text when the view changes, never pointing at a line that no longer matches", async () => {
  await withSetup(await renderLog("github-actions"), async d => {
    d.resolve();
    await d.flush();
    await d.key("/");
    await d.type("-line");
    await d.keys("RETURN", "n");
    expect(d.frame()).toContain("2/2");
    await d.keys("c", "c");
    expect(d.frame()).toContain("1/1");
  });
});

test("raw view shows the log as received, with timestamps", async () => {
  await withSetup(
    await mountJobLog(
      { fetchLog: async () => "2026-01-01T00:00:00.1234567Z first\n\n2026-01-01T00:00:01.0000000Z second" },
      100,
    ),
    async d => {
      expect(d.frame()).not.toContain("2026-01-01T00:00:00.1234567Z");
      await d.keys("c", "c", "c");
      expect(d.frame()).toContain("2026-01-01T00:00:00.1234567Z first");
    },
  );
});

test("opened from an annotation, the log starts with its message searched and the first hit shown", async () => {
  await withSetup(await renderLog("github-actions", false, "error-line"), async d => {
    d.resolve();
    await d.flush();
    await d.flush();
    expect(d.frame()).toContain("/ error-line");
    expect(d.frame()).toContain("1/1");
    expect(d.frame()).toContain("n/N next/previous");
  });
});

test("with wrap off, a hit past the right edge moves the lines sideways so it shows", async () => {
  await withSetup(await renderLog("github-actions"), async d => {
    d.resolve();
    await d.flush();
    expect(d.frame()).not.toContain("WRAP-END");
    await d.key("/");
    await d.type("wrap-end");
    expect(d.line("WRAP-END")).toMatch(/1 {2}…x+ WRAP-END/);
    await d.key("ESCAPE");
    expect(d.frame()).not.toContain("WRAP-END");
    expect(d.frame()).toContain("normal x");
  });
});

test("Jenkins names the stage and its time in the title, the footer where the arrows go; the full log starts with its summary", async () => {
  const entries = [
    { id: "build", name: "full log", detail: "5m 09s", navLabel: "full log" },
    { id: "stage-3", name: "Unit tests", detail: "3m 30s" },
  ];
  const stageLog = ["[Pipeline] { (Unit tests)", "+ ./gradlew test", "[Pipeline] }"].join("\n");
  const fetchLog = mock(async (entry: { id: string | number; name: string }) =>
    entry.id === "build"
      ? {
          log: ["Started by an SCM change", stageLog.replace("+ ./gradlew test", "refundsTwice() FAILED")].join("\n"),
          summary: [
            { text: "STAGE         DURATION", kind: "muted" as const },
            { text: "Checkout          4s", kind: "normal" as const, mark: "pass" as const },
            { text: "Unit tests    3m 30s", kind: "normal" as const, mark: "fail" as const },
          ],
        }
      : stageLog,
  );
  await withSetup(
    await mountJobLog(
      {
        provider: "jenkins",
        job: entries[1],
        jobs: entries,
        run: { name: "main", runNumber: 41 },
        fetchLog,
        entryNoun: "stage",
      },
      90,
    ),
    async d => {
      await d.flush();
      expect(d.frame()).toContain("Jenkins · main #41 · Unit tests · 3m 30s");
      expect(d.frame()).toContain("▸ Unit tests");
      expect(d.frame()).not.toContain("[Pipeline] {");
      expect(d.cellOf("[Pipeline] }", 0)?.fg).toEqual(rgba(d.theme.foregroundMuted));
      expect(d.frame()).toContain("← full log");
      expect(d.frame()).not.toContain("→");
      await d.key("ARROW_LEFT");
      await d.flush();
      expect(d.frame()).toContain("Jenkins · main #41 · full log · 5m 09s");
      expect(d.frame()).toContain("→ first stage");
      expect(d.frame()).not.toContain("←");
      const rows = d.rows();
      const summaryY = d.lineIndex("STAGE");
      const logY = d.lineIndex("Started by an SCM change");
      const checkoutY = d.lineIndex("Checkout");
      expect(summaryY).toBeLessThan(logY);
      expect(rows[logY]).toMatch(/\s1 {2}Started by/);
      expect(rows[checkoutY].indexOf("✓")).toBe(rows[logY].indexOf("1  Started"));
      expect(rows[checkoutY].indexOf("Checkout")).toBe(rows[logY].indexOf("Started"));
      expect(rows[summaryY].indexOf("STAGE")).toBe(rows[logY].indexOf("Started"));
      expect(d.cellOf("✓", 0)?.fg).toEqual(rgba(d.theme.success));
      expect(d.cellOf("✗", 0)?.fg).toEqual(rgba(d.theme.error));
      expect(d.cellOf("Unit tests    3m 30s", 0)?.fg).toEqual(rgba(d.theme.foreground));
      await d.key("c");
      expect(d.frame()).not.toContain("STAGE");
      expect(d.frame()).toContain("refundsTwice() FAILED");
    },
  );
});

test("r reads the entries again with the log: a stage that started since can be reached, and the title has the newer time", async () => {
  const entries = [
    { id: "build", name: "full log", detail: "1m 03s", navLabel: "full log" },
    { id: "stage-1", name: "Build" },
  ];
  const fetchLog = mock(async (): Promise<JobLogContent> => ({ log: "Started" }));
  await withSetup(
    await mountJobLog(
      {
        provider: "jenkins",
        job: entries[0],
        jobs: entries,
        run: { name: "dev", runNumber: 7 },
        fetchLog,
        entryNoun: "stage",
      },
      90,
    ),
    async d => {
      await d.flush();
      expect(d.frame()).toContain("Jenkins · dev #7 · full log · 1m 03s");
      fetchLog.mockImplementationOnce(async () => ({
        log: "Started\nFinished",
        jobs: [
          { ...entries[0], detail: "2m 10s" },
          { ...entries[1], detail: "40s" },
          { id: "stage-2", name: "Unit tests", detail: "1m 30s" },
        ],
      }));
      await d.key("r");
      await eventually(() => expect(d.frame()).toContain("Jenkins · dev #7 · full log · 2m 10s"));
      await d.key("ARROW_RIGHT");
      await d.key("ARROW_RIGHT");
      await eventually(() => expect(d.frame()).toContain("Jenkins · dev #7 · Unit tests · 1m 30s"));
    },
  );
});

test("a narrow footer drops whole hints, the least needed first, never cutting one or leaving a separator", async () => {
  const jobs = [
    { id: 1, name: "build" },
    { id: 2, name: "test" },
    { id: 3, name: "lint" },
  ];
  await withSetup(
    await mountJobLog(
      {
        job: jobs[1],
        jobs,
        run: { name: "CI", runNumber: 812, url: "https://example.com/run/812" },
        fetchLog: async () => "PaymentGateway timed out\nok",
        initialSearch: "PaymentGateway",
      },
      90,
    ),
    async d => {
      await d.flush();
      const footer = d.line("n/N");
      expect(footer.trim()).toBe("← previous job · → next job · n/N next/previous · c view · o open");
      expect(footer.trimEnd().length).toBe(d.line("esc close").trimEnd().length);
    },
  );
});

test("the title takes the time read with the log, so a job that finished meanwhile shows it", async () => {
  await withSetup(
    await mountJobLog(
      {
        job: { id: 1, name: "test" },
        jobs: [{ id: 1, name: "test" }],
        run: { name: "CI", runNumber: 814 },
        fetchLog: async () => ({ log: "ok", detail: "1m 44s" }),
      },
      100,
      20,
    ),
    async d => {
      await d.flush();
      expect(d.frame()).toContain("GitHub · CI #814 · test · 1m 44s");
    },
  );
});

test("a note about what the log is shows in every view, so a filtered log still says it is the full one", async () => {
  const note = "Runs in parallel: the full log, with the other branches' lines";
  await withSetup(
    await mountJobLog(
      {
        provider: "jenkins",
        job: { id: "stage-1", name: "Unit tests" },
        jobs: [{ id: "stage-1", name: "Unit tests" }],
        run: { name: "main", runNumber: 41 },
        fetchLog: async () => ({ log: "+ ./gradlew lint\nLintTask FAILED", note }),
      },
      120,
      20,
    ),
    async d => {
      await d.flush();
      for (const view of ["all", "issues only", "errors only", "raw"]) {
        if (view !== "all") expect(d.frame()).toContain(view);
        expect(d.frame()).toContain(note);
        await d.key("c");
      }
    },
  );
});

test("a long log mounts the lines near the screen, and G and a search far down show theirs", async () => {
  await withSetup(await renderLog("github-actions", "huge"), async d => {
    await d.flush();
    expect(d.frame()).toContain("row-1 ");
    expect(d.textNodes().length).toBeLessThan(600);
    await d.key("g", { shift: true });
    await d.flush();
    expect(d.frame()).toMatch(/5000 +row-5000/);
    await d.keys("g", "/");
    await d.type("row-4000");
    await d.key("RETURN");
    await d.flush();
    expect(d.frame()).toMatch(/4000 +row-4000/);
  });
});

test("r keeps the lines and the place in them while the log loads again, then shows the newer log there", async () => {
  await withSetup(await renderLog("jenkins", true), async d => {
    const sb = d.scrollbox();
    for (let i = 0; i < 12; i++) await d.mockMouse.scroll(sb.x + 8, sb.y + 2, "down");
    await d.flush();
    const top = sb.scrollTop;
    expect(top).toBeGreaterThan(10);
    const shown =
      d
        .rows()
        .find(row => /row-\d{3}/.test(row))
        ?.match(/row-\d{3}/)?.[0] ?? "";
    let resolveNewer!: (text: string) => void;
    d.fetchLog.mockImplementationOnce(() => new Promise<string>(resolve => (resolveNewer = resolve)));
    await d.key("r");
    expect(d.frame()).toContain(shown);
    expect(sb.scrollTop).toBe(top);
    resolveNewer(Array.from({ length: 220 }, (_, i) => `row-${String(i + 1).padStart(3, "0")}`).join("\n"));
    await d.flush();
    await d.flush();
    expect(sb.scrollTop).toBe(top);
    expect(d.frame()).toContain(shown);
  });
});

test("r that fails keeps the log on screen, and says above it that it wasn't read again", async () => {
  await withSetup(await renderLog("jenkins", true), async d => {
    const shown =
      d
        .rows()
        .find(row => /row-\d{3}/.test(row))
        ?.match(/row-\d{3}/)?.[0] ?? "";
    expect(shown).not.toBe("");
    d.fetchLog.mockImplementationOnce(async () => {
      throw new Error("Jenkins log fetch failed.");
    });
    await d.key("r");
    await eventually(() => expect(d.frame()).toContain("Not read again. Jenkins log fetch failed."));
    expect(d.frame()).toContain(shown);
    expect(d.frame()).not.toContain("Failed to load log");
  });
});

test("r that fails in a view with no lines says so there too", async () => {
  await withSetup(await renderLog("jenkins", true), async d => {
    await d.key("c");
    await eventually(() => expect(d.frame()).toContain("No log lines in this view."));
    d.fetchLog.mockImplementationOnce(async () => {
      throw new Error("Jenkins log fetch failed.");
    });
    await d.key("r");
    await eventually(() => expect(d.frame()).toContain("Not read again. Jenkins log fetch failed."));
    expect(d.frame()).toContain("No log lines in this view.");
  });
});
