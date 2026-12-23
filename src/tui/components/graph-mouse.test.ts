import { expect, test } from "bun:test";
import type { ScrollBoxRenderable } from "@opentui/core";
import { MouseButtons } from "@opentui/core/testing";
import { createComponent } from "solid-js";
import { buildGraph } from "../../core/git/graph";
import { getMaxGraphColumns } from "../../core/git/graph-viewport";
import type { Commit } from "../../core/git/types";
import type { GraphBadge, GraphStatusCounts } from "../../core/provider-model";
import { DEFAULT_THEME } from "../../core/settings/config";
import { makeCommit } from "../../testing/fixtures";
import { testRender } from "../../testing/render";
import { rgba, screenHelpers, withSetup } from "../../testing/ui-harness";
import { eventually, pause, settle, waitForFrame } from "../../testing/wait";
import { AppStateContext, createAppState } from "../context/state";
import { createThemeState, ThemeContext, themes } from "../context/theme";
import { GraphColumnsContext } from "../providers/graph-columns-context";
import { OPENSHIFT_GRAPH_COLUMNS } from "../providers/openshift/graph-columns";
import GraphView from "./graph";
import { ColumnHeader } from "./graph-header";
import { HoverTipHost } from "./hover-tip";

const chain = (count: number, start = 0): Commit[] =>
  Array.from({ length: count }, (_, i) => {
    const id = start + i;
    return makeCommit({
      hash: `${id}`,
      shortHash: `${id}`,
      parents: i < count - 1 ? [`${id + 1}`] : [],
      subject: `Commit ${id}`,
      author: "Author",
      authorEmail: "author@example.com",
      authorDate: "2026-01-01T00:00:00Z",
      committer: "Author",
      committerEmail: "author@example.com",
      commitDate: "2026-01-01T00:00:00Z",
    });
  });

async function mountGraph(opts: {
  commits?: Commit[];
  width?: number;
  height?: number;
  mouse?: boolean;
  init?: (app: ReturnType<typeof createAppState>) => void;
  props?: Parameters<typeof GraphView>[0];
  columns?: Parameters<typeof GraphColumnsContext.Provider>[0]["value"];
  header?: Parameters<typeof ColumnHeader>[0];
  withTips?: boolean;
}) {
  let app!: ReturnType<typeof createAppState>;
  const theme = createThemeState();
  const setup = await testRender(
    () => {
      app = createAppState(100, 0, 0);
      if (opts.commits) {
        const rows = buildGraph(opts.commits);
        app.actions.setGraphRows(rows);
        app.actions.setCommits(opts.commits);
        app.actions.setLoading(false);
        app.actions.setHasMore(false);
      }
      opts.init?.(app);
      const leaf = () =>
        opts.header ? createComponent(ColumnHeader, opts.header) : createComponent(GraphView, opts.props ?? {});
      const body = () =>
        opts.withTips
          ? createComponent(HoverTipHost, {
              get children() {
                return leaf();
              },
            })
          : leaf();
      const content = () =>
        opts.columns
          ? createComponent(GraphColumnsContext.Provider, {
              value: opts.columns,
              get children() {
                return body();
              },
            })
          : body();
      return createComponent(ThemeContext.Provider, {
        value: theme,
        get children() {
          return createComponent(AppStateContext.Provider, {
            value: app,
            get children() {
              return content();
            },
          });
        },
      });
    },
    {
      width: opts.width ?? 200,
      height: opts.height ?? 10,
      ...(opts.mouse ? { useMouse: true, enableMouseMovement: true } : {}),
    },
  );
  return { ...setup, ...screenHelpers(setup), app, theme: theme.theme() };
}

test("graph wheel preserves selection; left click selects; modal blocks mouse", async () => {
  let scrollbox!: ScrollBoxRenderable;
  let appRef!: ReturnType<typeof createAppState>;
  let mouseEnabled = true;
  let loads = 0;
  await withSetup(
    await mountGraph({
      commits: chain(30),
      mouse: true,
      init: app => (appRef = app),
      props: {
        scrollboxRef: el => (scrollbox = el),
        mouseEnabled: () => mouseEnabled,
        onLoadMore: () => {
          loads++;
          appRef.actions.setFetching(true);
        },
        onSelectRow: index => {
          appRef.actions.setDetailFocused(false);
          appRef.actions.setCursorIndex(index);
          appRef.actions.setScrollTargetIndex(index);
        },
      },
    }),
    async d => {
      await d.renderOnce();
      expect(d.frame()).toContain("Commit 0");
      const selected = d.app.state.selectedCommit();
      const detail = selected && { ...selected, files: [] };
      d.app.actions.setCommitDetail(detail);
      const subjectSpan = (line: number) =>
        d.captureSpans().lines[line]?.spans.find(span => span.text.includes("Commit"));
      const beforeHover = subjectSpan(2);
      expect(beforeHover).toBeDefined();
      await d.mockMouse.moveTo(30, 2);
      // The hover shows, and clears once the mouse is gone: on a slow runner a frame later.
      await eventually(async () => {
        await d.renderOnce();
        expect(subjectSpan(2)?.bg).toEqual(rgba(themes[DEFAULT_THEME].backgroundElement));
      });
      const hovered = subjectSpan(2);
      expect(hovered?.fg).toEqual(beforeHover?.fg);
      expect(hovered?.attributes).toBe(beforeHover?.attributes);
      expect(d.app.state.selectedCommit()).toBe(selected);
      expect(d.app.state.commitDetail()).toBe(detail);
      await d.mockMouse.moveTo(30, 3);
      await d.renderOnce();
      expect(subjectSpan(2)?.bg).toEqual(hovered?.bg);
      await d.mockMouse.click(30, 3);
      expect(d.app.state.cursorIndex()).toBe(1);
      d.app.actions.setCursorIndex(0);
      d.app.actions.setScrollTargetIndex(0);
      await d.mockMouse.moveTo(30, 8);
      await eventually(async () => {
        await d.renderOnce();
        expect(subjectSpan(2)?.bg).toEqual(beforeHover?.bg);
      });
      await pause(25);
      await d.mockMouse.scroll(30, 3, "down");
      await eventually(async () => {
        await d.renderOnce();
        expect(scrollbox.scrollTop).toBeGreaterThan(0);
      });
      expect(d.app.state.selectedCommit()).toBe(selected);
      expect(d.app.state.commitDetail()).toBe(detail);
      const visibleIndex = Number(d.rows()[3]?.match(/Commit (\d+)/)?.[1]);
      expect(Number.isFinite(visibleIndex)).toBe(true);
      d.app.actions.setDetailFocused(true);
      await d.mockMouse.click(30, 3, MouseButtons.RIGHT);
      expect(d.app.state.selectedCommit()).toBe(selected);
      await d.mockMouse.click(30, 3);
      expect(d.app.state.cursorIndex()).toBe(visibleIndex);
      expect(d.app.state.detailFocused()).toBe(false);
      await pause(25);
      await d.renderOnce();
      mouseEnabled = false;
      const top = scrollbox.scrollTop;
      await d.mockMouse.scroll(30, 3, "down");
      await d.mockMouse.click(30, 4);
      expect(scrollbox.scrollTop).toBe(top);
      expect(d.app.state.cursorIndex()).toBe(visibleIndex);
      d.app.actions.moveCursor(1);
      expect(d.app.state.cursorIndex()).toBe(visibleIndex + 1);

      await pause(25);
      mouseEnabled = true;
      d.app.actions.setHasMore(true);
      const pointer = d.app.state.selectedCommit();
      const target = d.app.state.scrollTargetIndex();
      scrollbox.scrollTo(0);
      await d.renderOnce();
      await d.mockMouse.scroll(30, 3, "down");
      expect(loads).toBe(0);
      scrollbox.scrollTo(scrollbox.scrollHeight - scrollbox.viewport.height - 5);
      await d.renderOnce();
      await d.mockMouse.scroll(30, 3, "down");
      expect(loads).toBe(1);
      expect(d.app.state.selectedCommit()).toBe(pointer);
      expect(d.app.state.scrollTargetIndex()).toBe(target);
      expect(d.app.state.commitDetail()).toBe(detail);
      await d.mockMouse.scroll(30, 3, "down");
      expect(loads).toBe(1);

      const oldCommits = d.app.state.commits();
      const nextPage = chain(30, 30);
      const topBeforeAppend = scrollbox.scrollTop;
      d.app.actions.setGraphRows(buildGraph([...oldCommits, ...nextPage]));
      d.app.actions.setFetching(false);
      await d.renderOnce();
      expect(scrollbox.scrollTop).toBe(topBeforeAppend);
      expect(d.app.state.selectedCommit()).toBe(pointer);
      await d.mockMouse.scroll(30, 3, "down");
      expect(loads).toBe(1);
      scrollbox.scrollTo(scrollbox.scrollHeight);
      await d.renderOnce();
      mouseEnabled = false;
      await d.mockMouse.scroll(30, 3, "down");
      expect(loads).toBe(1);
      mouseEnabled = true;
      d.app.actions.setHasMore(false);
      await d.mockMouse.scroll(30, 3, "down");
      expect(loads).toBe(1);
    },
  );
});

test("a failed history page waits for the cursor to move before trying again", async () => {
  let loads = 0;
  let appRef!: ReturnType<typeof createAppState>;
  await withSetup(
    await mountGraph({
      commits: chain(12),
      height: 40,
      init: app => {
        appRef = app;
        app.actions.setHasMore(true);
        app.actions.setCursorIndex(10);
      },
      props: {
        onLoadMore: () => {
          loads++;
          appRef.actions.setHistoryError(false);
          appRef.actions.setFetching(true, true);
          queueMicrotask(() => {
            appRef.actions.setHistoryError(true);
            appRef.actions.setFetching(false);
          });
        },
      },
    }),
    async d => {
      for (let i = 0; i < 5; i++) {
        await settle();
        await d.renderOnce();
      }
      expect(loads).toBe(1);
      expect(d.frame()).toContain("Could not load more history");
      d.app.actions.setCursorIndex(11);
      for (let i = 0; i < 5; i++) {
        await settle();
        await d.renderOnce();
      }
      expect(loads).toBe(2);
    },
  );
});

test("within half a page of the end the next page is read ahead; at the end it is asked for", async () => {
  const asked: string[] = [];
  await withSetup(
    await mountGraph({
      commits: chain(120),
      init: app => app.actions.setHasMore(true),
      props: { onLoadMore: () => asked.push("load"), onReadAhead: () => asked.push("ahead") },
    }),
    async d => {
      await settle();
      // A page is 100 rows here: 69 rows from the end, nothing is read.
      d.app.actions.setCursorIndex(50);
      await settle();
      expect(asked).toEqual([]);
      d.app.actions.setCursorIndex(70);
      await settle();
      expect(asked).toEqual(["ahead"]);
      d.app.actions.setCursorIndex(115);
      await settle();
      expect(asked).toEqual(["ahead", "load"]);
    },
  );
});

async function renderRefRow(
  refs: Commit["refs"],
  options: {
    namespaces?: GraphBadge["namespaces"];
    lane?: GraphStatusCounts;
    width?: number;
    unseen?: { sha: string; namespaces: NonNullable<GraphBadge["namespaces"]> };
    providerRefs?: { name: string; whole?: boolean }[];
    mouse?: boolean;
    height?: number;
  } = {},
) {
  const sha = "f".repeat(40);
  const lane = options.lane ?? { failCount: 123, runningCount: 456, unknownCount: 789, passCount: 321 };
  const d = await mountGraph({
    commits: [makeCommit({ hash: sha, subject: "Visible subject words", refs })],
    width: options.width ?? 90,
    height: options.height ?? 10,
    mouse: options.mouse,
    withTips: true,
    init: app => {
      app.actions.setActiveProviderView("openshift");
      app.actions.setGraphBadges(
        "openshift",
        new Map([
          [
            sha,
            {
              sha,
              badge: "fail",
              passCount: 0,
              failCount: 0,
              runningCount: 0,
              lanes: { live: lane, cache: lane },
              latestRunAt: "",
              latestStatus: "fail",
              ...(options.namespaces && { namespaces: options.namespaces }),
            },
          ],
          ...(options.unseen
            ? [
                [
                  options.unseen.sha,
                  {
                    sha: options.unseen.sha,
                    badge: "unknown" as const,
                    passCount: 0,
                    failCount: 0,
                    runningCount: 0,
                    latestRunAt: "",
                    latestStatus: "unknown" as const,
                    namespaces: options.unseen.namespaces,
                  },
                ] as const,
              ]
            : []),
        ]),
      );
    },
    columns: view =>
      view !== "openshift"
        ? null
        : options.providerRefs
          ? { ...OPENSHIFT_GRAPH_COLUMNS, refs: () => options.providerRefs ?? [] }
          : OPENSHIFT_GRAPH_COLUMNS,
  });
  await d.renderOnce();
  return d;
}

test("wide provider chips never squeeze the commit subject out at narrow widths", async () => {
  await withSetup(
    await renderRefRow([{ name: "feature/a-rather-long-branch-nm", type: "branch", isCurrent: true }]),
    async d => {
      expect(d.frame()).toMatch(/Visible/);
    },
  );
});

test("a namespace that runs a commit the graph does not show is named at the end of the graph", async () => {
  await withSetup(
    await renderRefRow([], {
      lane: { failCount: 0, runningCount: 0, unknownCount: 0, passCount: 1 },
      unseen: { sha: "a".repeat(40), namespaces: [{ namespace: "prod", state: "live" }] },
    }),
    async d => {
      expect(d.frame()).toContain("Not in the graph: prod runs aaaaaaa");
    },
  );
});

test("namespaces show next to the refs of the commit they run, in the OpenShift colour, by name only", async () => {
  const namespaces = [
    { namespace: "dev", state: "live" as const },
    { namespace: "test", state: "rolling" as const },
    { namespace: "prod", state: "fail" as const },
  ];
  const lane = { failCount: 0, runningCount: 0, unknownCount: 0, passCount: 1 };
  const refs: Commit["refs"] = [{ name: "main", type: "branch", isCurrent: true }];
  await withSetup(await renderRefRow(refs, { lane, namespaces }), async narrow => {
    expect(narrow.frame()).toMatch(/ main {3}dev {3}\+\d {2}Visible/);
  });
  await withSetup(await renderRefRow(refs, { lane, width: 120, namespaces }), async d => {
    expect(d.frame()).toMatch(/ main {3}dev {3}test {3}prod {2}Visible subject/);
    const dev = d.captureSpans().lines[d.lineIndex("Visible")]?.spans.find(span => span.text === " dev ");
    expect(dev?.bg).toEqual(rgba(d.theme.openShiftBg));
  });
});

test("a pull request's chip is never shortened: a cut number reads as another, so it goes into +N instead", async () => {
  const refs: Commit["refs"] = [
    { name: "feature/a-rather-long-branch-nm", type: "branch", isCurrent: true },
    { name: "origin/feature/a-rather-long-branch", type: "remote", isCurrent: false },
  ];
  const pulls = [
    { name: "PR #12345", whole: true },
    { name: "PR #12346", whole: true },
  ];
  const shown: string[] = [];
  for (const width of [64, 90, 150]) {
    await withSetup(await renderRefRow(refs, { providerRefs: pulls, width }), async d => {
      expect(d.frame()).not.toMatch(/PR #\d*…/);
      shown.push(d.frame().includes("PR #12345") ? "whole" : "folded");
    });
  }
  expect(shown).toEqual(["folded", "folded", "whole"]);
});

test("many long refs collapse into +N instead of squeezing the commit subject out", async () => {
  await withSetup(
    await renderRefRow([
      { name: "feature/a-rather-long-branch-nm", type: "branch", isCurrent: true },
      { name: "origin/feature/a-rather-long-branch", type: "remote", isCurrent: false },
      { name: "release/2026.11-candidate-one", type: "branch", isCurrent: false },
      { name: "v2026.11.0-rc.1-long-tag-name", type: "tag", isCurrent: false },
    ]),
    async d => {
      expect(d.frame()).toMatch(/Visible/);
      expect(d.frame()).toMatch(/\+\d/);
    },
  );
});

test("the checked-out branch stays visible when refs collapse into +N, even behind tags", async () => {
  await withSetup(
    await renderRefRow([
      { name: "v2026.11.0-release-tag", type: "tag", isCurrent: false },
      { name: "latest-stable-tag-name", type: "tag", isCurrent: false },
      { name: "zz-current", type: "branch", isCurrent: true },
      { name: "origin/zz-current", type: "remote", isCurrent: false },
    ]),
    async d => {
      expect(d.frame()).toMatch(/\+\d/);
      expect(d.frame()).toMatch(/(?<![/\w])zz-curr/);
    },
  );
});

test("when not even one shortened ref fits, the checked-out branch stays, cut to 8, the rest in +N, and the subject still shows", async () => {
  const root = "0".repeat(40);
  const tips = Array.from({ length: 12 }, (_, index) => (index + 1).toString(16).padStart(40, "a"));
  const refs: Commit["refs"] = [
    { name: "feature/first", type: "branch", isCurrent: true },
    { name: "origin/feature/first", type: "remote", isCurrent: false },
    { name: "release/next", type: "branch", isCurrent: false },
    { name: "v1.2.3", type: "tag", isCurrent: false },
  ];
  const commits = [
    ...tips.map((hash, index) =>
      makeCommit({
        hash,
        parents: [root],
        subject: index === 0 ? "VISIBLE SUBJECT" : `tip ${index}`,
        refs: index === 0 ? refs : [],
      }),
    ),
    makeCommit({ hash: root, subject: "root" }),
  ];
  await withSetup(
    await mountGraph({
      commits,
      width: 90,
      height: 16,
      init: app => {
        app.actions.setMaxGraphColumns(getMaxGraphColumns(app.state.graphRows()));
        app.actions.setActiveProviderView("snyk");
      },
    }),
    async d => {
      await d.renderOnce();
      expect(d.frame()).toMatch(/feature… +\+3 +VISIB/);
    },
  );
});

test("a subject that does not fit ends in …, measured in terminal columns (wide characters too)", async () => {
  const first = "a".repeat(40);
  const second = "b".repeat(40);
  await withSetup(
    await mountGraph({
      commits: [
        makeCommit({ hash: first, parents: [second], subject: "short", author: "Author" }),
        makeCommit({
          hash: second,
          subject: `支持退款 ${"wide characters and a subject far too long for the row ".repeat(3)}END`,
          author: "Author",
        }),
      ],
      width: 90,
      height: 10,
    }),
    async d => {
      await d.renderOnce();
      await d.renderOnce();
      const row = d.line("支持退款");
      expect(row).not.toContain("...");
      expect(row).not.toContain("END");
      expect(row).toMatch(/…\s+Author/);
    },
  );
});

test("a terminal made smaller keeps the selected commit on screen", async () => {
  await withSetup(await mountGraph({ commits: chain(40), width: 120, height: 50 }), async d => {
    await d.flush();
    d.app.actions.setCursorIndex(39);
    d.app.actions.setScrollTargetIndex(39);
    await waitForFrame(d, "Commit 39");
    d.resize(120, 20);
    await settle(d);
    await waitForFrame(d, "Commit 39");
  });
});

test("a left click on the graph's header focuses the graph, as a click on a row does; not while the mouse is off", async () => {
  let mouseEnabled = true;
  let focused = 0;
  await withSetup(
    await mountGraph({
      width: 100,
      height: 6,
      mouse: true,
      init: app => app.actions.setDetailFocused(true),
      header: { mouseEnabled: () => mouseEnabled, onFocus: () => focused++ },
    }),
    async d => {
      await d.flush();
      const p = d.point("Commit");
      await d.mockMouse.click(p.x, p.y, MouseButtons.RIGHT);
      expect(focused).toBe(0);
      await d.mockMouse.click(p.x, p.y);
      expect(focused).toBe(1);
      mouseEnabled = false;
      await d.mockMouse.click(p.x, p.y);
      expect(focused).toBe(1);
    },
  );
});

test("the graph's header lights up under the mouse while the details have the focus, as their tabs do", async () => {
  await withSetup(
    await mountGraph({
      width: 100,
      height: 6,
      mouse: true,
      init: app => app.actions.setDetailFocused(true),
      header: { mouseEnabled: () => true },
    }),
    async d => {
      await d.flush();
      const fg = (label: string) =>
        d.captureSpans().lines[d.lineIndex(label)]?.spans.find(s => s.text.includes(label))?.fg;
      expect(fg("Commit")).toEqual(rgba(d.theme.foregroundMuted));
      await d.move("Commit");
      await eventually(async () => {
        await d.flush();
        expect(fg("Commit")).toEqual(rgba(d.theme.foreground));
      });
      expect(fg("Description")).toEqual(rgba(d.theme.foreground));
      await d.move({ x: 0, y: 5 });
      await eventually(async () => {
        await d.flush();
        expect(fg("Commit")).toEqual(rgba(d.theme.foregroundMuted));
      });
    },
  );
});

test("refs and the provider's names each show at most three badges, then a +N in their color with the rest in a tooltip", async () => {
  await withSetup(
    await renderRefRow(
      [
        { name: "v1.0.0", type: "tag", isCurrent: false },
        { name: "v1.1.0", type: "tag", isCurrent: false },
        { name: "v1.2.0", type: "tag", isCurrent: false },
        { name: "main", type: "branch", isCurrent: true },
        { name: "origin/main", type: "remote", isCurrent: false },
      ],
      {
        providerRefs: ["dev", "test", "prod", "qa", "uat"].map(name => ({ name })),
        width: 260,
        height: 14,
        mouse: true,
      },
    ),
    async d => {
      const y = d.lineIndex("Visible");
      expect(d.rows()[y]).toMatch(/ v1\.0\.0 {3}v1\.1\.0 {3}main {3}\+2 {3}dev {3}test {3}prod {3}\+2 {2}Visible/);
      const spans = () => d.captureSpans().lines[y]?.spans ?? [];
      const bgOf = (text: string, nth = 0) => spans().filter(span => span.text === text)[nth]?.bg;
      expect(bgOf(" +2 ", 0)).toEqual(bgOf(" main "));
      expect(bgOf(" +2 ", 1)).toEqual(bgOf(" dev "));
      expect(bgOf(" +2 ", 0)).not.toEqual(bgOf(" +2 ", 1));
      const hover = async (nth: number, shows: string | ((frame: string) => boolean)) => {
        const x = [...(d.rows()[y] ?? "").matchAll(/\+2/g)][nth]?.index ?? -1;
        await d.mockMouse.moveTo(x, y);
        // Its tooltip shows: on a slow runner a frame later.
        await waitForFrame(d, shows);
      };
      await hover(0, "│ click to open the Info tab │");
      expect(d.rows()[y + 2]).toMatch(/│ {2}v1\.2\.0 {3}origin\/main +│/);
      expect(d.rows()[y + 3]).toMatch(/│ {20,}│/);
      expect(d.rows()[y + 4]).toContain("│ click to open the Info tab │");
      expect(spans().find(span => span.text.includes("Visible"))?.bg).toEqual(
        rgba(themes[DEFAULT_THEME].backgroundElement),
      );
      await d.mockMouse.moveTo(0, 0);
      await waitForFrame(d, frame => !frame.includes("origin/main"));
      await hover(1, frame => /│ {2}qa {3}uat +│/.test(frame));
      expect(d.rows()[y + 2]).toMatch(/│ {2}qa {3}uat +│/);
    },
  );
});

test("a ref badge cut to the row's room shows its whole name under the mouse, in its color", async () => {
  const name = "feature/a-branch-name-longer-than-thirty-columns";
  await withSetup(
    await renderRefRow([{ name, type: "branch", isCurrent: true }], { width: 200, height: 14, mouse: true }),
    async d => {
      const y = d.lineIndex("Visible");
      expect(d.rows()[y]).not.toContain(name);
      expect(d.rows()[y]).toContain("feature/a-branch");
      const color = d.captureSpans().lines[y]?.spans.find(span => span.text.includes("feature/a-branch"))?.bg;
      await d.mockMouse.moveTo((d.rows()[y]?.indexOf("feature/a-branch") ?? 0) + 2, y);
      await waitForFrame(d, `│  ${name}  │`);
      expect(d.rows()[y + 2]).toContain(`│  ${name}  │`);
      expect(d.captureSpans().lines[y + 2]?.spans.find(span => span.text === ` ${name} `)?.bg).toEqual(color);
    },
  );
});

test("a double click on a row selects it and opens its details, as Enter; single clicks, or on two rows, only select", async () => {
  const opened: number[] = [];
  let appRef!: ReturnType<typeof createAppState>;
  await withSetup(
    await mountGraph({
      commits: chain(5),
      height: 14,
      mouse: true,
      init: app => (appRef = app),
      props: { onSelectRow: index => appRef.actions.setCursorIndex(index), onOpenRow: index => opened.push(index) },
    }),
    async d => {
      await d.renderOnce();
      const click = async (subject: string) => {
        await d.mockMouse.click(40, d.lineIndex(subject));
        await d.renderOnce();
      };
      await click("Commit 2");
      expect(d.app.state.cursorIndex()).toBe(2);
      expect(opened).toEqual([]);
      await click("Commit 3");
      expect(opened).toEqual([]);
      await click("Commit 3");
      expect(d.app.state.cursorIndex()).toBe(3);
      expect(opened).toEqual([3]);
      await click("Commit 3");
      expect(opened).toEqual([3]);
    },
  );
});
