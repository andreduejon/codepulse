/**
 * The contract every provider meets in the terminal: a module the provider host starts for the open repository, with
 * everything the rest of the app shows of it (its colors, its Menu rows, its detail tabs, its graph columns, its
 * Dashboard legend). The root lists the modules once (src/providers.ts); no other file names a provider. Its
 * definition in core holds its names and settings; the adapters it runs on come from the app's provider set.
 */

import type { Accessor, Component, JSX } from "solid-js";
import type { DashboardEvent } from "../../core/dashboard/events";
import type { GraphBadge } from "../../core/provider-model";
import type { ProviderDefinition, ProviderSet } from "../../core/provider-set";
import type { Requirement } from "../../core/requirements";
import type { KeepAnswer } from "../../core/settings/lookup";
import { type SettingsSection, tokenVariableOf } from "../../core/settings/provider-section";
import type { LookupRepo, SuggestionLookup } from "../../core/settings/suggestions";
import type { EventMark, LegendItem } from "../components/detail-legend";
import type { HoverTipContent } from "../components/hover-tip";
import type { AppActions, AppState } from "../context/state";
import type { Theme } from "../context/theme";
import type { GraphColumnWidths } from "../graph/column-budget";
import type { MergePreview } from "../graph/merge-preview";
import type { SettingItem } from "../hooks/menu-items-types";
import type { HelpRow } from "../keybinds";
import { listLabels } from "../settings/list-labels";
import type { RepoSettings } from "../types/repo-settings";
import type { TabNotice } from "../types/tab-notice";
import type { DetailEntry } from "./shared/detail-entry";
import type { JobLogTarget } from "./shared/job-log-dialog";
import type { TokenChecks } from "./shared/menu-rows";

/** A section of a provider's setup step: a header and the labels of its rows. */
export interface SetupSectionSpec {
  header: string;
  rows: readonly string[];
  optional?: boolean;
  /** Its list: what one entry is, in lower case (`job`). */
  list?: { noun: string };
}

/** A setup section holding a list: its adder and its entries first, then `more` rows. */
export const listSection = (
  header: string,
  noun: string,
  options: { more?: readonly string[]; optional?: boolean } = {},
): SetupSectionSpec => {
  const { adder, entry } = listLabels(noun);
  return {
    header,
    rows: [adder, entry, ...(options.more ?? [])],
    list: { noun },
    ...(options.optional ? { optional: true } : {}),
  };
};

/**
 * Its step in the guided setup: which of its Menu rows the step shows, by their label, a section at a time. The step
 * builds them with `menuItems` on a draft of its settings, so they read and change as the Menu's do.
 */
export interface ProviderSetup<Settings extends SettingsSection> {
  /** What it shows next to each commit (workflow runs, builds): its Enabled says it. */
  shows: string;
  /** What it needs before it shows anything (`a username, a token and a job`): its step says it while it is off. */
  needs?: string;
  /**
   * The rows its step shows, a section at a time, what it needs first (signing in, its server, its list), each section's
   * rows in the Menu's order. A header names its rows' list in the Summary's changes (Jobs). A section with a `list`
   * (`listSection`) names what its entries are (`job`): its rows `New job`, which adds one and names what is still
   * needed while the list is empty (`a job`), with ✗ as the badge has, and `Job #`, each entry (`Job #1`, `Job #2`…).
   * `optional`: a list that may stay empty (Snyk's branches), which the Summary doesn't ask for.
   */
  sections: readonly SetupSectionSpec[];
  /** What each row is for, by its label: the setup's banner and the Menu's tooltip say it. */
  explanations: Readonly<Record<string, string>>;
  /**
   * What other repositories have for a row, by its label: offered in its list, what this repository's group uses first.
   * A list's new entry (New job) is offered their entries to pick one at a time: Copy from never takes them.
   */
  suggest?: Readonly<Record<string, (other: Partial<Settings>) => string | readonly string[] | undefined>>;
  /** What a row's list shows for those values, by its label, when shorter: a job's path for its address. */
  labels?: Readonly<Record<string, (value: string) => string>>;
}

/** What a provider's lookups get: its settings as the field's form has them now, its adapters, the repository. */
export interface LookupContext<Adapters, Settings extends SettingsSection> {
  settings: Settings;
  adapters: Adapters;
  repo: LookupRepo;
  /** The other repositories' settings, read from the file when called: Jenkins' server while this one has no job. */
  others: () => readonly Settings[];
  /** Keeps what its server answered until Reload, for every repository: Jenkins' jobs, each ranking them its own way. */
  keep: KeepAnswer;
}

/** What a provider gets when it starts. Called during the root's setup: state and actions come as values. */
export interface ProviderContext<Adapters, Settings extends SettingsSection> {
  state: AppState;
  actions: AppActions;
  /** Its settings, its defaults filled in; they change when the Menu changes them or another repository opens. */
  settings: Accessor<Settings>;
  /** Every provider's settings and the repository's. */
  repoSettings: RepoSettings;
  /** The cache screen is open: providers pause and touch no cache. */
  suspended: Accessor<boolean>;
  /** Opens the log viewer on a job, a build's stage or a failed test. */
  onOpenJobLog: (target: JobLogTarget | null) => void;
  /** Opens one of its own dialogs (OpenShift's resource) over the app; it calls `close` to go back. */
  onOpenDialog: (render: (close: () => void) => JSX.Element) => void;
  /** Its API, cache and token: the root's (src/ports.ts). */
  adapters: Adapters;
  /**
   * The variables every provider reads its token from, as this repository's settings name them: what a tool it runs
   * (Snyk's build) must not be handed.
   */
  tokenVariables?: Accessor<readonly string[]>;
}

/** A provider's two columns in the graph, in place of Author and Date. */
export interface ProviderGraphColumns {
  /** How wide the two columns are for these badges: wide enough for the widest. */
  widths: (badges: ReadonlyMap<string, GraphBadge>) => GraphColumnWidths;
  /** Its column headers, in the color the graph's header has now (focused, hovered or not). */
  Headers: Component<GraphColumnWidths & { color: string }>;
  /**
   * A commit's two cells. `opens` is what a click on each opens, from `opens` below: the one source for what the click
   * does and for the cell showing it (lighter under the mouse, its tooltip naming the tab). Read it only on hover.
   */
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
  /**
   * The tab a click on each of its two columns opens for this commit: none where the column is empty (`·······`) or
   * says when (a date), where the click only selects the row, as elsewhere on it. A column that opens one draws
   * chips that show it (`StatusChips`' `opens`).
   */
  opens?: (sha: string, badge: GraphBadge | undefined) => ColumnOpens;
  /** A line at the end of the graph about what it holds for commits the graph doesn't show. */
  unseen?: (shown: ReadonlySet<string>, badges: ReadonlyMap<string, GraphBadge>) => string | null;
  /**
   * Its line in the tooltip of a commit's node, every provider's in every view: the badges its columns show for the
   * commit, as they show them, then its second column's words (`2h ago`, a stale scan's in the warning colour). Words
   * alone when it has nothing for the commit (`no runs`).
   */
  overview: (sha: string, badge: GraphBadge | undefined, theme: Theme) => readonly OverviewPart[];
  /**
   * Whether the overview says the provider's state for a commit it has nothing for (`fetching…`, `failed`,
   * `unavailable`) in place of its words (`no runs`). False: only `unavailable` (it can't run at all), its own words
   * saying the rest (Snyk's `scanning…` and `not scanned`, as its status is about the commit it scans, not this one).
   */
  overviewStatus?: boolean;
}

/** A part of a provider's line in a node's tooltip: a badge in its colours, or words (muted unless coloured). */
export type OverviewPart = { name: string; color: string; fg: string } | { text: string; color?: string };

/** The tab a click on each of a provider's two graph columns opens for a commit, or none. */
export type ColumnOpens = readonly [first: string | undefined, second: string | undefined];

/** A name a provider adds after a commit's refs in the graph (`refs`). */
export interface ProviderRef {
  name: string;
  muted?: boolean;
  whole?: boolean;
  /**
   * What it stands for, under the mouse: the badge, then `into ◀ from` as branch badges (a pull request's target and
   * its branch, in their lanes' colors); below, its state in its tab legend's word and its title (`merged · Retry…`).
   */
  about?: { title: string; from?: string; into?: string; state?: string };
  /** The merge the graph previews while the mouse is on it (a pull request's). */
  preview?: MergePreview;
  /** Where a click on it goes: the commit's details on this tab, the cursor on this entry (a pull request's). */
  open?: RefOpens;
}

/**
 * A tab of a commit's details and the entry in it the cursor starts on, as a Dashboard event's jump names them; with no
 * entry, the cursor starts on the tab's first row.
 */
export interface RefOpens {
  tab: string;
  entry?: string;
}

/** What one of its messages says: a failure in the background, or a notice on its tab. */
export interface ProviderMessage {
  message: string;
  dismiss: () => void;
}

/** A started provider, as the host and the rest of the app reach it. */
export interface StartedProvider<Instance, DetailSource> {
  /** The provider itself, for what only it does. */
  instance: Instance;
  /** Its data for a commit, for the graph's badges' details and the detail tabs. */
  getCommitData: (sha: string) => unknown;
  /** Starts over: another repository, or its cache was removed. */
  invalidate: () => void;
  /** Fetches again, as its Reload does; a provider without a list to fetch (Snyk) has none. */
  refresh?: () => Promise<void>;
  /** codepulse reloaded (`r`, `:reload`): what it does then on its own, whichever view is open (Snyk's stale rescans). */
  onReload?: () => void;
  /** The open app's events it holds now (a running build is only here, not in a cache). */
  heldEvents?: (app: string) => DashboardEvent[];
  /** What its detail tabs read, and where the tabs' rows open. */
  detailSource: DetailSource;
  /** Its columns in the graph; a CI provider's pass and fail counts and last run when it has none of its own. */
  graphColumns?: ProviderGraphColumns;
  /** A failure of work it does on its own (Snyk's scans), shown in every view until dismissed. */
  backgroundError?: Accessor<ProviderMessage | null>;
  /** A notice under its detail tab for a commit (Snyk: what a partial scan left out). */
  tabNotice?: (sha: string, tab: string) => TabNotice | null;
  /** The Dashboard selected one of its events: it can read what the event's tab will show. */
  onDashboardSelect?: (event: DashboardEvent) => void;
  /**
   * An event too old to trust as it reads (a stale Snyk scan): what its time says under the mouse, drawn in the warning
   * colour. Null for one that isn't.
   */
  staleEventTip?: (event: DashboardEvent, now: number) => HoverTipContent | null;
}

/** What its rows in Menu → Providers get. */
export interface ProviderMenuContext<Settings extends SettingsSection> {
  settings: Settings;
  /** Changes its settings and saves them. */
  update: (next: Settings) => void;
  /** When it last fetched or scanned, as its rows show it. */
  lastRefresh: () => string;
  /** The app's tokens (the system port's): whether one is set up, and why a command gave none. */
  tokens: TokenChecks;
  state: AppState;
}

export interface ProviderModule<Adapters, Settings extends SettingsSection, Instance, DetailSource> {
  definition: ProviderDefinition<Adapters, Settings>;
  start: (context: ProviderContext<Adapters, Settings>) => StartedProvider<Instance, DetailSource>;
  /** Its badge's colors, from the theme; one a theme lacks (made before the provider) falls back to the accent. */
  colors: (theme: Theme) => { bg?: string; fg?: string };
  /** Its section of Menu → Providers, its header first. */
  menuItems: (menu: ProviderMenuContext<Settings>) => SettingItem[];
  /**
   * The tools it needs on this machine for a repository with these tracked paths, each checked through its adapters,
   * listed last on Menu → Providers.
   */
  requirements?: (files: readonly string[], adapters: Adapters) => Requirement[];
  /** What its own detail tab and the ones it adds render, by tab. */
  detailEntries: Readonly<Record<string, DetailEntry<DetailSource>>>;
  /** Its step in the guided setup. */
  setup?: ProviderSetup<Settings>;
  /**
   * What its rows' lists read from its server as they open, by label (New job), in the guided setup and the Menu alike:
   * none for a row until it can ask (no username or token yet).
   */
  lookups?: Readonly<Record<string, (context: LookupContext<Adapters, Settings>) => SuggestionLookup | undefined>>;
  /** Its section of Help → Providers and of `codepulse --help`: its Menu rows explained, its name first. */
  help?: readonly HelpRow[];
  /** The marks its events show on the Dashboard, explained in the side panel. */
  legend: readonly LegendItem[];
  /** The mark before one of its events on the Dashboard; how its run or build ended by default. */
  eventMark?: (event: DashboardEvent) => EventMark | null;
  /** What the `?` after a partial event's text means, under the mouse on the Dashboard, as in its graph column. */
  partialTip?: string;
}

/** A module with its types left out, so one list holds every provider's. */
export type AnyProviderModule = ProviderModule<unknown, SettingsSection, unknown, unknown>;

/** A module, its parts checked against each other (its start, Menu rows and detail tabs against its definition). */
export function providerModule<Adapters, Settings extends SettingsSection, Instance, DetailSource>(
  module: ProviderModule<Adapters, Settings, Instance, DetailSource>,
): ProviderModule<Adapters, Settings, Instance, DetailSource> {
  return module;
}

/**
 * Each provider's module, in the set's order: exactly one per provider, carrying the definition the set has, with a
 * detail entry for each of its tabs and for no other. Anything else is refused before any module starts.
 */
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

/** Starts a module with its own adapters and settings from the app's. */
export function startModule(
  module: AnyProviderModule,
  context: Omit<ProviderContext<unknown, SettingsSection>, "adapters" | "settings"> & { providers: ProviderSet },
): StartedProvider<unknown, unknown> {
  const { providers, ...rest } = context;
  return module.start({
    ...rest,
    adapters: providers.adapters(module.definition),
    settings: context.repoSettings.of(module.definition),
    tokenVariables: () =>
      providers.definitions.flatMap(definition => tokenVariableOf(context.repoSettings.of(definition)()) ?? []),
  });
}
