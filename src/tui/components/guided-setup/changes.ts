/**
 * What Save writes and what it lacks, worked out from what the setup opened with and its drafts: the Summary's
 * changes and what Save hands the app, both from the same two snapshots, and each provider on that still needs
 * something. Nothing here draws or holds state.
 */
import { type DashboardSettings, windowDaysLabel } from "../../../core/dashboard-settings";
import type { SettingsSection } from "../../../core/settings/provider-section";
import {
  type PreferenceChoices,
  REPOSITORY_PREFERENCES,
  type RepositoryPreferences,
  showPreference,
} from "../../settings/repository-preferences";
import { type Change, FIXED_STEPS, type GuidedSetupValues, onOff, type SetupProvider, startViewIn } from "./model";
import { providerNeeds, providerValues } from "./provider-rows";

/** The setup's values as it opened (`before`) or as they are now (`after`). */
export interface SetupSnapshot {
  group: string;
  appName: string;
  preferences: RepositoryPreferences;
  choices: PreferenceChoices;
  dashboard: DashboardSettings;
  /** Each provider's settings, by its id. */
  providers: Readonly<Record<string, SettingsSection>>;
}

/**
 * What Save changes: each value that differs from what this repository has, as before → after, under its step's name
 * in the steps' order (Repository, Theme, Dashboard, each provider, Preferences).
 */
export function setupChanges(
  providers: readonly SetupProvider[],
  before: SetupSnapshot,
  after: SetupSnapshot,
): Change[] {
  /** A value as it reads, compared as it is: one typed as `none` differs from none. */
  const typed = (section: string, label: string, was: string, now: string, note?: string): Change & Differs => ({
    section,
    ...(note ? { note } : {}),
    label,
    before: was || "none",
    after: now || "none",
    differs: was !== now,
  });
  /** A value as it reads: what differs is what it shows. */
  const shown = (change: Change): Change & Differs => ({ ...change, differs: change.before !== change.after });
  const prefChange =
    (section: string) =>
    (def: (typeof REPOSITORY_PREFERENCES)[number]): Change & Differs =>
      shown({
        section,
        label: def.label,
        before: showPreference(def, before.preferences, before.choices),
        after: showPreference(def, after.preferences, after.choices),
      });
  const isTheme = (def: (typeof REPOSITORY_PREFERENCES)[number]) => def.kind === "theme";
  const all: (Change & Differs)[] = [
    typed(FIXED_STEPS.general.label, "Group", before.group.trim(), after.group.trim()),
    typed(FIXED_STEPS.general.label, "App name", before.appName.trim(), after.appName.trim()),
    ...REPOSITORY_PREFERENCES.filter(isTheme).map(prefChange(FIXED_STEPS.theme.label)),
    shown({
      section: FIXED_STEPS.dashboard.label,
      label: "Enabled",
      before: onOff(before.dashboard.enabled),
      after: onOff(after.dashboard.enabled),
    }),
    shown({
      section: FIXED_STEPS.dashboard.label,
      label: "Time window",
      before: windowDaysLabel(before.dashboard.windowDays),
      after: windowDaysLabel(after.dashboard.windowDays),
    }),
    ...providers.flatMap(provider => {
      const was = before.providers[provider.id] ?? provider.settings;
      const now = after.providers[provider.id] ?? provider.settings;
      // Off too: Save writes its settings whole, as the Menu keeps them. Its name says it stays off (copied from
      // another repository), so none reads as if it is used.
      const section = provider.name;
      const note = was.enabled !== true && now.enabled !== true ? "stays off" : undefined;
      const own: (Change & Differs)[] = [
        typed(section, "Enabled", onOff(was.enabled === true), onOff(now.enabled === true), note),
      ];
      const earlierValues = providerValues(provider, was);
      const values = providerValues(provider, now);
      for (const [label, value] of values.values)
        own.push(typed(section, label, earlierValues.values.get(label) ?? "", value, note));
      for (const [noun, entries] of values.lists) {
        const earlier = earlierValues.lists.get(noun) ?? [];
        for (const entry of earlier)
          if (!entries.includes(entry))
            own.push({ section, note, label: `${noun} removed`, before: "", after: entry, entry: true, differs: true });
        for (const entry of entries)
          if (!earlier.includes(entry))
            own.push({ section, note, label: `${noun} added`, before: "", after: entry, entry: true, differs: true });
      }
      return own;
    }),
    ...REPOSITORY_PREFERENCES.filter(d => !isTheme(d)).map(prefChange(FIXED_STEPS.preferences.label)),
  ];
  return all.filter(c => c.differs).map(({ differs: _, ...change }) => change);
}

/** Whether a change's values differ, as compared before they are put as text. */
interface Differs {
  differs: boolean;
}

/**
 * What Save hands the app, from the same snapshots as the Summary's changes: the preferences whole and those that
 * changed, each provider whose settings changed, and the Dashboard's settings when they changed. Start in on a view
 * turned off is Git, as the app opens it: Save writes what the Summary shows.
 */
export function saveValues(
  providers: readonly SetupProvider[],
  before: SetupSnapshot,
  after: SetupSnapshot,
): GuidedSetupValues {
  const now = { ...after.preferences, startView: startViewIn(after.preferences, after.choices) };
  const was = { ...before.preferences, startView: startViewIn(before.preferences, before.choices) };
  const changed = Object.fromEntries(
    Object.entries(now).filter(([key, value]) => was[key as keyof RepositoryPreferences] !== value),
  ) as Partial<RepositoryPreferences>;
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  return {
    group: after.group.trim(),
    appName: after.appName.trim(),
    preferences: now,
    changed,
    providers: Object.fromEntries(
      providers.flatMap(provider => {
        const draft = after.providers[provider.id] ?? provider.settings;
        return same(draft, before.providers[provider.id] ?? provider.settings) ? [] : [[provider.id, draft]];
      }),
    ),
    dashboard: same(after.dashboard, before.dashboard) ? undefined : after.dashboard,
  };
}

/** A provider turned on and what it still needs: its settings, then the tools it lacks by their names. */
export interface ProviderNeed {
  name: string;
  missing: string[];
  tools: string[];
}

/** Each provider turned on that still needs something: the Summary lists them before Save. */
export function setupNeeds(
  providers: readonly SetupProvider[],
  settingsOf: (provider: SetupProvider) => SettingsSection,
  missingTools: (provider: SetupProvider) => string[],
): ProviderNeed[] {
  return providers.flatMap(provider => {
    const settings = settingsOf(provider);
    if (settings.enabled !== true) return [];
    const missing = providerNeeds(provider, settings);
    const tools = missingTools(provider);
    return missing.length + tools.length > 0 ? [{ name: provider.name, missing, tools }] : [];
  });
}
