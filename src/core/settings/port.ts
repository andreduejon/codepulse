import type { CodepulseConfig, ConfigInfo, KnownRepoInfo } from "./config";

export interface SettingsPort {
  load: (repoPath: string) => { config: CodepulseConfig; warnings: string[] };
  loadMany: (repoPaths: readonly string[]) => Map<string, CodepulseConfig>;
  info: (repoPath: string) => ConfigInfo;
  display: (repoPath: string) => Pick<CodepulseConfig, "group" | "appName">;
  knownRepos: () => KnownRepoInfo[];
  write: (config: CodepulseConfig, repoPath: string) => boolean;
  backfill: (repoPath: string) => void;
  remove: (repoPath: string) => boolean;
}
