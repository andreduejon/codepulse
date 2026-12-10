import type { BoxRenderable, Renderable } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/solid";
import { createMemo, createSignal, For, Show } from "solid-js";
import { DASHBOARD_MODES } from "../../core/dashboard-settings";
import { isUncommittedHash } from "../../core/git/types";
import type { EventSource, ProviderView } from "../../core/provider-model";
import type { KnownRepoInfo } from "../../core/settings/config";
import type { CommandBarMode } from "../app/ui-state";
import { useProviderModules } from "../context/provider-modules";
import { useAppState } from "../context/state";
import type { DashboardState } from "../dashboard/use-dashboard";
import { useT } from "../hooks/use-t";
import { providerColors } from "../providers/colors";
import { commandBarPlaceholder, commitCountText, filterBadgeLabel, realCommitCount } from "../utils/command-bar-utils";
import { fitProjectWindow, groupMembersForRepo, isSameRepo, repoDisplayName } from "../utils/group-repos";
import { cellWidth } from "../utils/terminal-text";
import { uiName } from "../utils/ui-name";
import Badge from "./badge";
import { useBadgeTip, useHintTip } from "./hover-tip";

interface CommandBarProps {
  commandBarMode: () => CommandBarMode;
  commandBarValue: () => string;
  searchInputValue: () => string;
  searchFocused: () => boolean;
  onInput: (val: string) => void;
  mouseEnabled?: () => boolean;
  onSelectMode?: (mode: "normal" | "search" | "path" | "ancestry") => void;
  onSelectProject?: (path: string) => void;
  detailFocused: () => boolean;
  knownRepos: KnownRepoInfo[];
  currentRepo: string;
  currentGroup?: string;
  currentAppName?: string;
  dashboard?: DashboardState;
}

const DASHBOARD_MODE_HINTS: Record<(typeof DASHBOARD_MODES)[number], string> = {
  "most recent": "click to list every event by time",
  "problems first": "click to list each day's problems first",
  "problems only": "click to list only the problems",
};
const dashboardFilterHint = (filtered: boolean) =>
  filtered ? "click to change the filter" : "click to filter the events";

function graphModeHint(mode: "normal" | "search" | "path" | "ancestry", selected: boolean): string | null {
  if (mode === "search") return selected ? "click to change the search" : "click to search the commits";
  if (mode === "path") return selected ? "click to change the path" : "click to show only commits that change a path";
  if (selected) return null;
  return mode === "normal"
    ? "click to clear the search, path and ancestry"
    : "click to highlight the selected commit's ancestry";
}

export default function CommandBar(props: Readonly<CommandBarProps>) {
  const { state, actions } = useAppState();
  const modules = useProviderModules();
  const providerDisplayName = (view: ProviderView) => state.providers.set.displayName(view);
  const t = useT();
  const dimensions = useTerminalDimensions();
  const hoverBadges = useBadgeTip();
  const hoverHint = useHintTip();
  const [projectWindow, setProjectWindow] = createSignal<{
    members: KnownRepoInfo[];
    currentRepo: string;
    start: number;
  } | null>(null);
  const [contentWidth, setContentWidth] = createSignal(0);
  const dashboardShown = () => state.activeProviderView() === "dashboard" && !!props.dashboard;
  const enabledProviders = createMemo(() => {
    state.providers.getVersion();
    return state.providers.getEnabledViews();
  });

  const countColor = () => (state.highlightSet()?.size === 0 ? t().error : t().foregroundMuted);
  const countText = () => {
    const total = realCommitCount(state.graphRows());
    const highlight = state.highlightSet();
    const matched = highlight ? new Set([...highlight].filter(hash => !isUncommittedHash(hash))) : null;
    return `${commitCountText(matched, total)} ${total === 1 ? "commit" : "commits"}`;
  };

  const checkedOutBranch = () => state.currentBranch();
  const viewingBranch = () => state.viewingBranch();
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
  const eventSources = createMemo(() => enabledProviders().filter((view): view is EventSource => view !== "dashboard"));
  const eventCountText = () => {
    const dashboard = props.dashboard;
    if (!dashboard) return "";
    const shown = dashboard.eventCount();
    const total = dashboard.totalCount();
    return `${shown === total ? total : `${shown} / ${total}`} ${total === 1 ? "event" : "events"}`;
  };
  const fullFilterLabel = () => filterBadgeLabel("filter", props.dashboard?.filter() ?? "").trim();
  const dashboardFilterLabel = () => (filterShort() ? "filter" : fullFilterLabel());
  const badgesWidth = (labels: readonly string[]) => labels.reduce((w, l) => w + l.length + 3, -1);

  const wide = createMemo(() => {
    const providersWidth = badgesWidth(enabledProviders().map(providerDisplayName));
    const modesWidth = dashboardShown()
      ? badgesWidth([...DASHBOARD_MODES])
      : 22 +
        filterBadgeLabel("search", state.searchQuery()).length +
        filterBadgeLabel("path", state.pathFilter()).length;
    return contentWidth() >= Math.max(120, providersWidth + modesWidth + 4);
  });
  const sourceBadgesWidth = () => Math.max(0, badgesWidth(eventSources().map(providerDisplayName)));
  const modesWidth = () => {
    const labels = dashboardShown()
      ? DASHBOARD_MODES.map(mode => ` ${mode} `)
      : [
          " normal ",
          filterBadgeLabel("search", state.searchQuery()),
          filterBadgeLabel("path", state.pathFilter()),
          " ancestry ",
        ];
    return labels.reduce((w, l) => w + cellWidth(l), Math.max(0, labels.length - 1));
  };
  const besideModes = () => contentWidth() - modesWidth() - 2;
  const countWidth = () => (dashboardShown() ? eventCountText().length : countText().length) + 2;
  const filterWidth = () => (dashboardShown() ? cellWidth(dashboardFilterLabel()) + 3 : 0);
  const fullFilterWidth = () => (dashboardShown() ? cellWidth(fullFilterLabel()) + 3 : 0);
  const countBesideModes = () => !wide() && besideModes() >= countWidth();
  const filterBesideModes = () =>
    dashboardShown() && countBesideModes() && besideModes() >= countWidth() + fullFilterWidth();

  const currentProjectRoom = () => {
    const current = projectBadges().find(repo => isSameRepo(repo.path, props.currentRepo));
    return (current ? cellWidth(repoDisplayName(current)) + 2 : 0) + 10;
  };
  const filterShort = () => {
    if (!dashboardShown() || filterBesideModes() || !props.dashboard?.filter()) return false;
    const count = countBesideModes() ? 0 : countWidth() + 1;
    const roomBeside = (filter: number) => contentWidth() - (sourceBadgesWidth() + count + filter) - 2;
    if (roomBeside(fullFilterWidth()) < currentProjectRoom()) return true;
    const members = projectBadges();
    const current = Math.max(
      0,
      members.findIndex(repo => isSameRepo(repo.path, props.currentRepo)),
    );
    const shown = (filter: number) =>
      fitProjectWindow(members.map(repoDisplayName), current, roomBeside(filter), null, cellWidth).size;
    return shown(fullFilterWidth()) < shown("filter".length + 3);
  };

  const rightWidth = () => {
    const count = countBesideModes() ? 0 : countWidth();
    if (dashboardShown())
      return sourceBadgesWidth() + (count === 0 ? 0 : count + 1) + (filterBesideModes() ? 0 : filterWidth());
    const branches = viewingOtherBranch()
      ? [viewingBranch() ?? "", checkedOutBranch()]
      : checkedOutBranch() || viewingBranch()
        ? [checkedOutBranch() || viewingBranch() || ""]
        : [];
    return Math.max(
      0,
      branches.reduce((w, name) => w + name.length + 3, count === 0 ? -1 : count),
    );
  };
  const rightBudget = () => Math.floor(contentWidth() * 0.45);
  const branchMaxLength = () => {
    const badges = viewingOtherBranch() ? 2 : 1;
    const room = rightBudget() - (countBesideModes() ? 0 : countText().length + 2) - badges * 3;
    return Math.max(8, Math.floor(room / badges));
  };
  const projectRoom = () =>
    contentWidth() - (dashboardShown() ? rightWidth() : Math.min(rightWidth(), rightBudget())) - 2;

  const visibleProjects = createMemo(() => {
    const members = projectBadges();
    const currentIdx = Math.max(
      0,
      members.findIndex(repo => isSameRepo(repo.path, props.currentRepo)),
    );
    const manual = projectWindow();
    const manualStart = manual?.members === members && manual.currentRepo === props.currentRepo ? manual.start : null;
    const { start, size } = fitProjectWindow(
      members.map(repoDisplayName),
      currentIdx,
      projectRoom(),
      manualStart,
      cellWidth,
    );
    return { leftHidden: start, repos: members.slice(start, start + size), rightHidden: members.length - start - size };
  });

  const hiddenProjects = (direction: -1 | 1) => {
    const shown = visibleProjects();
    const hidden =
      direction === -1
        ? projectBadges().slice(0, shown.leftHidden)
        : projectBadges().slice(shown.leftHidden + shown.repos.length);
    return hidden.map(repo => ({ name: repoDisplayName(repo), dimmed: true }));
  };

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
                tip(over);
              }
            : undefined
        }
      />
    );
  };

  const CountBadge = () => (
    <Badge
      name={dashboardShown() ? eventCountText() : countText()}
      dimmed
      noShrink
      fg={dashboardShown() ? undefined : countColor()}
    />
  );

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

  const branchColor = (name: string) => {
    const index = branchColorIndex(name);
    return index === null ? { color: t().accent } : { colorIndex: index };
  };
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
      minHeight={wide() ? 5 : 7}
      flexShrink={0}
      backgroundColor={t().background}
      paddingX={2}
      paddingY={1}
      flexDirection="column"
      border={["left"]}
      borderStyle="single"
      borderColor={props.detailFocused() ? t().border : t().accent}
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
        height={wide() ? 3 : 5}
        flexShrink={0}
        onSizeChange={function (this: BoxRenderable) {
          setContentWidth(this.width);
        }}
      >
        <box position="absolute" top={0} left={0} flexDirection="row" flexShrink={0}>
          <box flexDirection="row" gap={1} flexShrink={0}>
            <For each={enabledProviders()}>
              {view => (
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
        <box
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
                      name={repoDisplayName(repo)}
                      dimmed={repo.path !== props.currentRepo}
                      color={t().accent}
                      noShrink
                      mouseEnabled={props.mouseEnabled}
                      onClick={() => {
                        if (!isSameRepo(repo.path, props.currentRepo)) props.onSelectProject?.(repo.path);
                      }}
                      onHover={hoverHint(() =>
                        isSameRepo(repo.path, props.currentRepo)
                          ? null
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
          </box>
        </box>
        <box
          position="absolute"
          top={wide() ? 0 : 2}
          left={wide() ? "auto" : 0}
          right={wide() ? 0 : "auto"}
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
                const term = () =>
                  mode === "search" ? state.searchQuery() : mode === "path" ? state.pathFilter() : null;
                return (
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
        <Show when={countBesideModes()}>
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
