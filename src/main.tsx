import { existsSync, statSync } from "node:fs";
import { render } from "@opentui/solid";
import packageJson from "../package.json";
import { closeProviderCaches } from "./adapters/cache/sha-sqlite-cache";
import { readCustomThemesFile } from "./adapters/settings/theme-file";
import { appendErrorLog, errorLogPath } from "./adapters/system/error-log";
import { parseArgs } from "./cli/parse-args";
import type { AppPorts } from "./core/app-ports";
import { addDebugEvent, redactDebugValue } from "./core/debug-events";
import type { GitPort } from "./core/git/port";
import type { WorkingTreeStatus } from "./core/git/status";
import type { Branch, Commit, TagInfo } from "./core/git/types";
import { gitProblem } from "./core/requirements";
import { mergeOptions, reportConfigWarnings } from "./core/settings/config";
import { portsFrom } from "./ports";
import { builtInProviders, modulesOf, type ProviderPlugin } from "./providers";
import App from "./tui/app/app";
import type { AppProps, StartupMode } from "./tui/app/app-types";
import { parseCustomThemes } from "./tui/context/custom-themes";

/** Startup mode determines which screen the app shows first. */
/**
 * Everything before the first frame: arguments, config, themes and which screen to show. The demo's headless player
 * (`bun run demo --play`) starts the app through this too, so it boots the way the real app does.
 */
export async function startupProps(
  argv: string[],
  ports: Partial<AppPorts> = {},
  plugins: readonly ProviderPlugin[] = builtInProviders,
): Promise<AppProps> {
  // The app gets these as props: nothing is registered for the process (only a test's preload does that).
  const all = portsFrom(ports, {}, plugins);
  const providerModules = modulesOf(plugins);
  const { settings, git, cacheStore, providers, system, dashboard } = all;
  const cli = parseArgs(argv, providerModules);
  // The cache's repositories unused for a long time go, then what an older codepulse wrote moves into the compact
  // layout: the app runs it once its first frame is drawn (a full pass over the cache took 44 ms on a cache of 56 MB,
  // all before anything showed), and the move a few entries at a time.
  const cleanupFailed = (error: unknown) => {
    const message = redactDebugValue(error instanceof Error ? error.message : String(error));
    addDebugEvent({ source: "error", status: "error", message: `Provider cache cleanup: ${message}` });
  };
  const cleanupCache = () => {
    try {
      cacheStore.cleanupInactive();
    } catch (error) {
      cleanupFailed(error);
    }
    cacheStore.tidy?.().catch(cleanupFailed);
  };
  const [repoRoot, version] = await Promise.all([git.getRepoRoot(cli.repoPath), git.gitVersion()]);
  const normalizedCli = {
    ...cli,
    repoPath: repoRoot ?? cli.repoPath,
  };

  const configInfo = settings.info(normalizedCli.repoPath);
  const { config, warnings } = settings.load(normalizedCli.repoPath);
  reportConfigWarnings(warnings);
  const opts = mergeOptions(normalizedCli, config);
  const customThemes = parseCustomThemes(readCustomThemesFile());

  let startupMode: StartupMode;

  const gitTrouble = gitProblem(version);
  if (gitTrouble) {
    // Fatal — can't do anything without git, or with one too old for what codepulse asks of it
    startupMode = { kind: "error", message: gitTrouble };
  } else if (!existsSync(opts.repoPath)) {
    // Path doesn't exist — show project selector with message
    startupMode = {
      kind: "selector",
      message: "Hmm, that directory doesn't exist",
      messagePath: opts.repoPath,
      knownRepos: settings.knownRepos(),
    };
  } else if (!statSync(opts.repoPath).isDirectory()) {
    // Path is a file, not a directory — show project selector with message
    startupMode = {
      kind: "selector",
      message: "That path is a file, not a directory",
      messagePath: opts.repoPath,
      knownRepos: settings.knownRepos(),
    };
  } else if (repoRoot === null && !(await git.isGitRepo(opts.repoPath))) {
    // Not a Git repository: the project selector, with a message
    startupMode = {
      kind: "selector",
      message: "Doesn't look like a Git repository",
      messagePath: opts.repoPath,
      knownRepos: settings.knownRepos(),
    };
  } else if (!configInfo.hasRepoOverrides) {
    // Git repo but not yet known — show welcome screen
    startupMode = { kind: "setup" };
  } else {
    // Git repo + known — start graph directly
    startupMode = { kind: "graph" };
  }
  // The graph's first reads start now, while the screen mounts: a repository, and its settings read.
  const appGit =
    startupMode.kind === "graph"
      ? readingEarly(git, opts.repoPath, { branch: opts.branch, all: opts.all, maxCount: opts.maxCount })
      : git;

  return {
    repoPath: opts.repoPath,
    branch: opts.branch,
    all: opts.all,
    maxCount: opts.maxCount,
    themeName: opts.themeName,
    customThemes,
    autoRefreshInterval: opts.autoRefreshInterval,
    autoFetchInterval: opts.autoFetchInterval,
    configInfo,
    settings,
    git: appGit,
    cacheStore,
    providers,
    system,
    dashboard,
    providerModules,
    startupMode,
    initialProviderSettings: config.providers,
    cleanupCache,
  };
}

/**
 * The graph's first reads, started before the screen mounts (git log ran only once it had, a fifth of the startup).
 * Each goes to the first call of its kind, if that asks the same of the same repository; any other call, and every
 * later one, reads anew, so none is served stale.
 */
export function readingEarly(
  git: GitPort,
  repoPath: string,
  log: { branch?: string; all: boolean; maxCount: number },
): GitPort {
  const early = new Map<string, Promise<unknown>>();
  const start = (name: string, read: Promise<unknown>) => {
    // One no load takes fails unseen; the one taken fails its load, as a read of its own would.
    read.catch(() => {});
    early.set(name, read);
  };
  start("getCommits", git.getCommits(repoPath, log));
  start("getBranches", git.getBranches(repoPath));
  start("getRemoteUrl", git.getRemoteUrl(repoPath));
  start("getTagDetails", git.getTagDetails(repoPath));
  start("getStashList", git.getStashList(repoPath));
  start("getWorkingTreeStatus", git.getWorkingTreeStatus(repoPath));
  const take = <T,>(name: string, same: boolean): Promise<T> | undefined => {
    const read = early.get(name);
    early.delete(name);
    return same ? (read as Promise<T> | undefined) : undefined;
  };
  return {
    ...git,
    getCommits: (path, options, signal) =>
      take<Commit[]>(
        "getCommits",
        path === repoPath &&
          options?.branch === log.branch &&
          options?.all === log.all &&
          options?.maxCount === log.maxCount &&
          !options?.skip,
      ) ?? git.getCommits(path, options, signal),
    getBranches: (path, signal) => take<Branch[]>("getBranches", path === repoPath) ?? git.getBranches(path, signal),
    getRemoteUrl: (path, signal) => take<string>("getRemoteUrl", path === repoPath) ?? git.getRemoteUrl(path, signal),
    getTagDetails: (path, signal) =>
      take<Map<string, TagInfo>>("getTagDetails", path === repoPath) ?? git.getTagDetails(path, signal),
    getStashList: (path, signal) => take<Commit[]>("getStashList", path === repoPath) ?? git.getStashList(path, signal),
    getWorkingTreeStatus: (path, signal) =>
      take<WorkingTreeStatus | null>("getWorkingTreeStatus", path === repoPath) ??
      git.getWorkingTreeStatus(path, signal),
  };
}

/**
 * An error nothing caught (in a handler, a timer, a promise): OpenTUI keeps the app running and shows it in its
 * console. It also goes to Debug, and its details to the error log, so it is still there after codepulse ends.
 */
export function recordUnexpectedError(error: unknown, path = errorLogPath()): void {
  const message = redactDebugValue(error instanceof Error ? error.message : String(error));
  addDebugEvent({
    source: "error",
    status: "error",
    message: `Unexpected error: ${message}. Its details are in ${path}.`,
  });
  appendErrorLog(error, { version: packageJson.version, path });
}

export async function main() {
  process.once("exit", () => closeProviderCaches());
  process.on("uncaughtException", error => recordUnexpectedError(error));
  process.on("unhandledRejection", reason => recordUnexpectedError(reason));
  const props = await startupProps(process.argv);
  await render(() => <App {...props} />, {
    exitOnCtrlC: true,
    useMouse: true,
    enableMouseMovement: true,
    targetFps: 60,
  });
}
