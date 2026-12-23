/**
 * The whole app on a test screen without a repository: the loader, the detail loader, the settings, the Dashboard's
 * reads and the terminal title are replaced by spies, and the graph shows the commits a test gives.
 */
import { mock, spyOn } from "bun:test";
import { resolve } from "node:path";
import { CliRenderer } from "@opentui/core";
import * as dashboardLoad from "../adapters/dashboard/load";
import * as repoDashboard from "../adapters/git/repo-dashboard";
import * as config from "../adapters/settings/config";
import * as configWrite from "../adapters/settings/config-write";
import type { DashboardEvent } from "../core/dashboard/events";
import { buildGraph } from "../core/git/graph";
import type { Commit, CommitDetail } from "../core/git/types";
import type { CodepulseConfig, KnownRepoInfo } from "../core/settings/config";
import { AppContent } from "../tui/app/app-content";
import type { StartupMode } from "../tui/app/app-types";
import type { AppActions, AppState } from "../tui/context/state";
import { createThemeState } from "../tui/context/theme";
import * as dataLoader from "../tui/hooks/use-data-loader";
import * as detailLoader from "../tui/hooks/use-detail-loader";
import { testRender } from "./render";
import { screenHelpers } from "./ui-harness";

export type LoaderOptions = Parameters<typeof dataLoader.useDataLoader>[0];
type CommitInfo = Awaited<ReturnType<typeof repoDashboard.getCommitInfo>>;
type RepoDisplayConfig = ReturnType<typeof config.getRepoDisplayConfig>;
type ThemeState = ReturnType<typeof createThemeState>;

/** What the app finds: its settings, repositories, commits, a commit's details and Dashboard events. */
export interface MountAppOptions {
  repo?: string;
  config?: CodepulseConfig | ((path: string) => CodepulseConfig);
  warnings?: string[];
  displayConfig?: RepoDisplayConfig | ((path: string) => RepoDisplayConfig);
  knownRepos?: KnownRepoInfo[];
  writeResult?: boolean;
  /** Repositories codepulse has no settings for: switching to one opens the guided setup. */
  withoutSettings?: string[];
  commits?: Commit[];
  detail?: CommitDetail;
  events?: DashboardEvent[];
  commitInfo?: CommitInfo;
  startupMode?: StartupMode;
  themeState?: ThemeState;
  width?: number;
  height?: number;
  /** Called when the app starts its loader, after the commits are set: a test reads or changes the state there. */
  onLoader?: (options: LoaderOptions) => void;
  /** The graph read again (`:reload`, a changed Page size): nothing by default. */
  loadData?: () => Promise<void>;
  /** More spies, restored with the others when the app is disposed of. */
  extraSpies?: () => Array<{ mockRestore(): void }>;
}

/**
 * Opens the app with `opts` and returns its screen, its state and actions, the screen helpers and `dispose`, which a
 * test awaits at its end (it closes the screen and restores the spies).
 */
export async function mountApp(opts: MountAppOptions = {}) {
  const repo = resolve(opts.repo ?? "/repo/test");
  let app: { state: AppState; actions: AppActions; options: LoaderOptions } | undefined;
  const handleFetch = mock(async (_mode?: "fetch" | "pull") => {});
  const backfill = spyOn(configWrite, "backfillRepoConfig").mockImplementation(() => {});
  const write = spyOn(configWrite, "writeConfig").mockImplementation(() => opts.writeResult ?? true);
  const spies: Array<{ mockRestore(): void }> = [
    backfill,
    write,
    spyOn(config, "loadConfig").mockImplementation(path => ({
      config: typeof opts.config === "function" ? opts.config(resolve(path ?? "")) : (opts.config ?? {}),
      warnings: opts.warnings ?? [],
    })),
    spyOn(config, "getRepoDisplayConfig").mockImplementation(path =>
      typeof opts.displayConfig === "function" ? opts.displayConfig(path) : (opts.displayConfig ?? {}),
    ),
    spyOn(config, "resolveConfigInfo").mockImplementation(path => ({
      globalPath: "/made-up/config.json",
      globalExists: true,
      hasRepoOverrides: !(opts.withoutSettings ?? []).includes(resolve(path)),
      warnings: [],
    })),
    spyOn(config, "getKnownRepoInfos").mockReturnValue(opts.knownRepos ?? [{ path: repo }]),
    spyOn(detailLoader, "useDetailLoader").mockImplementation(() => {}),
    spyOn(CliRenderer.prototype, "setTerminalTitle").mockImplementation(() => {}),
    spyOn(dashboardLoad, "loadAppEvents").mockResolvedValue(
      (opts.events ?? []).map(event => ({ ...event, app: repo })),
    ),
    spyOn(repoDashboard, "getCommitInfo").mockResolvedValue(opts.commitInfo ?? null),
    spyOn(dataLoader, "useDataLoader").mockImplementation(options => {
      app = { state: options.state, actions: options.actions, options };
      options.actions.setRepoPath(repo);
      if (opts.commits) {
        options.actions.setCommits(opts.commits);
        options.actions.setGraphRows(buildGraph(opts.commits));
        options.actions.setCurrentBranch("main");
      }
      if (opts.detail) options.actions.setCommitDetail(opts.detail);
      options.actions.setLoading(false);
      opts.onLoader?.(options);
      return {
        loadData: opts.loadData ?? (async () => {}),
        loadMoreData: async () => {},
        readAhead: () => {},
        handleFetch,
      };
    }),
    ...(opts.extraSpies?.() ?? []),
  ];

  let setup: Awaited<ReturnType<typeof testRender>> | undefined;
  const dispose = async () => {
    await setup?.dispose();
    for (const spy of spies) spy.mockRestore();
  };
  try {
    const themeState = opts.themeState ?? createThemeState();
    setup = await testRender(
      () => (
        <AppContent
          repoPath={repo}
          startupMode={opts.startupMode ?? { kind: "graph" }}
          themeState={themeState}
          autoRefreshInterval={0}
          autoFetchInterval={0}
        />
      ),
      { width: opts.width ?? 200, height: opts.height ?? 40, kittyKeyboard: true, useMouse: true },
    );
    await setup.flush();
    if (!app && (opts.startupMode?.kind ?? "graph") === "graph") throw new Error("App fixture did not initialize");
    return {
      repo,
      setup,
      themeState,
      handleFetch,
      spies: { backfill, write },
      ...(app ?? ({} as { state: AppState; actions: AppActions; options: LoaderOptions })),
      ...screenHelpers(setup),
      dispose,
    };
  } catch (error) {
    await dispose();
    throw error;
  }
}
