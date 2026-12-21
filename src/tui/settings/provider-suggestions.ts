/** What a provider's text row offers in its list: what the other repositories use, and what its server has. */
import type { ProviderSet } from "../../core/provider-set";
import { type CodepulseConfig, type KnownRepoInfo, providerSettings } from "../../core/settings/config";
import type { SettingsSection } from "../../core/settings/provider-section";
import { type Suggestion, type SuggestionLookup, sharedValueSuggestions } from "../../core/settings/suggestions";
import type { AnyProviderModule, LookupContext } from "../providers/module";

/**
 * What the other repositories (`others`, with their settings) have for a module's row, by its label, those of `group`
 * first: none for a row its setup doesn't suggest.
 */
export function sharedSuggestions(
  module: AnyProviderModule,
  label: string,
  others: { list: readonly KnownRepoInfo[]; configs: ReadonlyMap<string, CodepulseConfig> },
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
      )
    : [];
  return shown ? shared.map(suggestion => ({ ...suggestion, label: shown(suggestion.value) })) : shared;
}

/** What a module's row, by its label, reads from its server for these settings and this repository: none if it can't ask. */
export const lookupOf = (
  module: AnyProviderModule,
  providers: ProviderSet,
  label: string,
  context: Omit<LookupContext<unknown, SettingsSection>, "adapters">,
): SuggestionLookup | undefined =>
  module.lookups?.({ ...context, adapters: providers.adapters(module.definition) })[label];
