import type { JSX } from "solid-js";
import type { AnyProviderModule } from "./module";
import type { DetailEntryContext, ProviderDetailSource } from "./shared/detail-entry";
import type { LegendItem } from "./shared/detail-legend";

export interface ProviderDetails {
  tabs: () => readonly string[];
  render: (tab: string, context: DetailEntryContext) => JSX.Element | null;
  legend: (tab: string, sha: string) => readonly LegendItem[] | null;
  source: (view: string) => ProviderDetailSource<unknown> | undefined;
  label: (tab: string, sha: string) => string | null | undefined;
}

export const NO_PROVIDER_DETAILS: ProviderDetails = {
  tabs: () => [],
  render: () => null,
  legend: () => null,
  source: () => undefined,
  label: () => undefined,
};

export function providerDetails(
  modules: readonly AnyProviderModule[],
  sources: Readonly<Record<string, unknown>>,
): ProviderDetails {
  const find = (tab: string) => {
    const module = modules.find(candidate => Object.hasOwn(candidate.detailEntries, tab));
    const source = module && sources[module.definition.id];
    return module && source !== undefined ? { entry: module.detailEntries[tab], source } : null;
  };
  return {
    tabs: () => modules.flatMap(module => Object.keys(module.detailEntries)),
    render: (tab, context) => {
      const found = find(tab);
      return found?.entry ? found.entry.render(found.source, context) : null;
    },
    legend: (tab, sha) => {
      const found = find(tab);
      return found?.entry ? found.entry.legend(found.source, sha) : null;
    },
    source: view => sources[view] as ProviderDetailSource<unknown> | undefined,
    label: (tab, sha) => {
      const found = find(tab);
      return found?.entry ? found.entry.label(found.source, sha) : undefined;
    },
  };
}
