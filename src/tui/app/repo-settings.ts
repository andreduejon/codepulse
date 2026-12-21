/**
 * The open repository's settings: each provider's, the Dashboard's, the start view, Auto fast-forward, tooltips, the app's
 * name and group, and its theme. Read once at startup and again whenever another repository opens; a value the config
 * can't use goes to Debug. The Menu changes them through the setters.
 */

import { type Accessor, createEffect, createSignal, untrack } from "solid-js";
import { applyPromptChange } from "../../core/copy-prompts";
import { dashboardSettings } from "../../core/dashboard-settings";
import type { ProviderView } from "../../core/provider-model";
import type { ProviderSet } from "../../core/provider-set";
import {
  type CodepulseConfig,
  defaultConfig,
  providerSettings,
  reportConfigWarnings,
  startViewFor,
} from "../../core/settings/config";
import type { SettingsPort } from "../../core/settings/port";
import { type SettingsOwner, type SettingsSection, settingsChanges } from "../../core/settings/provider-section";
import type { AppActions, AppState } from "../context/state";
import type { createThemeState } from "../context/theme";
import { applyPreferences, livePreferenceStore, preferencesIn } from "../settings/repository-preferences";
import type { RepoSettings } from "../types/repo-settings";

type ThemeState = ReturnType<typeof createThemeState>;

/** A provider's section with its defaults filled in. */
export function resolvedSettings<Settings extends SettingsSection>(
  definition: SettingsOwner<Settings>,
  config: CodepulseConfig,
): Settings {
  return { ...definition.settings.defaults, ...providerSettings(config, definition) };
}

export function useRepoSettings(opts: {
  repoPath: Accessor<string>;
  /** The providers' settings the app started with (startupProps read them). */
  initial: CodepulseConfig["providers"];
  providers: ProviderSet;
  themeState: ThemeState;
  state: AppState;
  actions: AppActions;
  /** Where the settings are kept. */
  port: SettingsPort;
  /**
   * While true, a repository's missing settings aren't written as it opens: the first run's guided setup writes them
   * with its Save, and Esc leaves the repository without settings, so the setup opens again next time.
   */
  holdBackfill?: () => boolean;
}): RepoSettings {
  const { state, actions, themeState, providers } = opts;
  const read = (path: string) => {
    const { config, warnings } = opts.port.load(path);
    reportConfigWarnings(warnings);
    return config;
  };
  const initialPath = untrack(opts.repoPath);
  const startConfig = read(initialPath);
  const initialProviders = opts.initial ? { providers: opts.initial } : startConfig;
  /** Each provider's settings by its key. */
  const sections = new Map<string, ReturnType<typeof createSignal<SettingsSection>>>(
    providers.definitions.map(definition => [
      definition.key,
      createSignal<SettingsSection>(resolvedSettings(definition, initialProviders)),
    ]),
  );
  const section = <Settings extends SettingsSection>(definition: SettingsOwner<Settings>) => {
    const found = sections.get(definition.key);
    if (!found) throw new Error(`Provider "${definition.id}" is not in the app's provider set`);
    return found;
  };
  const [dashboard, setDashboard] = createSignal(dashboardSettings(startConfig.dashboard));
  // The graph's preferences (page size, all branches, the intervals) came with the app's state, from the same config.
  const start = preferencesIn(startConfig);
  const [startView, setStartView] = createSignal(start.startView as ProviderView);
  const [autoFastForward, setAutoFastForward] = createSignal(start.autoFastForward);
  const [tallCommitBlocks, setTallCommitBlocks] = createSignal(start.tallCommitBlocks);
  const [tooltips, setTooltips] = createSignal(start.tooltips);
  const [tooltipDelay, setTooltipDelay] = createSignal(start.tooltipDelayMs);
  /** Every preference where the app holds it: the graph's in its state, the rest here. */
  const preferences = livePreferenceStore({
    themeName: themeState.themeName,
    // The theme is per repository; without this a switch keeps the previous repo's theme, and the next settings
    // change saves it into this one. An unknown theme falls back to the default, as at startup.
    setTheme: theme => themeState.setTheme(Object.hasOwn(themeState.themes, theme) ? theme : defaultConfig().theme),
    startView,
    setStartView: view => setStartView(view as ProviderView),
    maxCount: state.maxCount,
    setMaxCount: actions.setMaxCount,
    showAllBranches: state.showAllBranches,
    setShowAllBranches: actions.setShowAllBranches,
    tallCommitBlocks,
    setTallCommitBlocks,
    autoRefreshInterval: state.autoRefreshInterval,
    setAutoRefreshInterval: actions.setAutoRefreshInterval,
    autoFetchInterval: state.autoFetchInterval,
    setAutoFetchInterval: actions.setAutoFetchInterval,
    autoFastForward,
    setAutoFastForward,
    tooltips,
    setTooltips,
    tooltipDelay,
    setTooltipDelay,
  });
  /** A repository's preferences, every one: as another repository opens and on a reload. */
  const applyRepoPreferences = (config: CodepulseConfig) => applyPreferences(preferences, preferencesIn(config));
  const [display, setDisplay] = createSignal(opts.port.display(initialPath));
  actions.setCopyPrompts(opts.port.copyPrompts(initialPath));
  actions.setActiveProviderView(startViewFor(startConfig, providers.definitions));

  // Menu → Providers → Dashboard → Enabled, per repository: off, it has no tab, and leaving it shows Git.
  createEffect(() => {
    const enabled = dashboard().enabled;
    state.providers.setDashboardEnabled(enabled);
    if (!enabled && untrack(state.activeProviderView) === "dashboard") actions.setActiveProviderView("git");
  });

  const reload = () => {
    const path = opts.repoPath();
    if (!opts.holdBackfill?.()) opts.port.backfill(path);
    const config = read(path);
    for (const definition of providers.definitions) section(definition)[1](resolvedSettings(definition, config));
    setDashboard(dashboardSettings(config.dashboard));
    applyRepoPreferences(config);
    setDisplay(opts.port.display(path));
    actions.setCopyPrompts(opts.port.copyPrompts(path));
  };
  // First mount already read startConfig above; only backfill missing keys unless switching repositories.
  let initialized = false;
  // Another repository: its settings, with the missing keys written into its config so they can be edited there.
  createEffect(() => {
    const path = opts.repoPath();
    if (!initialized) {
      initialized = true;
      if (path === initialPath) {
        if (!opts.holdBackfill?.()) opts.port.backfill(path);
        return;
      }
    }
    reload();
  });

  return {
    of: <Settings extends SettingsSection>(definition: SettingsOwner<Settings>) =>
      section(definition)[0] as Accessor<Settings>,
    set: (definition, next) => section(definition)[1](() => next),
    dashboard,
    setDashboard,
    saveDashboard: next => {
      // Only what changed (the mode): another window's Days or Enabled, written since this one read them, stay.
      const changes = settingsChanges(untrack(dashboard), next);
      setDashboard(next);
      return opts.port.write({ dashboard: changes }, untrack(opts.repoPath));
    },
    startView,
    setStartView,
    autoFastForward,
    setAutoFastForward,
    tallCommitBlocks,
    setTallCommitBlocks,
    tooltips,
    setTooltips,
    tooltipDelay,
    setTooltipDelay,
    display,
    setDisplay,
    saveCopyPrompts: change => {
      // At once for the session, the copies included, whether or not the file takes it.
      actions.setCopyPrompts(applyPromptChange(untrack(state.copyPrompts), change));
      return opts.port.writeCopyPrompts(untrack(opts.repoPath), change);
    },
    read,
    applyPreferences: applyRepoPreferences,
    reload,
    port: opts.port,
  };
}
