/** What a provider's text row offers in its list: what the other repositories use, and what its server has. */
import type { ProviderSet } from "../../core/provider-set";
import { type CodepulseConfig, type KnownRepoInfo, providerSettings } from "../../core/settings/config";
import type { SettingsSection } from "../../core/settings/provider-section";
import {
  repositoryName,
  type Suggestion,
  type SuggestionLookup,
  sharedValueSuggestions,
} from "../../core/settings/suggestions";
import type { AnyProviderModule } from "../providers/module";
import { isSameRepo } from "../utils/group-repos";

/** The other repositories and their settings, as the file has them. */
export interface OtherRepos {
  list: readonly KnownRepoInfo[];
  configs: ReadonlyMap<string, CodepulseConfig>;
}

/** The repository a field's list is for, as its form has it now, and the others: read only when a list needs them. */
export interface FieldRepo {
  path: string;
  remoteUrl: string;
  group: string;
  appName?: string;
  others: () => OtherRepos;
}

/**
 * What the other repositories (`others`, with their settings) have for a module's row, by its label, those of `group`
 * first: none for a row its setup doesn't suggest.
 */
export function sharedSuggestions(
  module: AnyProviderModule,
  label: string,
  others: OtherRepos,
  repoPath: string,
  group: string,
): Suggestion[] {
  const suggest = module.setup?.suggest?.[label];
  const shown = module.setup?.labels?.[label];
  const shared = suggest
    ? sharedValueSuggestions(
        others.list,
        repoPath,
        repo => suggest(providerSettings(others.configs.get(repo.path) ?? {}, module.definition) ?? {}),
        group,
        isSameRepo,
      )
    : [];
  return shown ? shared.map(suggestion => ({ ...suggestion, label: shown(suggestion.value) })) : shared;
}

/**
 * What a module's row, by its label, reads from its server for these settings and this repository, its answer kept by
 * the app (`providers.lookups`) until Reload: none if it can't ask.
 */
export function lookupOf(
  module: AnyProviderModule,
  providers: ProviderSet,
  label: string,
  settings: SettingsSection,
  repo: FieldRepo,
): SuggestionLookup | undefined {
  const { definition } = module;
  const lookup = module.lookups?.[label]?.({
    settings,
    adapters: providers.adapters(definition),
    repo: {
      path: repo.path,
      remoteUrl: repo.remoteUrl,
      group: repo.group,
      name: repositoryName(repo.path, repo.appName),
    },
    others: () => {
      const { list, configs } = repo.others();
      return list
        .filter(other => !isSameRepo(other.path, repo.path))
        .map(other => ({
          ...definition.settings.defaults,
          ...providerSettings(configs.get(other.path) ?? {}, definition),
        }));
    },
    keep: providers.lookups.keep,
  });
  return lookup && { ...lookup, load: signal => providers.lookups.load(lookup, signal) };
}
