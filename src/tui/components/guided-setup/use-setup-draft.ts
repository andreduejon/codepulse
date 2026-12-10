/**
 * The guided setup's draft: the repository's group and app name, its preferences, the Dashboard's and each provider's
 * settings as the steps change them, what was copied from another repository, the tools each provider on needs as
 * looked up, and what Save would change. Nothing is written: Save hands `saveValues()` over.
 *
 * Takes the setup's props as a parameter (AGENTS.md rule 5): it runs in the setup's own body.
 */
import { createEffect, createMemo, createSignal, untrack } from "solid-js";
import type { Requirement } from "../../../core/requirements";
import { shownRequirements } from "../../../core/requirements";
import type { SettingsSection } from "../../../core/settings/provider-section";
import { createToolChecks } from "../../hooks/tool-checks";
import {
  draftPreferenceStore,
  type PreferenceChoices,
  type RepositoryPreferences,
} from "../../settings/repository-preferences";
import { type SetupSnapshot, saveValues, setupChanges, setupNeeds } from "./changes";
import type { GuidedSetupProps, SetupProvider } from "./model";
import { copiedSettings } from "./provider-rows";

export function useSetupDraft(props: Readonly<GuidedSetupProps>) {
  const [group, setGroup] = createSignal(props.saved.group ?? "");
  const [appName, setAppName] = createSignal(props.saved.appName ?? "");
  // Snapshot initial settings untracked because live theme previews mutate props.preferences.
  const opened: RepositoryPreferences = untrack(() => ({ ...props.preferences }));
  const [preferences, setPreferences] = createSignal<RepositoryPreferences>({ ...opened });
  const prefer = <Key extends keyof RepositoryPreferences>(key: Key, value: RepositoryPreferences[Key]) =>
    setPreferences(current => ({ ...current, [key]: value }));
  /** Each provider's settings as the setup opened, by its id: Save compares with these. */
  const original: Readonly<Record<string, SettingsSection>> = untrack(() =>
    Object.fromEntries(props.providers.map(p => [p.id, p.settings])),
  );
  /** Each provider's draft, by its id: written by Save. */
  const [drafts, setDrafts] = createSignal<Record<string, SettingsSection>>({ ...original });
  const draftOf = (p: SetupProvider) => drafts()[p.id] ?? p.settings;
  const setDraft = (p: SetupProvider, next: SettingsSection) => setDrafts(cur => ({ ...cur, [p.id]: next }));
  const openedDashboard = untrack(() => props.dashboard);
  const [dashboard, setDashboard] = createSignal(openedDashboard);

  /**
   * Each tool a provider on needs, by its id, as looked up (on PATH, a wrapper committed): one two providers need looked
   * up once. Nothing runs: a broken install shows here as found, and in Menu → Providers as it is.
   */
  const tools = createToolChecks(need => need.locate?.(), { failed: { found: false, version: null }, join: true });
  const located = tools.checks;
  /** Looks a tool up, unless it was (`again`: once more, as its provider's step opens, after an install). */
  const locate = (need: Requirement, again = false) => (again ? tools.run(need) : tools.once(need));
  /**
   * What a provider on its draft needs on this machine, as Menu → Providers lists it: of tools doing the same job (pnpm
   * and npm), one found is enough, the others missing left out.
   */
  const requirementsOf = (provider: SetupProvider): Requirement[] =>
    shownRequirements(provider.requirements?.(draftOf(provider)) ?? [], located());
  // Each tool looked up once it is needed: a provider turned on, the repository's paths read.
  createEffect(() => {
    for (const provider of props.providers)
      for (const need of provider.requirements?.(draftOf(provider)) ?? []) locate(need);
  });
  /** The tools a provider on lacks, by the name Still needed gives them: those of a job another does too (npm) only add hints. */
  const missingTools = (provider: SetupProvider): string[] =>
    requirementsOf(provider)
      .filter(n => !n.oneOf && located().get(n.id)?.found === false)
      .map(n => n.noun ?? n.label);

  /** The other repositories by name: Copy from takes one of them. */
  const sources = new Map(props.sources.map(s => [s.name, s]));
  /** The one copied from, by name: Copy from shows it. */
  const [copied, setCopied] = createSignal("");
  /** Another repository's settings taken over: its group, theme, preferences and providers, never its name or lists. */
  const copyFrom = (name: string) => {
    const source = sources.get(name.trim());
    // The one already copied, left again: the changes since stay.
    if (!source || source.name === copied()) return;
    // A copy is the source's: without a group, none.
    setGroup(source.group ?? "");
    const known = props.themes.some(th => th.id === source.preferences.theme);
    setPreferences(cur => ({ ...source.preferences, theme: known ? source.preferences.theme : cur.theme }));
    // Its switch and time window: the Dashboard's mode is the footer's, as the Git view's are.
    setDashboard({ ...dashboard(), enabled: source.dashboard.enabled, windowDays: source.dashboard.windowDays });
    for (const provider of props.providers) {
      const from = source.providers[provider.id];
      if (from) setDraft(provider, copiedSettings(provider, from, draftOf(provider)));
    }
    setCopied(source.name);
  };

  /** The themes and the views on in the draft, by name: what the rows offer and the changes show. */
  const choices = createMemo<PreferenceChoices>(() => ({
    themes: props.themes,
    startViews: props.views.filter(
      v => v.id === "git" || (v.id === "dashboard" ? dashboard().enabled : drafts()[v.id]?.enabled === true),
    ),
  }));
  /** The draft the rows change: written by Save, as the Menu's are at once. */
  const preferenceDraft = draftPreferenceStore(preferences, prefer);

  /** What the setup opened with: the Summary and Save compare the draft with it. */
  const before: SetupSnapshot = {
    group: props.saved.group ?? "",
    appName: props.saved.appName ?? "",
    preferences: opened,
    choices: untrack(choices),
    dashboard: openedDashboard,
    providers: original,
  };
  /** The setup's values now. */
  const now = (): SetupSnapshot => ({
    group: group(),
    appName: appName(),
    preferences: preferences(),
    choices: choices(),
    dashboard: dashboard(),
    providers: drafts(),
  });
  /** What Save changes, under each step's name in the steps' order. */
  const changes = createMemo(() => setupChanges(props.providers, before, now()));
  /** Each provider turned on and what it still needs: the Summary lists them before Save. */
  const needs = createMemo(() => setupNeeds(props.providers, draftOf, missingTools));

  return {
    group,
    setGroup,
    appName,
    setAppName,
    /** The theme the setup opened with: put back as it closes. */
    openedTheme: opened.theme,
    preferences,
    prefer,
    preferenceDraft,
    choices,
    draftOf,
    setDraft,
    dashboard,
    setDashboard,
    located,
    locate,
    requirementsOf,
    sources,
    copied,
    copyFrom,
    changes,
    needs,
    /** What Save writes. */
    saveValues: () => saveValues(props.providers, before, now()),
  };
}

export type SetupDraft = ReturnType<typeof useSetupDraft>;
