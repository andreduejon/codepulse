import type { CacheStorePort } from "../../core/cache-store";
import type { DashboardReader } from "../../core/dashboard/load";
import type { GitPort } from "../../core/git/port";
import type { Branch, Commit, GraphRow, TagInfo } from "../../core/git/types";
import type { ProviderView } from "../../core/provider-model";
import type { ProviderSet } from "../../core/provider-set";
import type { CodepulseConfig, ConfigInfo, KnownRepoInfo } from "../../core/settings/config";
import type { SettingsPort } from "../../core/settings/port";
import type { SystemPort } from "../../core/system";
import type { CustomTheme, createThemeState } from "../context/theme";
import type { AnyProviderModule } from "../providers/module";

export interface AppProps {
  repoPath: string;
  branch?: string;
  all?: boolean;
  maxCount?: number;
  themeName?: string;
  customThemes?: readonly CustomTheme[];
  autoRefreshInterval?: number;
  autoFetchInterval?: number;
  configInfo?: ConfigInfo;
  settings?: SettingsPort;
  git?: GitPort;
  /** The providers' cache: the SQLite cache unless the caller gives another. */
  cacheStore?: CacheStorePort;
  providers?: ProviderSet;
  providerModules?: readonly AnyProviderModule[];
  system?: SystemPort;
  dashboard?: DashboardReader;
  startupMode: StartupMode;
  initialProviderSettings?: CodepulseConfig["providers"];
  cleanupCache?: () => void;
  cleanupDelayMs?: number;
}

export interface AppContentProps extends AppProps {
  themeState: ReturnType<typeof createThemeState>;
}

export interface RepoSessionSnapshot {
  commits: Commit[];
  graphRows: GraphRow[];
  branches: Branch[];
  currentBranch: string;
  repoPath: string;
  remoteUrl: string;
  tagDetails: Map<string, TagInfo>;
  stashByParent: Map<string, Commit[]>;
  cursorIndex: number;
  scrollTargetIndex: number;
  maxGraphColumns: number;
  hasMore: boolean;
  lastFetchTime: Date | null;
  activeProviderView: ProviderView;
  graphScrollTop: number;
}

export type StartupMode =
  | { kind: "graph" }
  | { kind: "setup" }
  | { kind: "selector"; message?: string; messagePath?: string; knownRepos: KnownRepoInfo[] }
  | { kind: "error"; message: string };
