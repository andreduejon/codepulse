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
import type { TabNotice } from "./app-tab-notice";
import type { RepoSettings } from "./repo-settings";

interface Hosted {
  module: AnyProviderModule;
  provider: StartedProvider<unknown, unknown>;
}

export function useProviderHost(opts: {
  state: AppState;
  actions: AppActions;
  providers: ProviderSet;
  modules: readonly AnyProviderModule[];
  settings: RepoSettings;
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

  const refresh = async (view: ProviderView) => {
    await byView.get(view)?.provider.refresh?.();
  };

  const details: ProviderDetails = providerDetails(
    hosted.map(entry => entry.module),
    Object.fromEntries(hosted.map(entry => [entry.module.definition.id, entry.provider.detailSource])),
  );

  return {
    started: (view: ProviderView) => byView.get(view)?.provider,
    refresh,
    refreshActive: async () => {
      const view = state.activeProviderView();
      if (view !== "dashboard") return refresh(view);
      await Promise.all(state.providers.getEnabledViews().map(refresh));
    },
    invalidateAll: () => {
      for (const entry of hosted) entry.provider.invalidate();
    },
    activeCommitData: (sha: string) => byView.get(state.activeProviderView())?.provider.getCommitData(sha) ?? null,
    heldEvents: (app: string) => hosted.flatMap(entry => entry.provider.heldEvents?.(app) ?? []),
    details,
    graphColumns: (view: ProviderView): ProviderGraphColumns | null => {
      const entry = byView.get(view);
      return entry ? (entry.provider.graphColumns ?? CI_GRAPH_COLUMNS) : null;
    },
    backgroundErrors: (): (ProviderMessage & { source: string })[] =>
      hosted.flatMap(entry => {
        const error = entry.provider.backgroundError?.();
        return error ? [{ ...error, source: entry.module.definition.displayName }] : [];
      }),
    tabNotice: (view: ProviderView, sha: string, tab: string): TabNotice | null =>
      byView.get(view)?.provider.tabNotice?.(sha, tab) ?? null,
    dashboardSelected: (event: DashboardEvent) => byView.get(event.source)?.provider.onDashboardSelect?.(event),
    staleEventTip: (event: DashboardEvent, now: number): HoverTipContent | null =>
      byView.get(event.source)?.provider.staleEventTip?.(event, now) ?? null,
  };
}

export type ProviderHost = ReturnType<typeof useProviderHost>;
