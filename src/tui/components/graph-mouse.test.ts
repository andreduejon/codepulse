import { expect, test } from "bun:test";
import { RGBA, type ScrollBoxRenderable } from "@opentui/core";
import { MouseButtons } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import { createComponent } from "solid-js";
import { buildGraph } from "../../core/git/graph";
import { getMaxGraphColumns } from "../../core/git/graph-viewport";
import type { Commit } from "../../core/git/types";
import type { GraphBadge, GraphStatusCounts } from "../../core/provider-model";
import { AppStateContext, createAppState } from "../context/state";
import { createThemeState, ThemeContext, themes } from "../context/theme";
import { GraphColumnsContext } from "../providers/graph-columns-context";
import { OPENSHIFT_GRAPH_COLUMNS } from "../providers/openshift/graph-columns";
import GraphView, { ColumnHeader } from "./graph";
import { HoverTipHost } from "./hover-tip";

test("graph wheel preserves selection; left click selects; modal blocks mouse", async () => {
  let app!: ReturnType<typeof createAppState>;
  let scrollbox!: ScrollBoxRenderable;
  let mouseEnabled = true;
  let loads = 0;
  const setup = await testRender(
    () => {
      app = createAppState(100, 0, 0);
      const commits: Commit[] = Array.from({ length: 30 }, (_, index) => ({
        hash: `${index}`,
        shortHash: `${index}`,
        parents: index < 29 ? [`${index + 1}`] : [],
        subject: `Commit ${index}`,
        body: "",
        author: "Author",
        authorEmail: "author@example.com",
        authorDate: "2026-01-01T00:00:00Z",
        committer: "Author",
        committerEmail: "author@example.com",
        commitDate: "2026-01-01T00:00:00Z",
        refs: [],
      }));
      app.actions.setGraphRows(buildGraph(commits));
      app.actions.setCommits(commits);
      app.actions.setLoading(false);
      app.actions.setHasMore(false);
      return createComponent(ThemeContext.Provider, {
        value: createThemeState(),
        get children() {
          return createComponent(AppStateContext.Provider, {
            value: app,
            get children() {
              return createComponent(GraphView, {
                scrollboxRef: el => {
                  scrollbox = el;
                },
                mouseEnabled: () => mouseEnabled,
                onLoadMore: () => {
                  loads++;
                  app.actions.setFetching(true);
                },
                onSelectRow: index => {
                  app.actions.setDetailFocused(false);
                  app.actions.setCursorIndex(index);
                  app.actions.setScrollTargetIndex(index);
                },
              });
            },
          });
        },
      });
    },
    { width: 200, height: 10, useMouse: true, enableMouseMovement: true },
  );
  try {
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("Commit 0");
    const selected = app.state.selectedCommit();
    const detail = selected && { ...selected, files: [] };
    app.actions.setCommitDetail(detail);
    const subjectSpan = (line: number) =>
      setup.captureSpans().lines[line]?.spans.find(span => span.text.includes("Commit"));
    const beforeHover = subjectSpan(2);
    expect(beforeHover).toBeDefined();
    await setup.mockMouse.moveTo(30, 2);
    await setup.renderOnce();
    const hovered = subjectSpan(2);
    expect(hovered?.bg).toEqual(RGBA.fromHex(themes["catppuccin-mocha"].backgroundElement));
    expect(hovered?.fg).toEqual(beforeHover?.fg);
    expect(hovered?.attributes).toBe(beforeHover?.attributes);
    expect(app.state.selectedCommit()).toBe(selected);
    expect(app.state.commitDetail()).toBe(detail);
    await setup.mockMouse.moveTo(30, 3); // connector row belongs to the same commit block
    await setup.renderOnce();
    expect(subjectSpan(2)?.bg).toEqual(hovered?.bg);
    await setup.mockMouse.click(30, 3);
    expect(app.state.cursorIndex()).toBe(1);
    app.actions.setCursorIndex(0);
    app.actions.setScrollTargetIndex(0);
    await setup.mockMouse.moveTo(30, 8);
    await setup.renderOnce();
    expect(subjectSpan(2)?.bg).toEqual(beforeHover?.bg);
    await new Promise(resolve => setTimeout(resolve, 25));
    await setup.mockMouse.scroll(30, 3, "down");
    await new Promise(resolve => setTimeout(resolve, 25));
    await setup.renderOnce();
    expect(scrollbox.scrollTop).toBeGreaterThan(0);
    expect(app.state.selectedCommit()).toBe(selected);
    expect(app.state.commitDetail()).toBe(detail);
    const visibleIndex = Number(
      setup
        .captureCharFrame()
        .split("\n")[3]
        ?.match(/Commit (\d+)/)?.[1],
    );
    expect(Number.isFinite(visibleIndex)).toBe(true);
    app.actions.setDetailFocused(true);
    await setup.mockMouse.click(30, 3, MouseButtons.RIGHT);
    expect(app.state.selectedCommit()).toBe(selected);
    await setup.mockMouse.click(30, 3);
    expect(app.state.cursorIndex()).toBe(visibleIndex);
    expect(app.state.detailFocused()).toBe(false);
    await new Promise(resolve => setTimeout(resolve, 25));
    await setup.renderOnce();
    mouseEnabled = false;
    const top = scrollbox.scrollTop;
    await setup.mockMouse.scroll(30, 3, "down");
    await setup.mockMouse.click(30, 4);
    expect(scrollbox.scrollTop).toBe(top);
    expect(app.state.cursorIndex()).toBe(visibleIndex);
    app.actions.moveCursor(1);
    expect(app.state.cursorIndex()).toBe(visibleIndex + 1);

    // Wheel pagination is viewport-driven, not selection-driven.
    await new Promise(resolve => setTimeout(resolve, 25));
    mouseEnabled = true;
    app.actions.setHasMore(true);
    const pointer = app.state.selectedCommit();
    const target = app.state.scrollTargetIndex();
    scrollbox.scrollTo(0);
    await setup.renderOnce();
    await setup.mockMouse.scroll(30, 3, "down");
    expect(loads).toBe(0);
    scrollbox.scrollTo(scrollbox.scrollHeight - scrollbox.viewport.height - 5);
    await setup.renderOnce();
    await setup.mockMouse.scroll(30, 3, "down");
    expect(loads).toBe(1);
    expect(app.state.selectedCommit()).toBe(pointer);
    expect(app.state.scrollTargetIndex()).toBe(target);
    expect(app.state.commitDetail()).toBe(detail);
    await setup.mockMouse.scroll(30, 3, "down");
    expect(loads).toBe(1); // in-flight request blocks duplicate fetches

    const oldCommits = app.state.commits();
    const nextPage = oldCommits.map((commit, index) => ({
      ...commit,
      hash: `${30 + index}`,
      shortHash: `${30 + index}`,
      subject: `Commit ${30 + index}`,
      parents: index < 29 ? [`${31 + index}`] : [],
    }));
    const topBeforeAppend = scrollbox.scrollTop;
    app.actions.setGraphRows(buildGraph([...oldCommits, ...nextPage]));
    app.actions.setFetching(false);
    await setup.renderOnce();
    expect(scrollbox.scrollTop).toBe(topBeforeAppend);
    expect(app.state.selectedCommit()).toBe(pointer);
    await setup.mockMouse.scroll(30, 3, "down");
    expect(loads).toBe(1);
    scrollbox.scrollTo(scrollbox.scrollHeight);
    await setup.renderOnce();
    mouseEnabled = false;
    await setup.mockMouse.scroll(30, 3, "down");
    expect(loads).toBe(1);
    mouseEnabled = true;
    app.actions.setHasMore(false);
    await setup.mockMouse.scroll(30, 3, "down");
    expect(loads).toBe(1); // exhausted history does not fetch again
  } finally {
    await setup.dispose();
  }
});

test("a failed history page waits for the cursor to move before trying again", async () => {
  let app!: ReturnType<typeof createAppState>;
  let loads = 0;
  const setup = await testRender(
    () => {
      app = createAppState(100, 0, 0);
      const commits: Commit[] = Array.from({ length: 12 }, (_, index) => ({
        hash: `${index}`,
        shortHash: `${index}`,
        parents: index < 11 ? [`${index + 1}`] : [],
        subject: `Commit ${index}`,
        body: "",
        author: "Author",
        authorEmail: "author@example.com",
        authorDate: "2026-01-01T00:00:00Z",
        committer: "Author",
        committerEmail: "author@example.com",
        commitDate: "2026-01-01T00:00:00Z",
        refs: [],
      }));
      app.actions.setGraphRows(buildGraph(commits));
      app.actions.setCommits(commits);
      app.actions.setLoading(false);
      app.actions.setHasMore(true);
      app.actions.setCursorIndex(10);
      return createComponent(ThemeContext.Provider, {
        value: createThemeState(),
        get children() {
          return createComponent(AppStateContext.Provider, {
            value: app,
            get children() {
              return createComponent(GraphView, {
                // Like useDataLoader: start, then fail.
                onLoadMore: () => {
                  loads++;
                  app.actions.setHistoryError(false);
                  app.actions.setFetching(true, true);
                  queueMicrotask(() => {
                    app.actions.setHistoryError(true);
                    app.actions.setFetching(false);
                  });
                },
              });
            },
          });
        },
      });
    },
    { width: 200, height: 40 },
  );
  try {
    for (let i = 0; i < 5; i++) {
      await Bun.sleep(0);
      await setup.renderOnce();
    }
    expect(loads).toBe(1);
    expect(setup.captureCharFrame()).toContain("Could not load more history");
    app.actions.setCursorIndex(11);
    for (let i = 0; i < 5; i++) {
      await Bun.sleep(0);
      await setup.renderOnce();
    }
    expect(loads).toBe(2);
  } finally {
    setup.renderer.destroy();
  }
});

test("wide provider chips never squeeze the commit subject out at narrow widths", async () => {
  let app!: ReturnType<typeof createAppState>;
  const sha = "f".repeat(40);
  const setup = await testRender(
    () => {
      app = createAppState(100, 0, 0);
      const commits: Commit[] = [
        {
          hash: sha,
          shortHash: sha.slice(0, 7),
          parents: [],
          subject: "Visible subject words",
          body: "",
          author: "Author",
          authorEmail: "author@example.com",
          authorDate: "2026-01-01T00:00:00Z",
          committer: "Author",
          committerEmail: "author@example.com",
          commitDate: "2026-01-01T00:00:00Z",
          refs: [{ name: "feature/a-rather-long-branch-nm", type: "branch", isCurrent: true }],
        },
      ];
      app.actions.setGraphRows(buildGraph(commits));
      app.actions.setCommits(commits);
      app.actions.setLoading(false);
      app.actions.setHasMore(false);
      app.actions.setActiveProviderView("openshift");
      const lane = { failCount: 123, runningCount: 456, unknownCount: 789, passCount: 321 };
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
            },
          ],
        ]),
      );
      return createComponent(ThemeContext.Provider, {
        value: createThemeState(),
        get children() {
          return createComponent(AppStateContext.Provider, {
            value: app,
            get children() {
              // OpenShift's own columns, as the app's provider host gives them.
              return createComponent(GraphColumnsContext.Provider, {
                value: view => (view === "openshift" ? OPENSHIFT_GRAPH_COLUMNS : null),
                get children() {
                  return createComponent(GraphView, {});
                },
              });
            },
          });
        },
      });
    },
    // Compact layout (no sidebar): the graph has the full 90 columns.
    { width: 90, height: 10 },
  );
  try {
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toMatch(/Visible/);
  } finally {
    setup.renderer.destroy();
  }
});
/** One commit with these refs in a tight OpenShift row (wide provider counts, compact layout of 90 columns). */
async function renderRefRow(
  refs: Commit["refs"],
  options: {
    namespaces?: GraphBadge["namespaces"];
    lane?: GraphStatusCounts;
    width?: number;
    unseen?: { sha: string; namespaces: NonNullable<GraphBadge["namespaces"]> };
    /** The provider's own names after the refs, instead of OpenShift's namespaces (GitHub's pull requests). */
    providerRefs?: { name: string; whole?: boolean }[];
    /** Mouse movement on, for hover and tooltips. */
    mouse?: boolean;
    height?: number;
  } = {},
) {
  const sha = "f".repeat(40);
  const setup = await testRender(
    () => {
      const app = createAppState(100, 0, 0);
      const commits: Commit[] = [
        {
          hash: sha,
          shortHash: sha.slice(0, 7),
          parents: [],
          subject: "Visible subject words",
          body: "",
          author: "Author",
          authorEmail: "author@example.com",
          authorDate: "2026-01-01T00:00:00Z",
          committer: "Author",
          committerEmail: "author@example.com",
          commitDate: "2026-01-01T00:00:00Z",
          refs,
        },
      ];
      app.actions.setGraphRows(buildGraph(commits));
      app.actions.setCommits(commits);
      app.actions.setLoading(false);
      app.actions.setHasMore(false);
      app.actions.setActiveProviderView("openshift");
      const lane = options.lane ?? { failCount: 123, runningCount: 456, unknownCount: 789, passCount: 321 };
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
      return createComponent(ThemeContext.Provider, {
        value: createThemeState(),
        get children() {
          return createComponent(AppStateContext.Provider, {
            value: app,
            get children() {
              // OpenShift's own columns, as the app's provider host gives them.
              return createComponent(GraphColumnsContext.Provider, {
                value: view =>
                  view !== "openshift"
                    ? null
                    : options.providerRefs
                      ? { ...OPENSHIFT_GRAPH_COLUMNS, refs: () => options.providerRefs ?? [] }
                      : OPENSHIFT_GRAPH_COLUMNS,
                get children() {
                  // The app's one tooltip, which the badges' tooltips use.
                  return createComponent(HoverTipHost, {
                    get children() {
                      return createComponent(GraphView, {});
                    },
                  });
                },
              });
            },
          });
        },
      });
    },
    // Compact layout (no sidebar): the graph has the full 90 columns.
    {
      width: options.width ?? 90,
      height: options.height ?? 10,
      ...(options.mouse ? { useMouse: true, enableMouseMovement: true } : {}),
    },
  );
  await setup.renderOnce();
  return setup;
}

test("a namespace that runs a commit the graph does not show is named at the end of the graph", async () => {
  const setup = await renderRefRow([], {
    lane: { failCount: 0, runningCount: 0, unknownCount: 0, passCount: 1 },
    unseen: { sha: "a".repeat(40), namespaces: [{ namespace: "prod", state: "live" }] },
  });
  try {
    expect(setup.captureCharFrame()).toContain("Not in the graph: prod runs aaaaaaa");
  } finally {
    setup.renderer.destroy();
  }
});

test("namespaces show next to the refs of the commit they run, in the OpenShift colour, by name only", async () => {
  // Narrow: short badges keep their own width, so the current branch and a namespace still show before +N.
  const narrow = await renderRefRow([{ name: "main", type: "branch", isCurrent: true }], {
    lane: { failCount: 0, runningCount: 0, unknownCount: 0, passCount: 1 },
    namespaces: [
      { namespace: "dev", state: "live" },
      { namespace: "test", state: "rolling" },
      { namespace: "prod", state: "fail" },
    ],
  });
  try {
    expect(narrow.captureCharFrame()).toMatch(/ main {3}dev {3}\+\d {2}Visible/);
  } finally {
    narrow.renderer.destroy();
  }
  const setup = await renderRefRow([{ name: "main", type: "branch", isCurrent: true }], {
    lane: { failCount: 0, runningCount: 0, unknownCount: 0, passCount: 1 },
    width: 120,
    namespaces: [
      { namespace: "dev", state: "live" },
      { namespace: "test", state: "rolling" },
      { namespace: "prod", state: "fail" },
    ],
  });
  try {
    const frame = setup.captureCharFrame();
    // Ready, rolling out or failing: the Live counts and the details say which, the badge only where.
    expect(frame).toMatch(/ main {3}dev {3}test {3}prod {2}Visible subject/);
    const y = frame.split("\n").findIndex(row => row.includes("Visible"));
    const dev = setup.captureSpans().lines[y]?.spans.find(span => span.text === " dev ");
    expect(dev?.bg).toEqual(RGBA.fromHex(createThemeState().theme().openShiftBg));
  } finally {
    setup.renderer.destroy();
  }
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
    const setup = await renderRefRow(refs, { providerRefs: pulls, width });
    try {
      const frame = setup.captureCharFrame();
      expect(frame).not.toMatch(/PR #\d*…/);
      shown.push(frame.includes("PR #12345") ? "whole" : "folded");
    } finally {
      setup.renderer.destroy();
    }
  }
  // Tight, it folds (the checked-out branch keeps its shortened badge first); with room, it shows whole.
  expect(shown).toEqual(["folded", "folded", "whole"]);
});

test("many long refs collapse into +N instead of squeezing the commit subject out", async () => {
  const setup = await renderRefRow([
    { name: "feature/a-rather-long-branch-nm", type: "branch", isCurrent: true },
    { name: "origin/feature/a-rather-long-branch", type: "remote", isCurrent: false },
    { name: "release/2026.11-candidate-one", type: "branch", isCurrent: false },
    { name: "v2026.11.0-rc.1-long-tag-name", type: "tag", isCurrent: false },
  ]);
  try {
    expect(setup.captureCharFrame()).toMatch(/Visible/);
    expect(setup.captureCharFrame()).toMatch(/\+\d/);
  } finally {
    setup.renderer.destroy();
  }
});

test("the checked-out branch stays visible when refs collapse into +N, even behind tags", async () => {
  const setup = await renderRefRow([
    { name: "v2026.11.0-release-tag", type: "tag", isCurrent: false },
    { name: "latest-stable-tag-name", type: "tag", isCurrent: false },
    { name: "zz-current", type: "branch", isCurrent: true },
    { name: "origin/zz-current", type: "remote", isCurrent: false },
  ]);
  try {
    const frame = setup.captureCharFrame();
    expect(frame).toMatch(/\+\d/);
    expect(frame).toMatch(/(?<![/\w])zz-curr/);
  } finally {
    setup.renderer.destroy();
  }
});

test("when not even one shortened ref fits, the checked-out branch stays, cut to 8, the rest in +N, and the subject still shows", async () => {
  const commit = (hash: string, parents: string[], subject: string, refs: Commit["refs"] = []): Commit => ({
    hash,
    shortHash: hash.slice(0, 7),
    parents,
    subject,
    body: "",
    author: "Author",
    authorEmail: "author@example.com",
    authorDate: "2026-01-01T00:00:00Z",
    committer: "Author",
    committerEmail: "author@example.com",
    commitDate: "2026-01-01T00:00:00Z",
    refs,
  });
  // Twelve branches off one root: a 12-lane graph.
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
      commit(hash, [root], index === 0 ? "VISIBLE SUBJECT" : `tip ${index}`, index === 0 ? refs : []),
    ),
    commit(root, [], "root"),
  ];
  const setup = await testRender(
    () => {
      const app = createAppState(100, 0, 0);
      const rows = buildGraph(commits);
      app.actions.setGraphRows(rows);
      app.actions.setCommits(commits);
      app.actions.setMaxGraphColumns(getMaxGraphColumns(rows));
      app.actions.setLoading(false);
      app.actions.setHasMore(false);
      app.actions.setActiveProviderView("snyk");
      return createComponent(ThemeContext.Provider, {
        value: createThemeState(),
        get children() {
          return createComponent(AppStateContext.Provider, {
            value: app,
            get children() {
              return createComponent(GraphView, {});
            },
          });
        },
      });
    },
    { width: 90, height: 16 },
  );
  try {
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    // The checked-out branch keeps its badge, cut to 8 columns; the others fold into +3; the subject still shows.
    expect(frame).toMatch(/feature… +\+3 +VISIB/);
  } finally {
    setup.renderer.destroy();
  }
});

test("a subject that does not fit ends in …, measured in terminal columns (wide characters too)", async () => {
  const commit = (hash: string, parents: string[], subject: string): Commit => ({
    hash,
    shortHash: hash.slice(0, 7),
    parents,
    subject,
    body: "",
    author: "Author",
    authorEmail: "author@example.com",
    authorDate: "2026-01-01T00:00:00Z",
    committer: "Author",
    committerEmail: "author@example.com",
    commitDate: "2026-01-01T00:00:00Z",
    refs: [],
  });
  const first = "a".repeat(40);
  const second = "b".repeat(40);
  const setup = await testRender(
    () => {
      const app = createAppState(100, 0, 0);
      const commits = [
        commit(first, [second], "short"),
        commit(second, [], `支持退款 ${"wide characters and a subject far too long for the row ".repeat(3)}END`),
      ];
      app.actions.setGraphRows(buildGraph(commits));
      app.actions.setCommits(commits);
      app.actions.setLoading(false);
      app.actions.setHasMore(false);
      return createComponent(ThemeContext.Provider, {
        value: createThemeState(),
        get children() {
          return createComponent(AppStateContext.Provider, {
            value: app,
            get children() {
              return createComponent(GraphView, {});
            },
          });
        },
      });
    },
    { width: 90, height: 10 },
  );
  try {
    // The label measures its width on the first frame and cuts to it on the next.
    await setup.renderOnce();
    await setup.renderOnce();
    const row =
      setup
        .captureCharFrame()
        .split("\n")
        .find(line => line.includes("支持退款")) ?? "";
    expect(row).not.toContain("...");
    expect(row).not.toContain("END");
    expect(row).toMatch(/…\s+Author/);
  } finally {
    setup.renderer.destroy();
  }
});

test("a terminal made smaller keeps the selected commit on screen", async () => {
  let app!: ReturnType<typeof createAppState>;
  const setup = await testRender(
    () => {
      app = createAppState(100, 0, 0);
      const commits: Commit[] = Array.from({ length: 40 }, (_, index) => ({
        hash: `${index}`,
        shortHash: `${index}`,
        parents: index < 39 ? [`${index + 1}`] : [],
        subject: `Commit ${index}`,
        body: "",
        author: "Author",
        authorEmail: "author@example.com",
        authorDate: "2026-01-01T00:00:00Z",
        committer: "Author",
        committerEmail: "author@example.com",
        commitDate: "2026-01-01T00:00:00Z",
        refs: [],
      }));
      app.actions.setGraphRows(buildGraph(commits));
      app.actions.setCommits(commits);
      app.actions.setLoading(false);
      app.actions.setHasMore(false);
      return createComponent(ThemeContext.Provider, {
        value: createThemeState(),
        get children() {
          return createComponent(AppStateContext.Provider, {
            value: app,
            get children() {
              return createComponent(GraphView, {});
            },
          });
        },
      });
    },
    { width: 120, height: 50 },
  );
  try {
    await setup.flush();
    app.actions.setCursorIndex(39);
    app.actions.setScrollTargetIndex(39);
    for (let i = 0; i < 5; i++) {
      await Bun.sleep(20);
      await setup.flush();
    }
    expect(setup.captureCharFrame()).toContain("Commit 39");
    setup.resize(120, 20);
    for (let i = 0; i < 5; i++) {
      await Bun.sleep(20);
      await setup.flush();
    }
    expect(setup.captureCharFrame()).toContain("Commit 39");
  } finally {
    setup.renderer.destroy();
  }
});

test("a left click on the graph's header focuses the graph, as a click on a row does; not while the mouse is off", async () => {
  let app!: ReturnType<typeof createAppState>;
  let mouseEnabled = true;
  let focused = 0;
  const setup = await testRender(
    () => {
      app = createAppState(100, 0, 0);
      app.actions.setDetailFocused(true);
      return createComponent(ThemeContext.Provider, {
        value: createThemeState(),
        get children() {
          return createComponent(AppStateContext.Provider, {
            value: app,
            get children() {
              return createComponent(ColumnHeader, {
                mouseEnabled: () => mouseEnabled,
                onFocus: () => {
                  focused++;
                },
              });
            },
          });
        },
      });
    },
    { width: 100, height: 6, useMouse: true },
  );
  try {
    await setup.flush();
    const rows = setup.captureCharFrame().split("\n");
    const y = rows.findIndex(row => row.includes("Commit"));
    const x = rows[y]?.indexOf("Commit") ?? 0;
    await setup.mockMouse.click(x + 1, y, MouseButtons.RIGHT);
    expect(focused).toBe(0);
    await setup.mockMouse.click(x + 1, y);
    expect(focused).toBe(1);
    mouseEnabled = false;
    await setup.mockMouse.click(x + 1, y);
    expect(focused).toBe(1);
  } finally {
    setup.renderer.destroy();
  }
});

test("the graph's header lights up under the mouse while the details have the focus, as their tabs do", async () => {
  let app!: ReturnType<typeof createAppState>;
  const theme = createThemeState();
  const setup = await testRender(
    () => {
      app = createAppState(100, 0, 0);
      app.actions.setDetailFocused(true);
      return createComponent(ThemeContext.Provider, {
        value: theme,
        get children() {
          return createComponent(AppStateContext.Provider, {
            value: app,
            get children() {
              return createComponent(ColumnHeader, { mouseEnabled: () => true });
            },
          });
        },
      });
    },
    { width: 100, height: 6, useMouse: true, enableMouseMovement: true },
  );
  const fg = (label: string) => {
    const rows = setup.captureCharFrame().split("\n");
    const y = rows.findIndex(row => row.includes(label));
    return setup.captureSpans().lines[y]?.spans.find(span => span.text.includes(label))?.fg;
  };
  try {
    await setup.flush();
    const t = theme.theme();
    expect(fg("Commit")).toEqual(RGBA.fromHex(t.foregroundMuted));
    const rows = setup.captureCharFrame().split("\n");
    const y = rows.findIndex(row => row.includes("Commit"));
    await setup.mockMouse.moveTo((rows[y]?.indexOf("Commit") ?? 0) + 1, y);
    await setup.flush();
    expect(fg("Commit")).toEqual(RGBA.fromHex(t.foreground));
    expect(fg("Description")).toEqual(RGBA.fromHex(t.foreground));
    await setup.mockMouse.moveTo(0, 5);
    await setup.flush();
    expect(fg("Commit")).toEqual(RGBA.fromHex(t.foregroundMuted));
  } finally {
    setup.renderer.destroy();
  }
});

test("refs and the provider's names each show at most three badges, then a +N in their color with the rest in a tooltip", async () => {
  const setup = await renderRefRow(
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
  );
  try {
    const lines = () => setup.captureCharFrame().split("\n");
    const y = lines().findIndex(line => line.includes("Visible"));
    // The checked-out branch first, then the others in display order; the rest of each kind in its own count.
    expect(lines()[y]).toMatch(/ v1\.0\.0 {3}v1\.1\.0 {3}main {3}\+2 {3}dev {3}test {3}prod {3}\+2 {2}Visible/);
    const spans = () => setup.captureSpans().lines[y]?.spans ?? [];
    const bgOf = (text: string, nth = 0) => spans().filter(span => span.text === text)[nth]?.bg;
    // The refs' count in the lane's color, as the branch badges; the names' in the provider's.
    expect(bgOf(" +2 ", 0)).toEqual(bgOf(" main "));
    expect(bgOf(" +2 ", 1)).toEqual(bgOf(" dev "));
    expect(bgOf(" +2 ", 0)).not.toEqual(bgOf(" +2 ", 1));

    const hover = async (nth: number) => {
      const x = [...(lines()[y] ?? "").matchAll(/\+2/g)][nth]?.index ?? -1;
      await setup.mockMouse.moveTo(x, y);
      await setup.renderOnce();
    };
    await hover(0);
    expect(lines()[y + 2]).toMatch(/│ {2}v1\.2\.0 {3}origin\/main +│/);
    // What a click opens, muted below: they all open the Info tab.
    expect(lines()[y + 3]).toMatch(/│ {20,}│/);
    expect(lines()[y + 4]).toContain("│ click to open the Info tab │");
    // The row stays hovered under its badge.
    expect(spans().find(span => span.text.includes("Visible"))?.bg).toEqual(
      RGBA.fromHex(themes["catppuccin-mocha"].backgroundElement),
    );
    await setup.mockMouse.moveTo(0, 0);
    await setup.renderOnce();
    expect(setup.captureCharFrame()).not.toContain("origin/main");
    await hover(1);
    expect(lines()[y + 2]).toMatch(/│ {2}qa {3}uat +│/);
  } finally {
    setup.renderer.destroy();
  }
});

test("a ref badge cut to the row's room shows its whole name under the mouse, in its color", async () => {
  const name = "feature/a-branch-name-longer-than-thirty-columns";
  const setup = await renderRefRow([{ name, type: "branch", isCurrent: true }], {
    width: 200,
    height: 14,
    mouse: true,
  });
  try {
    const lines = () => setup.captureCharFrame().split("\n");
    const y = lines().findIndex(line => line.includes("Visible"));
    expect(lines()[y]).not.toContain(name);
    expect(lines()[y]).toContain("feature/a-branch");
    // Its own color: under the mouse the badge is lighter, the tooltip keeps the color.
    const color = setup.captureSpans().lines[y]?.spans.find(span => span.text.includes("feature/a-branch"))?.bg;
    await setup.mockMouse.moveTo((lines()[y]?.indexOf("feature/a-branch") ?? 0) + 2, y);
    await setup.renderOnce();
    expect(lines()[y + 2]).toContain(`│  ${name}  │`);
    const tip = setup.captureSpans().lines[y + 2]?.spans.find(span => span.text === ` ${name} `)?.bg;
    expect(tip).toEqual(color);
  } finally {
    setup.renderer.destroy();
  }
});

test("a double click on a row selects it and opens its details, as Enter; single clicks, or on two rows, only select", async () => {
  let app!: ReturnType<typeof createAppState>;
  const opened: number[] = [];
  const setup = await testRender(
    () => {
      app = createAppState(100, 0, 0);
      const commits: Commit[] = Array.from({ length: 5 }, (_, index) => ({
        hash: `${index}`,
        shortHash: `${index}`,
        parents: index < 4 ? [`${index + 1}`] : [],
        subject: `Commit ${index}`,
        body: "",
        author: "Author",
        authorEmail: "author@example.com",
        authorDate: "2026-01-01T00:00:00Z",
        committer: "Author",
        committerEmail: "author@example.com",
        commitDate: "2026-01-01T00:00:00Z",
        refs: [],
      }));
      app.actions.setGraphRows(buildGraph(commits));
      app.actions.setCommits(commits);
      app.actions.setLoading(false);
      app.actions.setHasMore(false);
      return createComponent(ThemeContext.Provider, {
        value: createThemeState(),
        get children() {
          return createComponent(AppStateContext.Provider, {
            value: app,
            get children() {
              return createComponent(GraphView, {
                onSelectRow: index => app.actions.setCursorIndex(index),
                onOpenRow: index => opened.push(index),
              });
            },
          });
        },
      });
    },
    { width: 200, height: 14, useMouse: true },
  );
  try {
    await setup.renderOnce();
    const rowOf = (subject: string) =>
      setup
        .captureCharFrame()
        .split("\n")
        .findIndex(line => line.includes(subject));
    const click = async (subject: string) => {
      await setup.mockMouse.click(40, rowOf(subject));
      await setup.renderOnce();
    };
    await click("Commit 2");
    expect(app.state.cursorIndex()).toBe(2);
    expect(opened).toEqual([]);
    await click("Commit 3"); // Another row: a first click there.
    expect(opened).toEqual([]);
    await click("Commit 3");
    expect(app.state.cursorIndex()).toBe(3);
    expect(opened).toEqual([3]);
    await click("Commit 3"); // A third click starts over.
    expect(opened).toEqual([3]);
  } finally {
    setup.renderer.destroy();
  }
});
