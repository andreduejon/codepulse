import type { CacheLocation } from "./adapters/cache/sha-sqlite-cache";
import { githubAdapters } from "./adapters/github/adapters";
import { jenkinsAdapters } from "./adapters/jenkins/adapters";
import { openShiftAdapters } from "./adapters/openshift/adapters";
import { snykAdapters } from "./adapters/snyk/adapters";
import { sonarAdapters } from "./adapters/sonar/adapters";
import { createProviderSet, type ProviderDefinition, type ProviderSet, providerEntry } from "./core/provider-set";
import type { SettingsSection } from "./core/settings/provider-section";
import { githubModule } from "./tui/providers/github-actions/module";
import { jenkinsModule } from "./tui/providers/jenkins/module";
import type { AnyProviderModule, ProviderModule } from "./tui/providers/module";
import { openShiftModule } from "./tui/providers/openshift/module";
import { snykModule } from "./tui/providers/snyk/module";
import { sonarModule } from "./tui/providers/sonar/module";

export interface CacheOptions {
  cacheRoot?: string;
  registry?: CacheLocation["registry"];
}

export interface ProviderPlugin {
  definition: ProviderDefinition;
  build: (caches: CacheOptions) => ReturnType<typeof providerEntry>;
  module: AnyProviderModule;
}

export function providerPlugin<Adapters, Settings extends SettingsSection, Instance, DetailSource>(
  module: ProviderModule<Adapters, Settings, Instance, DetailSource>,
  adapters: (caches: CacheOptions) => Adapters,
): ProviderPlugin {
  return {
    definition: module.definition,
    build: caches => providerEntry(module.definition, adapters(caches)),
    module: module as unknown as AnyProviderModule,
  };
}

export const builtInProviders: readonly ProviderPlugin[] = [
  providerPlugin(githubModule, ({ cacheRoot, registry }) => githubAdapters(cacheRoot, registry)),
  providerPlugin(jenkinsModule, ({ cacheRoot, registry }) => jenkinsAdapters(cacheRoot, registry)),
  providerPlugin(openShiftModule, ({ cacheRoot, registry }) => openShiftAdapters(cacheRoot, registry)),
  providerPlugin(snykModule, ({ cacheRoot, registry }) => snykAdapters(cacheRoot, registry)),
  providerPlugin(sonarModule, ({ cacheRoot, registry }) => sonarAdapters(cacheRoot, registry)),
];

export const modulesOf = (plugins: readonly ProviderPlugin[]): readonly AnyProviderModule[] =>
  plugins.map(plugin => plugin.module);

export function providerSetOf(plugins: readonly ProviderPlugin[], caches: CacheOptions = {}): ProviderSet {
  return createProviderSet(plugins.map(plugin => plugin.build(caches)));
}
