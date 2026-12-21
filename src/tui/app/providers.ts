/**
 * The provider host: starts each provider module (providers/module.ts) for the open repository with its settings and
 * adapters, and gives the rest of the app one way to reach them: refresh, start over, the data for a commit, the events
 * they hold for the Dashboard, their detail tabs and graph columns, and their messages. It names no provider.
 */
import type { JSX } from "solid-js";
import type { DashboardEvent } from "../../core/dashboard/events";
import type { ProviderView } from "../../core/provider-model";
import type { ProviderSet } from "../../core/provider-set";
import type { HoverTipContent } from "../components/hover-tip";
import type { AppActions, AppState } from "../context/state";
import { type ProviderDetails, providerDetails } from "../providers/detail-entries";
import {
  type AnyProviderModule,
  modulesFor,
  type ProviderGraphColumns,
  type ProviderMessage,
  type StartedProvider,
  startModule,
} from "../providers/module";
import { CI_GRAPH_COLUMNS } from "../providers/shared/ci-columns";
import type { JobLogTarget } from "../providers/shared/job-log-dialog";
import type { RepoSettings } from "../types/repo-settings";
import type { TabNotice } from "../types/tab-notice";

/** A started provider with its module. */
interface Hosted {
  module: AnyProviderModule;
  provider: StartedProvider<unknown, unknown>;
}

export function useProviderHost(opts: {
  state: AppState;
  actions: AppActions;
  /** The providers the app runs with, and their modules: one module per provider, each in the set. */
  providers: ProviderSet;
  modules: readonly AnyProviderModule[];
  settings: RepoSettings;
  /** The cache screen is open: providers pause and touch no cache. */
  suspended: () => boolean;
  onOpenJobLog: (target: JobLogTarget | null) => void;
  onOpenDialog: (render: (close: () => void) => JSX.Element) => void;
}) {
  const { state, providers } = opts;
  // Started during setup, before the app's Provider renders (AGENTS.md rule 5): state and actions come as values.
  // In the provider set's order, so the views and the Menu list them alike.
  const hosted: Hosted[] = modulesFor(providers, opts.modules).map(module => {
    return {
      module,
      provider: startModule(module, {
        state,
        actions: opts.actions,
        repoSettings: opts.settings,
        suspended: opts.suspended,
        onOpenJobLog: opts.onOpenJobLog,
        onOpenDialog: opts.onOpenDialog,
        providers,
      }),
    };
  });
  const byView = new Map(hosted.map(entry => [entry.module.definition.id, entry]));

  /** Fetch a provider's data again, as its Reload does; Snyk scans branch tips on its own. */
  const refresh = async (view: ProviderView) => {
    await byView.get(view)?.provider.refresh?.();
  };

  /** What each provider tab of the details renders, from its provider's entry and source. */
  const details: ProviderDetails = providerDetails(
    hosted.map(entry => entry.module),
    Object.fromEntries(hosted.map(entry => [entry.module.definition.id, entry.provider.detailSource])),
  );

  return {
    /** A started provider, for what only it does. */
    started: (view: ProviderView) => byView.get(view)?.provider,
    refresh,
    /** The shown view's providers: its own, or on the dashboard every one turned on. */
    refreshActive: async () => {
      const view = state.activeProviderView();
      if (view !== "dashboard") return refresh(view);
      await Promise.all(state.providers.getEnabledViews().map(refresh));
    },
    /** codepulse reloaded: each provider does what it does then, whichever view is open. */
    reloaded: () => {
      providers.lookups.clear();
      for (const entry of hosted) entry.provider.onReload?.();
    },
    /** Every provider starts over: another repository, or its cache was removed. */
    invalidateAll: () => {
      for (const entry of hosted) entry.provider.invalidate();
    },
    /** The open view's provider's data for a commit; Git and the Dashboard have none. */
    activeCommitData: (sha: string) => byView.get(state.activeProviderView())?.provider.getCommitData(sha) ?? null,
    /** What the open app's providers hold now, as Dashboard events. */
    heldEvents: (app: string) => hosted.flatMap(entry => entry.provider.heldEvents?.(app) ?? []),
    details,
    /** A view's two graph columns: its provider's own, or a CI provider's; none for Git and the Dashboard. */
    graphColumns: (view: ProviderView): ProviderGraphColumns | null => {
      const entry = byView.get(view);
      return entry ? (entry.provider.graphColumns ?? CI_GRAPH_COLUMNS) : null;
    },
    /** Failures of work the providers do on their own, by provider name. */
    backgroundErrors: (): (ProviderMessage & { source: string })[] =>
      hosted.flatMap(entry => {
        const error = entry.provider.backgroundError?.();
        return error ? [{ ...error, source: entry.module.definition.displayName }] : [];
      }),
    /** The notice a provider puts under its tab for a commit. */
    tabNotice: (view: ProviderView, sha: string, tab: string): TabNotice | null =>
      byView.get(view)?.provider.tabNotice?.(sha, tab) ?? null,
    /** The Dashboard selected an event: its provider can read what its tab will show. */
    dashboardSelected: (event: DashboardEvent) => byView.get(event.source)?.provider.onDashboardSelect?.(event),
    /** An event its provider calls too old to trust as it reads: what its time says under the mouse. */
    staleEventTip: (event: DashboardEvent, now: number): HoverTipContent | null =>
      byView.get(event.source)?.provider.staleEventTip?.(event, now) ?? null,
  };
}

export type ProviderHost = ReturnType<typeof useProviderHost>;
