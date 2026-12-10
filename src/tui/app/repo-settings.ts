/**
 * The open repository's settings: each provider's, the Dashboard's, the start view, Auto fast-forward, tooltips, the app's
 * name and group, and its theme. Read once at startup and again whenever another repository opens; a value the config
 * can't use goes to Debug. The Menu changes them through the setters.
 */

import { type Accessor, createEffect, createSignal, type Setter, untrack } from "solid-js";
import { dashboardSettings } from "../../core/dashboard-settings";
import type { ProviderView } from "../../core/provider-model";
import type { ProviderSet } from "../../core/provider-set";
import {
  type CodepulseConfig,
  DEFAULT_TOOLTIP_DELAY_MS,
  defaultConfig,
  providerSettings,
  reportConfigWarnings,
  startViewFor,
} from "../../core/settings/config";
import type { SettingsPort } from "../../core/settings/port";
import type { SettingsOwner, SettingsSection } from "../../core/settings/provider-section";
import type { AppActions, AppState } from "../context/state";
import type { createThemeState } from "../context/theme";

type ThemeState = ReturnType<typeof createThemeState>;

export interface RepoSettings {
  of: <Settings extends SettingsSection>(definition: SettingsOwner<Settings>) => Accessor<Settings>;
  set: <Settings extends SettingsSection>(definition: SettingsOwner<Settings>, next: Settings) => void;
  dashboard: Accessor<ReturnType<typeof dashboardSettings>>;
  setDashboard: Setter<ReturnType<typeof dashboardSettings>>;
  saveDashboard: (next: ReturnType<typeof dashboardSettings>) => void;
  startView: Accessor<ProviderView>;
  setStartView: Setter<ProviderView>;
  autoFastForward: Accessor<boolean>;
  setAutoFastForward: Setter<boolean>;
  tooltips: Accessor<boolean>;
  setTooltips: Setter<boolean>;
  tooltipDelay: Accessor<number>;
  setTooltipDelay: Setter<number>;
  display: Accessor<Pick<CodepulseConfig, "group" | "appName">>;
  setDisplay: Setter<Pick<CodepulseConfig, "group" | "appName">>;
  /** A repository's config; what it ignores goes to Debug. */
  read: (path: string) => CodepulseConfig;
  reload: () => void;
  port: SettingsPort;
}

export function resolvedSettings<Settings extends SettingsSection>(
  definition: SettingsOwner<Settings>,
  config: CodepulseConfig,
): Settings {
  return { ...definition.settings.defaults, ...providerSettings(config, definition) };
}

export function useRepoSettings(opts: {
  repoPath: Accessor<string>;
  initial: CodepulseConfig["providers"];
  providers: ProviderSet;
  themeState: ThemeState;
  state: AppState;
  actions: AppActions;
  port: SettingsPort;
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
  const [startView, setStartView] = createSignal<ProviderView>(startConfig.startView ?? "git");
  const [autoFastForward, setAutoFastForward] = createSignal(startConfig.autoFastForward ?? false);
  const [tooltips, setTooltips] = createSignal(startConfig.tooltips ?? true);
  const [tooltipDelay, setTooltipDelay] = createSignal(startConfig.tooltipDelayMs ?? DEFAULT_TOOLTIP_DELAY_MS);
  const [display, setDisplay] = createSignal(opts.port.display(initialPath));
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
    setStartView(config.startView ?? "git");
    setAutoFastForward(config.autoFastForward ?? false);
    setTooltips(config.tooltips ?? true);
    setTooltipDelay(config.tooltipDelayMs ?? DEFAULT_TOOLTIP_DELAY_MS);
    setDisplay(opts.port.display(path));
    // The theme is per repository; without this a switch keeps the previous repo's theme, and the next settings
    // change saves it into this one. An unknown theme falls back to the default, as at startup.
    const theme = config.theme ?? defaultConfig().theme;
    themeState.setTheme(Object.hasOwn(themeState.themes, theme) ? theme : defaultConfig().theme);
  };
  // First mount already read startConfig above; only backfill missing keys unless switching repositories.
  let initialized = false;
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
      setDashboard(next);
      opts.port.write({ dashboard: next }, untrack(opts.repoPath));
    },
    startView,
    setStartView,
    autoFastForward,
    setAutoFastForward,
    tooltips,
    setTooltips,
    tooltipDelay,
    setTooltipDelay,
    display,
    setDisplay,
    read,
    reload,
    port: opts.port,
  };
}
