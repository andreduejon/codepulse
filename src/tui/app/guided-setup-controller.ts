/**
 * The guided setup as the app hosts it: when it is open, what it starts from (the providers, the other repositories, the
 * preferences), what it looks up for each provider, and what its Save writes and applies. The screen itself is
 * `components/guided-setup`; this is the app's side of it.
 */
import { type Accessor, createEffect, createMemo, createSignal, untrack } from "solid-js";
import type { AppPorts } from "../../core/app-ports";
import { dashboardSettings } from "../../core/dashboard-settings";
import type { ProviderView } from "../../core/provider-model";
import type { CodepulseConfig, ProviderSection } from "../../core/settings/config";
import { type SettingsSection, settingsChanges } from "../../core/settings/provider-section";
import { copySources } from "../../core/settings/suggestions";
import { type TokenSettings, tokenCommandOf, tokenCommandRequirements } from "../../core/token";
import type { CopySource, GuidedSetupValues, SetupProvider } from "../components/guided-setup/model";
import type { AppActions, AppState } from "../context/state";
import { type createThemeState, themeNames } from "../context/theme";
import type { AnyProviderModule, ProviderSetup } from "../providers/module";
import type { TokenChecks } from "../providers/shared/menu-rows";
import { lookupOf, sharedSuggestions } from "../settings/provider-suggestions";
import {
  applyPreferences,
  changesNeedReload,
  livePreferenceStore,
  type PreferenceChoices,
  preferencesIn,
  readPreferences,
} from "../settings/repository-preferences";
import type { RepoSettings } from "../types/repo-settings";
import { isSameRepo } from "../utils/group-repos";
import type { AppLayoutProps } from "./layout";
import { resolvedSettings } from "./repo-settings";

/** Whether the guided setup is open, and whether it opened by itself, on a repository codepulse has no settings for. */
export interface SetupOpen {
  open: Accessor<{ firstRun: boolean } | null>;
  /** Opened from the app: the Menu, `:setup`. */
  show: () => void;
  /** Opened on a repository with no settings yet, as at startup: nothing is written before its Save. */
  showFirstRun: () => void;
  close: () => void;
  /**
   * The first run writes nothing before its Save: Esc leaves the repository without settings. Read where the app's
   * settings would write their defaults.
   */
  holdsBackfill: () => boolean;
}

/** The setup's open state: made before the app's settings, which ask it whether to write their defaults. */
export function createSetupOpen(firstRun: boolean): SetupOpen {
  const [open, setOpen] = createSignal<{ firstRun: boolean } | null>(firstRun ? { firstRun: true } : null);
  return {
    open,
    show: () => setOpen({ firstRun: false }),
    showFirstRun: () => setOpen({ firstRun: true }),
    close: () => setOpen(null),
    holdsBackfill: () => untrack(open)?.firstRun === true,
  };
}

export interface GuidedSetupControllerOptions {
  open: SetupOpen;
  ports: Pick<AppPorts, "settings" | "git" | "system" | "providers">;
  modules: readonly AnyProviderModule[];
  settings: RepoSettings;
  state: AppState;
  actions: AppActions;
  themeState: ReturnType<typeof createThemeState>;
  repoPath: Accessor<string>;
  /** What opening it from the app closes first: the dialog it was opened from. */
  closeDialog: () => void;
  /** Reload as `R` does: after a Save whose preferences the graph reads again. */
  reloadAll: () => void;
}

/** The guided setup's host: what the layout hands the screen. */
export function useGuidedSetupController(opts: GuidedSetupControllerOptions): AppLayoutProps["setup"] {
  const { open, ports, modules, settings, state, actions, themeState, repoPath } = opts;
  const { settings: settingsPort, git: gitPort } = ports;

  /** Menu → Repository → Preferences where the app keeps them: what the setup starts from and its Save applies. */
  const livePreferences = livePreferenceStore({
    themeName: themeState.themeName,
    setTheme: themeState.setTheme,
    startView: settings.startView,
    setStartView: view => settings.setStartView(view as ProviderView),
    maxCount: state.maxCount,
    setMaxCount: actions.setMaxCount,
    showAllBranches: state.showAllBranches,
    setShowAllBranches: actions.setShowAllBranches,
    tallCommitBlocks: settings.tallCommitBlocks,
    setTallCommitBlocks: settings.setTallCommitBlocks,
    autoRefreshInterval: state.autoRefreshInterval,
    setAutoRefreshInterval: actions.setAutoRefreshInterval,
    autoFetchInterval: state.autoFetchInterval,
    setAutoFetchInterval: actions.setAutoFetchInterval,
    autoFastForward: settings.autoFastForward,
    setAutoFastForward: settings.setAutoFastForward,
    tooltips: settings.tooltips,
    setTooltips: settings.setTooltips,
    tooltipDelay: settings.tooltipDelay,
    setTooltipDelay: settings.setTooltipDelay,
  });
  /** The themes, and every view by name: the setup offers those its draft turns on. */
  const choices = (): PreferenceChoices => ({
    themes: Object.entries(themeState.themes).map(([id, theme]) => ({
      id,
      name: theme.name,
      accent: theme.accent,
      custom: !themeNames.includes(id),
    })),
    startViews: state.providers.set.views().map(view => ({ id: view, name: state.providers.set.displayName(view) })),
  });
  /**
   * The tokens as the setup's rows read them: whether a variable is set, nothing about a command. A row runs it only as
   * its list reads from the server (New job's): nothing else in the setup asks a server or runs a program.
   */
  const tokens: TokenChecks = { isSet: ports.system.tokens.isSet, failure: () => null, ran: () => false };
  /**
   * The repository's tracked paths, read from Git as the setup opens: the tools its providers need for them (Snyk's for
   * its projects). Null until read.
   */
  const [files, setFiles] = createSignal<readonly string[] | null>(null);
  createEffect(() => {
    if (!open.open()) return setFiles(null);
    const path = untrack(repoPath);
    void gitPort.trackedFiles(path).then(read => {
      if (open.open() && untrack(repoPath) === path) setFiles(read ?? []);
    });
  });
  /**
   * What a provider on these settings needs on this machine, as Menu → Providers lists it: its token command's program,
   * then its tools. The setup only looks each up (`locate`): nothing runs before Save.
   */
  const requirements = (module: AnyProviderModule, draft: SettingsSection) => {
    const tracked = files();
    if (tracked === null || draft.enabled !== true) return [];
    const token = draft as Partial<TokenSettings>;
    const command = token.tokenEnvVar !== undefined ? tokenCommandOf(token as TokenSettings) : null;
    const { tokens: system } = ports.system;
    return [
      ...(command
        ? tokenCommandRequirements(
            [{ provider: module.definition.displayName, command }],
            system.checkProgram,
            system.locateProgram,
          )
        : []),
      ...(module.requirements?.(tracked, ports.providers.adapters(module.definition)) ?? []),
    ];
  };
  /** The other repositories and their settings as the setup opens, read from the file once: Copy from and suggestions. */
  const others = createMemo(() => {
    if (!open.open()) return { others: [], configs: new Map<string, CodepulseConfig>() };
    return untrack(() => {
      const list = settingsPort.knownRepos().filter(repo => !isSameRepo(repo.path, repoPath()));
      return { others: list, configs: settingsPort.loadMany(list.map(repo => repo.path)) };
    });
  });
  /** Each other repository as Copy from offers it: its group, preferences, Dashboard and providers. */
  const sources = createMemo((): CopySource[] => {
    const { others: list, configs } = others();
    return untrack(() =>
      copySources(list, repoPath(), isSameRepo).map(({ path, name }) => {
        const config = configs.get(path) ?? {};
        return {
          name,
          group: config.group,
          preferences: preferencesIn(config),
          dashboard: dashboardSettings(config.dashboard),
          providers: Object.fromEntries(modules.map(m => [m.definition.id, resolvedSettings(m.definition, config)])),
        };
      }),
    );
  });
  /**
   * Each provider as the setup offers it, read as it opens: its settings, its Menu rows on a draft, and what the other
   * repositories have for each row it suggests, a list's entries one at a time (Copy from never takes them).
   */
  const providers = createMemo((): SetupProvider[] => {
    const { others: list, configs } = others();
    if (!open.open()) return [];
    return untrack(() => {
      const path = repoPath();
      return modules.map((module): SetupProvider => {
        const { definition } = module;
        // Without steps of its own, a provider still has its switch.
        const setup: ProviderSetup<SettingsSection> = module.setup ?? {
          shows: "results",
          sections: [],
          explanations: {},
        };
        const suggestions = (label: string, group: string) =>
          sharedSuggestions(module, label, { list, configs }, path, group);
        return {
          id: definition.id,
          name: definition.displayName,
          settings: settings.of(definition)(),
          rows: (draft, update) =>
            module.menuItems({ settings: draft, update, lastRefresh: () => "never", tokens, state }),
          setup,
          requirements: draft => requirements(module, draft),
          suggestions,
          lookup: (label, draft, repo) =>
            lookupOf(module, ports.providers, label, draft, {
              path,
              remoteUrl: state.remoteUrl(),
              ...repo,
              others: () => ({ list, configs }),
            }),
        };
      });
    });
  });

  /**
   * Writes what the setup changed and applies it, as Reload would. The first time, every default too, so the file shows
   * each setting to edit. False when the settings couldn't be written: nothing is applied and the setup stays open.
   */
  const save = (values: GuidedSetupValues): boolean => {
    const saved = settings.display();
    const path = repoPath();
    /** Each provider changed: what changed in its section, as the Menu writes it. */
    const changedProviders = modules.flatMap(module => {
      const next = values.providers[module.definition.id];
      return next ? [{ module, next, changes: settingsChanges(settings.of(module.definition)(), next) }] : [];
    });
    const written = settingsPort.write(
      {
        ...(values.group === (saved.group ?? "") ? {} : { group: values.group }),
        ...(values.appName === (saved.appName ?? "") ? {} : { appName: values.appName }),
        ...values.changed,
        ...(changedProviders.length > 0
          ? {
              providers: Object.fromEntries(
                changedProviders.map(({ module, changes }) => [module.definition.key, changes as ProviderSection]),
              ),
            }
          : {}),
        // Only what changed: another window's Days or Mode, written since this one read them, stay.
        ...(values.dashboard ? { dashboard: settingsChanges(settings.dashboard(), values.dashboard) } : {}),
      } as CodepulseConfig,
      path,
    );
    if (!written) return false;
    for (const { module, next } of changedProviders) settings.set(module.definition, next);
    if (values.dashboard) settings.setDashboard(values.dashboard);
    if (open.open()?.firstRun) settingsPort.backfill(path);
    open.close();
    // Each changed one as the Menu changes it. The graph reads again for its own (Page size, Show all branches), and
    // the group and app name come back with the settings.
    applyPreferences(livePreferences, values.changed);
    if (changesNeedReload(values.changed)) opts.reloadAll();
    else settings.reload();
    return true;
  };

  return {
    open: open.open,
    preferences: () => readPreferences(livePreferences),
    choices,
    providers,
    sources,
    openFromApp: () => {
      opts.closeDialog();
      open.show();
    },
    previewTheme: themeState.setTheme,
    onSave: save,
    // The first run's Esc keeps the defaults, as a Save without changes does: it doesn't open again.
    onClose: () => {
      if (open.open()?.firstRun) settingsPort.backfill(repoPath());
      open.close();
    },
  };
}
