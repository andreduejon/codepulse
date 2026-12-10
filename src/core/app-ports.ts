import type { CacheStorePort } from "./cache-store";
import type { DashboardReader } from "./dashboard/load";
import type { GitPort } from "./git/port";
import type { ProviderSet } from "./provider-set";
import type { SettingsPort } from "./settings/port";
import type { SystemPort } from "./system";

export interface AppPorts {
  settings: SettingsPort;
  git: GitPort;
  cacheStore: CacheStorePort;
  providers: ProviderSet;
  system: SystemPort;
  dashboard: DashboardReader;
}
