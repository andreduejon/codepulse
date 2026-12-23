import type { BoxRenderable, Renderable } from "@opentui/core";
import { createMemo, createSignal, For, Show } from "solid-js";
import { DASHBOARD_MODES } from "../../core/dashboard-settings";
import { branchLabel } from "../../core/git/log";
import { isUncommittedHash } from "../../core/git/types";
import type { EventSource, ProviderView } from "../../core/provider-model";
import type { KnownRepoInfo } from "../../core/settings/config";
import { useProviderModules } from "../context/provider-modules";
import { useAppState } from "../context/state";
import type { DashboardState } from "../dashboard/use-dashboard";
import { useT } from "../hooks/use-t";
import { useTerminalDimensions } from "../hooks/use-terminal-dimensions";
import { providerColors } from "../providers/colors";
import type { CommandBarMode } from "../types/ui-state";
import { commandBarPlaceholder, commitCountText, filterBadgeLabel, realCommitCount } from "../utils/command-bar-utils";
import { groupMembersForRepo, isSameRepo, repoDisplayName } from "../utils/group-repos";
import { cellWidth, truncateCells } from "../utils/terminal-text";
import { uiName } from "../utils/ui-name";
import Badge from "./badge";
import { commandBarLayout } from "./command-bar-layout";
import { useBadgeTip, useHintTip } from "./hover-tip";
import MarkButton from "./mark-button";

interface CommandBarProps {
  commandBarMode: () => CommandBarMode;
  commandBarValue: () => string;
  searchInputValue: () => string;
  searchFocused: () => boolean;
  onInput: (val: string) => void;
  mouseEnabled?: () => boolean;
  /** The basic layout (below 90 columns or 30 rows): the bar shows its views only, until ▴ after them opens it. */
  basic?: () => boolean;
  /** In the basic layout, the bar opened whole (the app's, so `b` opens it too); its own without. */
  opened?: () => boolean;
  onToggleOpened?: () => void;
  onSelectMode?: (mode: "normal" | "search" | "path" | "ancestry") => void;
  onSelectProject?: (path: string) => void;
  /** Whether detail panel is focused — switches border to muted. */
  detailFocused: () => boolean;
  knownRepos: KnownRepoInfo[];
  currentRepo: string;
  currentGroup?: string;
  currentAppName?: string;
  /**
   * While the dashboard shows: its modes take the Git modes' place, and its provider badges (a click hides or shows a
   * provider's events) the branch badges', beside its event count where the commit count is.
   */
  dashboard?: DashboardState;
}

/** What a click on a Dashboard mode lists. */
const DASHBOARD_MODE_HINTS: Record<(typeof DASHBOARD_MODES)[number], string> = {
  "most recent": "click to list every event by time",
  "problems first": "click to list each day's problems first",
  "problems only": "click to list only the problems",
};
/** The Dashboard's filter badge, under the mouse: what a click does. */
const dashboardFilterHint = (filtered: boolean) =>
  filtered ? "click to change the filter" : "click to filter the events";

/** What a click on a graph mode does; the open normal or ancestry says nothing (a click changes nothing). */
function graphModeHint(mode: "normal" | "search" | "path" | "ancestry", selected: boolean): string | null {
  if (mode === "search") return selected ? "click to change the search" : "click to search the commits";
  if (mode === "path") return selected ? "click to change the path" : "click to show only commits that change a path";
  if (selected) return null;
  return mode === "normal"
    ? "click to clear the search, path and ancestry"
    : "click to highlight the selected commit's ancestry";
}

/** Provider, project and mode rows, with an inline input for colon commands. */
export default function CommandBar(props: Readonly<CommandBarProps>) {
  const { state, actions } = useAppState();
  const modules = useProviderModules();
  const providerDisplayName = (view: ProviderView) => state.providers.set.displayName(view);
  const t = useT();
  const dimensions = useTerminalDimensions();
  /**
   * ▴ or ▾ clicked: the bar's rows moved under the resting mouse, and what came under it explains itself only once the
   * mouse moves. `held` is what it would explain.
   */
  const settling: { still: boolean; held: (() => void) | null } = { still: false, held: null };
  const quiet =
    <A extends unknown[]>(tip: (...args: A) => (target: Renderable | null) => void) =>
    (...args: A) => {
      const over = tip(...args);
      return (target: Renderable | null) => {
        settling.held = settling.still && target ? () => over(target) : null;
        if (!settling.held) over(target);
      };
    };
  const moved = () => {
    if (!settling.still) return;
    settling.still = false;
    settling.held?.();
    settling.held = null;
  };
  /** A `◂N`/`N▸`'s hidden projects, or a cut name or term, whole in the app's tooltip. */
  const hoverBadges = quiet(useBadgeTip());
  /** What a click on a badge does, under the mouse. */
  const hoverHint = quiet(useHintTip());
  const [projectWindow, setProjectWindow] = createSignal<{
    members: KnownRepoInfo[];
    currentRepo: string;
    start: number;
  } | null>(null);
  const [contentWidth, setContentWidth] = createSignal(0);
  /**
   * In the basic layout (below 90 columns or 30 rows) the bar shows only its views until ▴ after them opens it whole;
   * ▾ there closes it again. Kept while the app runs, not saved.
   */
  const [ownOpened, setOwnOpened] = createSignal(false);
  const opened = () => (props.opened ? props.opened() : ownOpened());
  const toggleOpened = () => (props.onToggleOpened ? props.onToggleOpened() : setOwnOpened(open => !open));
  const basic = () => props.basic?.() ?? false;
  const collapsed = () => basic() && !opened();
  const dashboardShown = () => state.activeProviderView() === "dashboard" && !!props.dashboard;
  const enabledProviders = createMemo(() => {
    state.providers.getVersion();
    return state.providers.getEnabledViews();
  });

  const countColor = () => (state.highlightSet()?.size === 0 ? t().error : t().foregroundMuted);
  // "1 commit", "12 commits", "1 / 201 commits": the noun follows the total.
  const countText = () => {
    const total = realCommitCount(state.graphRows());
    // The highlighted count leaves out the working-tree node too, so it can never exceed the total.
    const highlight = state.highlightSet();
    const matched = highlight ? new Set([...highlight].filter(hash => !isUncommittedHash(hash))) : null;
    return `${commitCountText(matched, total)} ${total === 1 ? "commit" : "commits"}`;
  };

  const checkedOutBranch = () => state.currentBranch();
  const viewingBranch = () => {
    const view = state.viewingBranch();
    return view && branchLabel(view);
  };
  const viewingOtherBranch = () => !!viewingBranch() && viewingBranch() !== checkedOutBranch();
  const branchColorIndex = (name: string | null | undefined) =>
    name ? (state.graphRows().find(row => row.branchName === name)?.nodeColor ?? null) : null;

  const projectBadges = createMemo(() => {
    const members = groupMembersForRepo(props.knownRepos, props.currentRepo, {
      group: props.currentGroup,
      appName: props.currentAppName,
    });
    return members.length > 0
      ? members
      : [{ path: props.currentRepo, group: props.currentGroup, appName: props.currentAppName }];
  });
  /** The dashboard's providers: each a badge in its color, which hides or shows its events. */
  const eventSources = createMemo(() => enabledProviders().filter((view): view is EventSource => view !== "dashboard"));
  /**
   * "23 events", or "20 / 23 events" while a provider or the mode hides some, like the graph's highlighted count.
   * Without its total ("20 events") where the layout lets the total give way to the filter.
   */
  const eventCountText = (withTotal = true) => {
    const dashboard = props.dashboard;
    if (!dashboard) return "";
    const shown = dashboard.eventCount();
    const total = dashboard.totalCount();
    if (shown === total) return `${total} ${total === 1 ? "event" : "events"}`;
    if (!withTotal) return `${shown} ${shown === 1 ? "event" : "events"}`;
    return `${shown} / ${total} ${total === 1 ? "event" : "events"}`;
  };
  /** What came in since the Dashboard was last left, after its count: ` · 3 new` and `1 failed`, empty when none. */
  const sinceText = () => {
    const { count, failed } = props.dashboard?.since() ?? { count: 0, failed: 0 };
    return {
      fresh: count === 0 ? "" : ` · ${count} new`,
      failed: count === 0 || failed === 0 ? "" : `${failed} failed`,
    };
  };
  /** Where the bar puts what it shows, from the widths alone (command-bar-layout.ts). */
  const layout = createMemo(() => {
    const members = projectBadges();
    const manual = projectWindow();
    const dashboard = dashboardShown();
    // Each view reads only its own: the Dashboard no commit, search or branch, the Git view no event or filter.
    return commandBarLayout({
      width: contentWidth(),
      dashboard,
      providers: enabledProviders().map(providerDisplayName),
      sources: dashboard ? eventSources().map(providerDisplayName) : [],
      searchQuery: dashboard ? null : state.searchQuery(),
      pathFilter: dashboard ? null : state.pathFilter(),
      count: dashboard ? eventCountText() : countText(),
      countWithoutTotal: dashboard ? eventCountText(false) : undefined,
      since: dashboard ? `${sinceText().fresh}${sinceText().failed && `, ${sinceText().failed}`}` : "",
      filter: dashboard ? (props.dashboard?.filter() ?? "") : "",
      checkedOutBranch: dashboard ? "" : checkedOutBranch(),
      viewingBranch: dashboard ? null : viewingBranch(),
      projects: members.map(repoDisplayName),
      current: members.findIndex(repo => isSameRepo(repo.path, props.currentRepo)),
      manualStart: manual?.members === members && manual.currentRepo === props.currentRepo ? manual.start : null,
    });
  });
  const wide = () => layout().wide;
  const countBesideModes = () => layout().countBesideModes;
  const filterBesideModes = () => layout().filterBesideModes;
  const dashboardFilterLabel = () => layout().filterLabel;
  const filterShort = () => layout().filterShort;
  const branchMaxLength = () => layout().branchMaxLength;
  const projectRoom = () => layout().projectRoom;

  /**
   * The projects shown: as many as fit beside the branch and the count, each whole, around the current one or where
   * the arrows moved the window; the others counted on each side (`◂2`, `3▸`).
   */
  /** The project window, changed only when it moves: what else the layout reads leaves the projects as they are. */
  const shownWindow = createMemo(() => layout().window, undefined, {
    equals: (a, b) => a.start === b.start && a.size === b.size,
  });
  const visibleProjects = createMemo(() => {
    const members = projectBadges();
    const { start, size } = shownWindow();
    return { leftHidden: start, repos: members.slice(start, start + size), rightHidden: members.length - start - size };
  });

  /** The projects a count hides, in the row's order. */
  const hiddenProjects = (direction: -1 | 1) => {
    const shown = visibleProjects();
    const hidden =
      direction === -1
        ? projectBadges().slice(0, shown.leftHidden)
        : projectBadges().slice(shown.leftHidden + shown.repos.length);
    return hidden.map(repo => ({ name: repoDisplayName(repo), dimmed: true }));
  };

  /**
   * An arrow at an end of the projects, both there while any is hidden: in the foreground while some are hidden on its
   * side (named under the mouse, a click shows the next one, the tooltip then naming the rest), muted when none is.
   */
  const HiddenProjectCount = (badgeProps: { direction: -1 | 1 }) => {
    const count = () => (badgeProps.direction === -1 ? visibleProjects().leftHidden : visibleProjects().rightHidden);
    const showNext = () =>
      setProjectWindow({
        members: projectBadges(),
        currentRepo: props.currentRepo,
        start: Math.max(
          0,
          Math.min(
            visibleProjects().leftHidden + badgeProps.direction,
            projectBadges().length - visibleProjects().repos.length,
          ),
        ),
      });
    let over: Renderable | null = null;
    const badges = hoverBadges(
      () => hiddenProjects(badgeProps.direction),
      // As wide as the screen holds (its frame and padding, 6): side by side in the row's order, not one a line.
      () => dimensions().width - 6,
      () => (badgeProps.direction === -1 ? "click to show the previous project" : "click to show the next project"),
    );
    const tip = (target: Renderable | null) => {
      over = target;
      badges(count() > 0 ? target : null);
    };
    return (
      <Badge
        name={badgeProps.direction === -1 ? "◂" : "▸"}
        dimmed
        noShrink
        lightens
        fg={count() > 0 ? t().foreground : undefined}
        mouseEnabled={props.mouseEnabled}
        onHover={tip}
        onClick={
          count() > 0
            ? () => {
                showNext();
                // What it hides changed: the tooltip names the rest, or closes when none is left.
                tip(over);
              }
            : undefined
        }
      />
    );
  };

  /**
   * The count: the graph's commits, or the dashboard's events where the graph's commit count is, and what came in since
   * it was last left where the bar has room for it (`· 3 new, 1 failed`, the failed in the error colour). The
   * Dashboard's is drawn as a muted badge is, for its two colours.
   */
  const CountBadge = () => (
    <Show when={dashboardShown()} fallback={<Badge name={countText()} dimmed noShrink fg={countColor()} />}>
      <text flexShrink={0} wrapMode="none" fg={t().foregroundMuted} bg={t().backgroundElementActive}>
        {` ${eventCountText(!layout().totalGivesWay)}${layout().sinceShown ? `${sinceText().fresh}${sinceText().failed && ", "}` : ""}`}
        <Show when={layout().sinceShown && sinceText().failed}>
          {failed => <span style={{ fg: t().error }}>{failed()}</span>}
        </Show>{" "}
      </text>
    </Show>
  );

  /**
   * The Dashboard's filter (`/`), before its event count: like the provider badges, it narrows the list and goes with
   * any mode. In the accent while it filters or is typed.
   */
  const DashboardFilterBadge = () => {
    const filter = () => props.dashboard?.filter() ?? "";
    const selected = () => props.commandBarMode() === "search" || filter() !== "";
    const hint = () => dashboardFilterHint(filter() !== "");
    return (
      <Badge
        name={dashboardFilterLabel()}
        dimmed
        noShrink
        fg={selected() ? t().accent : undefined}
        mouseEnabled={props.mouseEnabled}
        onClick={() => props.onSelectMode?.("search")}
        onHover={
          filter().length > 10 || filterShort()
            ? hoverBadges(
                () => [{ name: `filter · ${filter()}`, dimmed: true, fg: selected() ? t().accent : undefined }],
                () => dimensions().width - 4,
                hint,
              )
            : hoverHint(hint)
        }
      />
    );
  };

  /** A branch badge's color: the graph's lane for it, or the accent when the graph has none. */
  const branchColor = (name: string) => {
    const index = branchColorIndex(name);
    return index === null ? { color: t().accent } : { colorIndex: index };
  };
  /** A branch badge in the bar, cut to its room; under the mouse, a cut one shows its whole name in a tooltip. */
  const BarBranchBadge = (badgeProps: { name: string; dimmed?: boolean }) => (
    <Badge
      name={badgeProps.name}
      {...branchColor(badgeProps.name)}
      dimmed={badgeProps.dimmed}
      noShrink
      maxLength={branchMaxLength()}
      onHover={
        cellWidth(badgeProps.name) > branchMaxLength()
          ? hoverBadges(
              () => [{ name: badgeProps.name, ...branchColor(badgeProps.name), dimmed: !!badgeProps.dimmed }],
              // A whole name, up to the screen less the box's frame and padding.
              () => dimensions().width - 4,
            )
          : undefined
      }
    />
  );

  const space = () => (
    <text flexShrink={0} wrapMode="none">
      {" "}
    </text>
  );

  return (
    <box
      width="100%"
      minHeight={collapsed() ? 3 : wide() ? 5 : 7}
      flexShrink={0}
      backgroundColor={t().background}
      paddingX={2}
      paddingY={1}
      flexDirection="column"
      border={["left"]}
      borderStyle="single"
      borderColor={props.detailFocused() ? t().border : t().accent}
      onMouseMove={moved}
    >
      <Show when={props.commandBarMode() !== "idle"}>
        <box height={1} flexShrink={0} flexDirection="row">
          <Show when={props.commandBarMode() === "command"}>
            <text flexShrink={0} wrapMode="none" fg={t().accent}>
              {":"}
            </text>
          </Show>
          <input
            focused
            flexGrow={1}
            placeholder={commandBarPlaceholder(props.commandBarMode(), dashboardShown())}
            value={props.commandBarMode() === "search" ? props.searchInputValue() : props.commandBarValue()}
            onInput={props.onInput}
            textColor={t().foreground}
            focusedTextColor={t().foreground}
            placeholderColor={t().foregroundMuted}
            cursorColor={t().accent}
            backgroundColor={t().background}
            focusedBackgroundColor={t().background}
          />
        </box>
        <box height={1} flexShrink={0} />
      </Show>

      {/* Measure this panel, not terminal width; keep controls mounted across resizes. */}
      <box
        width="100%"
        height={collapsed() ? 1 : wide() ? 3 : 5}
        flexShrink={0}
        onSizeChange={function (this: BoxRenderable) {
          setContentWidth(this.width);
        }}
      >
        <box position="absolute" top={0} left={0} flexDirection="row" flexShrink={0}>
          <box flexDirection="row" gap={1} flexShrink={0}>
            <For each={enabledProviders()}>
              {view => (
                // The selected provider decides the whole view: filled in its color, like the selected project.
                <Badge
                  name={providerDisplayName(view)}
                  dimmed={state.activeProviderView() !== view}
                  color={providerColors(t(), view, modules).bg}
                  fg={state.activeProviderView() === view ? providerColors(t(), view, modules).fg : undefined}
                  noShrink
                  mouseEnabled={props.mouseEnabled}
                  onClick={() => actions.setActiveProviderView(view)}
                  onHover={hoverHint(() =>
                    state.activeProviderView() === view
                      ? null
                      : `click to open the ${uiName(providerDisplayName(view))} view`,
                  )}
                />
              )}
            </For>
          </box>
        </box>
        {/* The basic layout's: the rest of the bar, opened or closed. At the views row's end, drawn as a banner's ✕. */}
        <Show when={basic()}>
          <box position="absolute" top={0} right={0}>
            <MarkButton
              mark={opened() ? "▾" : "▴"}
              mouseEnabled={props.mouseEnabled}
              onHover={hoverHint(() =>
                opened()
                  ? "b or a click shows only the views"
                  : "b or a click shows the modes, the projects and the branch",
              )}
              onClick={() => {
                settling.still = true;
                toggleOpened();
              }}
            />
          </box>
        </Show>
        <box
          visible={!collapsed()}
          position="absolute"
          top={wide() ? 2 : 4}
          left={0}
          flexDirection="row"
          width={Math.max(0, projectRoom())}
          minWidth={0}
          flexShrink={0}
        >
          <box flexDirection="row" flexShrink={1} minWidth={0} overflow="hidden">
            <Show when={projectBadges().length > 0}>
              <Show when={visibleProjects().leftHidden + visibleProjects().rightHidden > 0}>
                <HiddenProjectCount direction={-1} />
                {space()}
              </Show>
              <For each={visibleProjects().repos}>
                {(repo, idx) => (
                  <>
                    <Show when={idx() > 0}>{space()}</Show>
                    <Badge
                      name={truncateCells(repoDisplayName(repo), layout().projectNameMax)}
                      dimmed={!isSameRepo(repo.path, props.currentRepo)}
                      color={t().accent}
                      noShrink
                      mouseEnabled={props.mouseEnabled}
                      onClick={() => {
                        if (!isSameRepo(repo.path, props.currentRepo)) props.onSelectProject?.(repo.path);
                      }}
                      onHover={hoverHint(() =>
                        isSameRepo(repo.path, props.currentRepo)
                          ? cellWidth(repoDisplayName(repo)) > layout().projectNameMax
                            ? repoDisplayName(repo)
                            : null
                          : `click to switch to ${uiName(repoDisplayName(repo))}`,
                      )}
                    />
                  </>
                )}
              </For>
              <Show when={visibleProjects().leftHidden + visibleProjects().rightHidden > 0}>
                {space()}
                <HiddenProjectCount direction={1} />
              </Show>
            </Show>
            {/* A count's hidden projects, as the row's badges in lines as wide as the project row (at least 30
                columns, at most the screen less the box's frame and padding); or a cut branch's whole name. */}
          </box>
        </box>
        <box
          visible={!collapsed()}
          position="absolute"
          top={wide() ? 0 : 2}
          left={wide() ? "auto" : 0}
          right={wide() ? (basic() ? 4 : 0) : "auto"}
          flexDirection="row"
          width="auto"
          minWidth={0}
          flexShrink={0}
        >
          <box flexDirection="row" gap={1} flexShrink={0} visible={!dashboardShown()}>
            <For each={["normal", "search", "path", "ancestry"] as const}>
              {mode => {
                const selected = () => {
                  const inputMode = props.commandBarMode();
                  return (
                    (inputMode === "search" || inputMode === "path"
                      ? inputMode
                      : (state.highlightMode() ?? "normal")) === mode
                  );
                };
                const label = () =>
                  mode === "search"
                    ? filterBadgeLabel("search", state.searchQuery()).trim()
                    : mode === "path"
                      ? filterBadgeLabel("path", state.pathFilter()).trim()
                      : mode;
                /** A search or path term cut in the badge: the badge whole, under the mouse. */
                const term = () =>
                  mode === "search" ? state.searchQuery() : mode === "path" ? state.pathFilter() : null;
                return (
                  // The selected mode is only its text in the accent: the provider above decides the view.
                  <Badge
                    name={label()}
                    dimmed
                    noShrink
                    fg={selected() ? t().accent : undefined}
                    mouseEnabled={props.mouseEnabled}
                    onClick={() => props.onSelectMode?.(mode)}
                    onHover={
                      (term()?.length ?? 0) > 10
                        ? hoverBadges(
                            () => [
                              { name: `${mode} · ${term()}`, dimmed: true, fg: selected() ? t().accent : undefined },
                            ],
                            () => dimensions().width - 4,
                            () => graphModeHint(mode, selected()),
                          )
                        : hoverHint(() => graphModeHint(mode, selected()))
                    }
                  />
                );
              }}
            </For>
          </box>
          {/* The dashboard's modes, where the graph's are: what it lists, the selected one's text in the accent. */}
          <Show when={dashboardShown() && props.dashboard}>
            {dashboard => (
              <box flexDirection="row" gap={1} flexShrink={0}>
                <For each={DASHBOARD_MODES}>
                  {mode => (
                    <Badge
                      name={mode}
                      dimmed
                      noShrink
                      fg={dashboard().mode() === mode ? t().accent : undefined}
                      mouseEnabled={props.mouseEnabled}
                      onClick={() => dashboard().setMode(mode)}
                      onHover={hoverHint(() => (dashboard().mode() === mode ? null : DASHBOARD_MODE_HINTS[mode]))}
                    />
                  )}
                </For>
              </box>
            )}
          </Show>
        </box>
        <box
          visible={!collapsed()}
          position="absolute"
          top={wide() ? 2 : 4}
          right={0}
          flexDirection="row"
          gap={1}
          flexShrink={1}
          minWidth={0}
          overflow="hidden"
          maxWidth={dashboardShown() ? undefined : "45%"}
        >
          {/* The dashboard's providers, where the branch badges are: a click hides or shows a provider's events. */}
          <Show when={dashboardShown() && props.dashboard}>
            {dashboard => (
              <For each={eventSources()}>
                {source => (
                  <Badge
                    name={providerDisplayName(source)}
                    dimmed={dashboard().hidden().has(source)}
                    color={providerColors(t(), source, modules).bg}
                    fg={dashboard().hidden().has(source) ? undefined : providerColors(t(), source, modules).fg}
                    noShrink
                    mouseEnabled={props.mouseEnabled}
                    onClick={() => dashboard().toggleSource(source)}
                    onHover={hoverHint(
                      () =>
                        `click to ${dashboard().hidden().has(source) ? "show" : "hide"} ${uiName(providerDisplayName(source))}'s events`,
                    )}
                  />
                )}
              </For>
            )}
          </Show>
          <Show when={dashboardShown() && !filterBesideModes()}>
            <DashboardFilterBadge />
          </Show>
          <Show when={dashboardShown() && !countBesideModes()}>
            <CountBadge />
          </Show>
          <Show when={!dashboardShown() && (checkedOutBranch() || viewingBranch())}>
            <Show when={viewingOtherBranch()} fallback={<BarBranchBadge name={checkedOutBranch()} />}>
              <box flexDirection="row">
                <BarBranchBadge name={viewingBranch() ?? ""} />
                {space()}
                <BarBranchBadge name={checkedOutBranch()} dimmed />
              </box>
            </Show>
          </Show>
          <Show when={!dashboardShown() && !countBesideModes()}>
            <CountBadge />
          </Show>
        </box>
        {/* The narrow layout's count: up beside the modes, right-aligned, when it fits there. */}
        <Show when={countBesideModes() && !collapsed()}>
          <box position="absolute" top={2} right={0} flexDirection="row" gap={1} flexShrink={0}>
            <Show when={filterBesideModes()}>
              <DashboardFilterBadge />
            </Show>
            <CountBadge />
          </box>
        </Show>
      </box>
    </box>
  );
}
