import { expect, mock } from "bun:test";
import { InputRenderable, type ScrollBoxRenderable, TextRenderable } from "@opentui/core";
import { MouseButtons } from "@opentui/core/testing";
import { createSignal, Show } from "solid-js";
import { buildGraph } from "../core/git/graph";
import type { Commit, CommitDetail, DiffTarget } from "../core/git/types";
import DetailPanel, { type DetailPanelProps } from "../tui/components/detail-panel";
import { DetailDialog } from "../tui/components/dialogs/detail-dialog";
import { AppStateContext, createAppState } from "../tui/context/state";
import { createThemeState, ThemeContext } from "../tui/context/theme";
import { handleDetailKey } from "../tui/hooks/handle-detail-keys";
import { useKeys } from "../tui/keyboard/dispatcher";
import type { DetailNavRef } from "../tui/types/detail-nav-ref";
import { makeNavRef } from "./fixtures";
import { testRender } from "./render";
import { descendants, MOUSE_RENDER_OPTS, rgba, screenHelpers } from "./ui-harness";
import { eventually } from "./wait";

export interface MountDetailOptions {
  commits: Commit[];
  detail: CommitDetail;
  compact?: boolean;
  height?: number;
  panelHeight?: number;
  closeOnEsc?: boolean;
  onOpenDiff?: (target: DiffTarget) => void;
  onJumpToCommit?: (hash: string, from: "child" | "parent") => void;
  providers?: DetailPanelProps["providers"];
  init?: (app: ReturnType<typeof createAppState>, navRef: DetailNavRef) => void;
  onDispose?: () => void;
}

export async function mountDetail(opts: MountDetailOptions) {
  const compact = opts.compact ?? true;
  const theme = createThemeState();
  const navRef = makeNavRef();
  const [open, setOpen] = createSignal(true);
  const [showCompact, setShowCompact] = createSignal(false);
  const close = mock(() => setOpen(false));
  const onOpenDiff = mock((target: DiffTarget) => opts.onOpenDiff?.(target));
  const onJumpToCommit = mock((hash: string, from: "child" | "parent") => opts.onJumpToCommit?.(hash, from));
  let app!: ReturnType<typeof createAppState>;
  let scrollbox!: ScrollBoxRenderable;

  const setup = await testRender(
    () => {
      app = createAppState(100, 0, 0);
      app.actions.setCommits(opts.commits);
      app.actions.setGraphRows(buildGraph(opts.commits));
      app.actions.setCommitDetail(opts.detail);
      app.actions.setDetailFocused(true);
      app.actions.setDetailCursorIndex(0);
      opts.init?.(app, navRef);
      useKeys(event => {
        if (!open()) return;
        if (opts.closeOnEsc && event.name === "escape") close();
        else
          handleDetailKey(event, {
            ...app,
            dialog: () => (compact ? "detail" : null),
            getDetailScrollboxRef: () => scrollbox,
            detailNavRef: navRef,
          });
      });
      const props: DetailPanelProps = {
        navRef,
        searchFocused: false,
        onOpenDiff,
        onJumpToCommit,
        scrollboxRef: el => (scrollbox = el),
        providers: opts.providers,
      };
      return (
        <ThemeContext.Provider value={theme}>
          <AppStateContext.Provider value={app}>
            <Show when={open()}>
              <Show
                when={showCompact()}
                fallback={
                  <box width={62} height={opts.panelHeight ?? 22} flexDirection="column">
                    <DetailPanel {...props} />
                  </box>
                }
              >
                <DetailDialog {...props} onClose={close} />
              </Show>
            </Show>
          </AppStateContext.Provider>
        </ThemeContext.Provider>
      );
    },
    { ...MOUSE_RENDER_OPTS, height: opts.height ?? 30 },
  );

  const screen = screenHelpers(setup, 20);
  const point = (label: string, offset = 1) => {
    if (label === "filter") {
      const row = descendants(setup.renderer.root).find(node => node instanceof InputRenderable)?.parent;
      if (!row) throw new Error("Filter row missing.");
      return { x: row.x + 1, y: row.screenY };
    }
    return screen.point(label, offset);
  };
  const click = async (
    target: string | { x: number; y: number },
    button: typeof MouseButtons.LEFT | typeof MouseButtons.RIGHT = MouseButtons.LEFT,
  ) => {
    const { x, y } = typeof target === "string" ? point(target) : target;
    await setup.mockMouse.click(x, y, button);
    await screen.flush();
  };
  const exactText = (label: string) => {
    const node = descendants(setup.renderer.root).find(
      (n): n is TextRenderable => n instanceof TextRenderable && n.plainText === label,
    );
    if (!node) throw new Error(`Missing text: ${label}`);
    return node;
  };
  const dispose = async () => {
    if (navRef.scrollTimer) clearTimeout(navRef.scrollTimer);
    try {
      await setup.dispose();
    } finally {
      opts.onDispose?.();
    }
  };

  try {
    await screen.flush();
    setShowCompact(compact);
    await screen.flush();
  } catch (error) {
    await dispose();
    throw error;
  }

  return {
    ...setup,
    ...app,
    ...screen,
    point,
    click,
    exactText,
    navRef,
    scrollbox,
    theme: theme.theme(),
    open,
    setOpen,
    close,
    onOpenDiff,
    onJumpToCommit,
    dispose,
  };
}

export type MountedDetail = Awaited<ReturnType<typeof mountDetail>>;

export async function assertHoverAndRightClick(
  d: MountedDetail,
  label: string,
  opts: { exact?: boolean; textLabel?: string } = {},
) {
  const { x, y } = d.point(label);
  const bg = d.cellAt(x, y)?.bg;
  const cursor = d.state.detailCursorIndex();
  const action = d.state.detailCursorAction();
  const count = d.navRef.itemCount;
  const top = d.scrollbox.scrollTop;
  const tLabel = opts.textLabel ?? label;
  // A row a click activates can still be dragged over: its text is copied as the mouse is let go.
  expect((opts.exact ? d.exactText(tLabel) : d.text(tLabel)).selectable).toBe(true);
  await d.move({ x, y });
  // The hover shows, and clears once the mouse is gone: on a slow runner a frame later.
  await eventually(async () => {
    await d.flush();
    expect(d.cellAt(x, y)?.bg).toEqual(rgba(d.theme.backgroundElement));
  });
  expect(d.state.detailCursorIndex()).toBe(cursor);
  expect(d.state.detailCursorAction()).toBe(action);
  expect(d.scrollbox.scrollTop).toBe(top);
  await d.click({ x, y }, MouseButtons.RIGHT);
  expect(d.state.detailCursorIndex()).toBe(cursor);
  expect(d.state.detailCursorAction()).toBe(action);
  expect(d.navRef.itemCount).toBe(count);
  expect(d.scrollbox.scrollTop).toBe(top);
  await d.move();
  await eventually(async () => {
    await d.flush();
    expect(d.cellAt(x, y)?.bg).toEqual(bg);
  });
}

export async function assertSidebarReadOnly(d: MountedDetail, labels: readonly string[], exact = false) {
  const cursor = d.state.detailCursorIndex();
  const action = d.state.detailCursorAction();
  const count = d.navRef.itemCount;
  for (const label of labels) {
    const { x, y } = d.point(label);
    const bg = d.cellAt(x, y)?.bg;
    expect((exact ? d.exactText(label) : d.text(label)).selectable).toBe(true);
    await d.move({ x, y });
    expect(d.cellAt(x, y)?.bg).toEqual(bg);
    await d.click({ x, y });
    expect(d.state.detailCursorIndex()).toBe(cursor);
    expect(d.state.detailCursorAction()).toBe(action);
    expect(d.navRef.itemCount).toBe(count);
  }
}
