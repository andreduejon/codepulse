import type { Accessor, Component, JSX } from "solid-js";
import type { DashboardEvent } from "../../core/dashboard/events";
import type { GraphBadge } from "../../core/provider-model";
import type { ProviderDefinition, ProviderSet } from "../../core/provider-set";
import type { Requirement } from "../../core/requirements";
import type { SettingsSection } from "../../core/settings/provider-section";
import type { TabNotice } from "../app/app-tab-notice";
import type { RepoSettings } from "../app/repo-settings";
import type { HoverTipContent } from "../components/hover-tip";
import type { AppActions, AppState } from "../context/state";
import type { Theme } from "../context/theme";
import type { MergePreview } from "../graph/merge-preview";
import type { SettingItem } from "../hooks/menu-items-types";
import type { HelpRow } from "../keybinds";
import type { GraphColumnWidths } from "./graph-column-widths";
import type { DetailEntry } from "./shared/detail-entry";
import type { EventMark, LegendItem } from "./shared/detail-legend";
import type { JobLogTarget } from "./shared/job-log-dialog";
import type { TokenChecks } from "./shared/menu-rows";

export interface ProviderSetup<Settings extends SettingsSection> {
  shows: string;
  needs?: string;
  sections: readonly { header: string; rows: readonly string[]; optional?: boolean }[];
  explanations: Readonly<Record<string, string>>;
  /**
   * What other repositories have for a row, by its label: offered in its list, what this repository's group uses first.
   * A list's new entry (New job) is offered their entries to pick one at a time: Copy from never takes them.
   */
  suggest?: Readonly<Record<string, (other: Partial<Settings>) => string | readonly string[] | undefined>>;
}

export interface ProviderContext<Adapters, Settings extends SettingsSection> {
  state: AppState;
  actions: AppActions;
  settings: Accessor<Settings>;
  repoSettings: RepoSettings;
  suspended: Accessor<boolean>;
  onOpenJobLog: (target: JobLogTarget | null) => void;
  onOpenDialog: (render: (close: () => void) => JSX.Element) => void;
  adapters: Adapters;
}

export interface ProviderGraphColumns {
  widths: (badges: ReadonlyMap<string, GraphBadge>) => GraphColumnWidths;
  Headers: Component<GraphColumnWidths & { color: string }>;
  Cells: Component<{
    sha: string;
    badge: GraphBadge | undefined;
    uncommitted: boolean;
    active: boolean;
    dimmed: boolean;
    widths: GraphColumnWidths;
    opens: () => ColumnOpens;
  }>;
  /**
   * Names it adds after a commit's refs, in its colour (OpenShift: the namespaces that run it; GitHub: the pull
   * requests whose branch points at it), muted ones dimmed (a draft). A `whole` one is never shortened (`PR #12345`:
   * a cut number reads as another): when it does not fit, it goes into `+N`.
   */
  refs?: (sha: string, badge: GraphBadge | undefined) => readonly ProviderRef[];
  opens?: (sha: string, badge: GraphBadge | undefined) => ColumnOpens;
  unseen?: (shown: ReadonlySet<string>, badges: ReadonlyMap<string, GraphBadge>) => string | null;
}

export type ColumnOpens = readonly [first: string | undefined, second: string | undefined];

export interface ProviderRef {
  name: string;
  muted?: boolean;
  whole?: boolean;
  /**
   * What it stands for, under the mouse: the badge, then `into ◀ from` as branch badges (a pull request's target and
   * its branch, in their lanes' colors); below, its state in its tab legend's word and its title (`merged · Retry…`).
   */
  about?: { title: string; from?: string; into?: string; state?: string };
  preview?: MergePreview;
  open?: RefOpens;
}

export interface RefOpens {
  tab: string;
  entry?: string;
}

export interface ProviderMessage {
  message: string;
  dismiss: () => void;
}

export interface StartedProvider<Instance, DetailSource> {
  instance: Instance;
  getCommitData: (sha: string) => unknown;
  invalidate: () => void;
  refresh?: () => Promise<void>;
  heldEvents?: (app: string) => DashboardEvent[];
  detailSource: DetailSource;
  graphColumns?: ProviderGraphColumns;
  backgroundError?: Accessor<ProviderMessage | null>;
  tabNotice?: (sha: string, tab: string) => TabNotice | null;
  onDashboardSelect?: (event: DashboardEvent) => void;
  staleEventTip?: (event: DashboardEvent, now: number) => HoverTipContent | null;
}

export interface ProviderMenuContext<Settings extends SettingsSection> {
  settings: Settings;
  update: (next: Settings) => void;
  lastRefresh: () => string;
  tokens: TokenChecks;
  state: AppState;
}

export interface ProviderModule<Adapters, Settings extends SettingsSection, Instance, DetailSource> {
  definition: ProviderDefinition<Adapters, Settings>;
  start: (context: ProviderContext<Adapters, Settings>) => StartedProvider<Instance, DetailSource>;
  colors: (theme: Theme) => { bg?: string; fg?: string };
  menuItems: (menu: ProviderMenuContext<Settings>) => SettingItem[];
  requirements?: (files: readonly string[], adapters: Adapters) => Requirement[];
  detailEntries: Readonly<Record<string, DetailEntry<DetailSource>>>;
  setup?: ProviderSetup<Settings>;
  help?: readonly HelpRow[];
  legend: readonly LegendItem[];
  eventMark?: (event: DashboardEvent) => EventMark | null;
}

export type AnyProviderModule = ProviderModule<unknown, SettingsSection, unknown, unknown>;

export function providerModule<Adapters, Settings extends SettingsSection, Instance, DetailSource>(
  module: ProviderModule<Adapters, Settings, Instance, DetailSource>,
): ProviderModule<Adapters, Settings, Instance, DetailSource> {
  return module;
}

export function modulesFor(providers: ProviderSet, modules: readonly AnyProviderModule[]): AnyProviderModule[] {
  const byId = new Map<string, AnyProviderModule>();
  for (const module of modules) {
    const { id } = module.definition;
    if (byId.has(id)) throw new Error(`Provider "${id}" has two modules`);
    const registered = providers.get(id);
    if (!registered) throw new Error(`Provider "${id}" has a module but is not in the app's provider set`);
    if (registered !== module.definition) throw new Error(`Provider "${id}" has a module for another definition`);
    const tabs = new Set(providers.tabsOf(id).map(tab => tab.id));
    for (const tab of Object.keys(module.detailEntries))
      if (!tabs.has(tab)) throw new Error(`Provider "${id}" renders a detail tab it doesn't have: "${tab}"`);
    // A tab it has but doesn't render would show nothing.
    for (const tab of tabs)
      if (!Object.hasOwn(module.detailEntries, tab))
        throw new Error(`Provider "${id}" has no renderer for its detail tab "${tab}"`);
    byId.set(id, module);
  }
  return providers.definitions.map(definition => {
    const module = byId.get(definition.id);
    if (!module) throw new Error(`Provider "${definition.id}" has no module`);
    return module;
  });
}

export function startModule(
  module: AnyProviderModule,
  context: Omit<ProviderContext<unknown, SettingsSection>, "adapters" | "settings"> & { providers: ProviderSet },
): StartedProvider<unknown, unknown> {
  const { providers, ...rest } = context;
  return module.start({
    ...rest,
    adapters: providers.adapters(module.definition),
    settings: context.repoSettings.of(module.definition),
  });
}
