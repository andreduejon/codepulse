import type { DashboardEvent } from "./dashboard/events";
import type { ProviderSettingsDefinition, SettingsSection } from "./settings/provider-section";

export type ProviderCategory = "source" | "ci" | "runtime" | "scan-quality";

export interface ProviderTab {
  id: string;
  label: string;
}

export interface ProviderDefinition<Adapters = unknown, Settings extends SettingsSection = SettingsSection> {
  id: string;
  key: string;
  displayName: string;
  detailLabel?: string;
  category: ProviderCategory;
  moreTabs?: readonly ProviderTab[];
  workingTree?: boolean;
  /**
   * Its messages (core/<provider>/banner.ts, made with banners()): carrying them here loads them with the provider, so
   * the app knows them as messages to show as they are whenever the provider is in its set.
   */
  messages?: Readonly<Record<string, unknown>>;
  settings: ProviderSettingsDefinition<Settings>;
  storedEvents?(adapters: Adapters, app: string, settings?: Partial<Settings>): Promise<DashboardEvent[]>;
  /**
   * Never set: it only carries the adapters' type, so the set hands a provider's adapters back typed
   * (`providers.adapters(githubProvider)`).
   */
  adapterType?(adapters: Adapters): void;
}

export interface ProviderEntry {
  definition: ProviderDefinition<unknown, SettingsSection>;
  adapters: unknown;
}

export function providerEntry<Adapters, Settings extends SettingsSection>(
  definition: ProviderDefinition<Adapters, Settings>,
  adapters: Adapters,
): ProviderEntry {
  return { definition: definition as unknown as ProviderDefinition<unknown, SettingsSection>, adapters };
}

const OWN_VIEWS = { dashboard: "Dashboard", git: "Git" } as const;

export interface ProviderSet {
  readonly definitions: readonly ProviderDefinition[];
  views: () => readonly string[];
  get: (id: string) => ProviderDefinition | undefined;
  byKey: (key: string) => ProviderDefinition | undefined;
  displayName: (view: string) => string;
  detailTab: (view: string) => ProviderTab | null;
  tabsOf: (view: string) => readonly ProviderTab[];
  providerOfTab: (tab: string) => ProviderDefinition | undefined;
  isProvider: (view: string) => boolean;
  hasWorkingTree: (view: string) => boolean;
  storedEvents: (
    sectionOf?: (app: string, key: string) => unknown,
  ) => readonly ((app: string) => Promise<DashboardEvent[]>)[];
  adapters: <Adapters, Settings extends SettingsSection>(
    definition: ProviderDefinition<Adapters, Settings>,
  ) => Adapters;
}

const GIT_TABS = ["files", "info", "stashes", "staged", "unstaged", "untracked"];

export function createProviderSet(entries: readonly ProviderEntry[]): ProviderSet {
  const byId = new Map<string, ProviderEntry>();
  const byKey = new Map<string, ProviderDefinition>();
  const tabs = new Set(GIT_TABS);
  for (const entry of entries) {
    const { id, key, moreTabs = [] } = entry.definition;
    if (id in OWN_VIEWS || byId.has(id)) throw new Error(`Provider "${id}" is registered twice`);
    if (key in OWN_VIEWS) throw new Error(`Provider settings key "${key}" is reserved`);
    if (byKey.has(key)) throw new Error(`Provider settings key "${key}" is registered twice`);
    for (const tab of [id, ...moreTabs.map(added => added.id)]) {
      if (tabs.has(tab)) throw new Error(`Detail tab "${tab}" is used twice`);
      tabs.add(tab);
    }
    byId.set(id, entry);
    byKey.set(key, entry.definition);
  }
  const definitions = entries.map(entry => entry.definition);
  const views = [...Object.keys(OWN_VIEWS), ...definitions.map(definition => definition.id)];
  const get = (id: string) => byId.get(id)?.definition;
  const detailTab = (view: string): ProviderTab | null => {
    const definition = get(view);
    return definition ? { id: definition.id, label: definition.detailLabel ?? definition.displayName } : null;
  };
  return {
    definitions,
    views: () => views,
    get,
    byKey: key => byKey.get(key),
    displayName: view => (OWN_VIEWS as Record<string, string>)[view] ?? get(view)?.displayName ?? view,
    detailTab,
    tabsOf: view => {
      const own = detailTab(view);
      return own ? [own, ...(get(view)?.moreTabs ?? [])] : [];
    },
    isProvider: view => byId.has(view),
    hasWorkingTree: view => get(view)?.workingTree === true,
    storedEvents: sectionOf =>
      entries.flatMap(({ definition, adapters }) =>
        definition.storedEvents
          ? [
              (app: string) =>
                definition.storedEvents?.(
                  adapters,
                  app,
                  sectionOf?.(app, definition.key) as Partial<SettingsSection> | undefined,
                ) ?? Promise.resolve([]),
            ]
          : [],
      ),
    providerOfTab: tab =>
      get(tab) ?? definitions.find(definition => definition.moreTabs?.some(added => added.id === tab)),
    adapters: <Adapters, Settings extends SettingsSection>(definition: ProviderDefinition<Adapters, Settings>) => {
      const entry = byId.get(definition.id);
      if (!entry) throw new Error(`Provider "${definition.id}" is not registered`);
      // The adapters were built for the registered definition: another one with the same id may expect others.
      if ((entry.definition as unknown) !== definition)
        throw new Error(`Provider "${definition.id}" is registered with another definition`);
      return entry.adapters as Adapters;
    },
  };
}
