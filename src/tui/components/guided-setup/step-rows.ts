/**
 * The guided setup's steps and each step's rows, on its draft: Welcome (Copy from), General, Theme, the Dashboard, a
 * step for each provider (its Menu rows and what it needs on this machine), Preferences, then Save. Plain: the rows are
 * descriptions with their getters and setters, the component draws and moves through them. How many lines a step's
 * list takes, as it draws, is counted here too.
 */
import { REPO_METADATA_MAX_LENGTH } from "../../../core/settings/config";
import { appNameSuggestions, groupSuggestions } from "../../../core/settings/suggestions";
import { buildDashboardItems } from "../../hooks/menu-dashboard-items";
import { providerExplanation, SETTING_EXPLANATIONS } from "../../setting-explanations";
import {
  type PreferenceChoice,
  REPOSITORY_PREFERENCES,
  setCycled,
  showStored,
} from "../../settings/repository-preferences";
import { isSameRepo } from "../../utils/group-repos";
import { wrapWords } from "../../utils/wrap-words";
import {
  COPY_EXPLANATION,
  FIXED_STEPS,
  type GuidedSetupProps,
  introduction,
  ROW_WIDTH,
  type SetupProvider,
  type SetupRow,
  type StepInfo,
} from "./model";
import { copyChoices, providerItems, settingItemToRow } from "./provider-rows";
import type { SetupDraft } from "./use-setup-draft";

/** What the steps' rows read and change of the setup's draft: `useSetupDraft` gives it, a test a literal. */
export type StepDraft = Pick<
  SetupDraft,
  | "group"
  | "setGroup"
  | "appName"
  | "setAppName"
  | "choices"
  | "preferenceDraft"
  | "dashboard"
  | "setDashboard"
  | "draftOf"
  | "setDraft"
  | "located"
  | "requirementsOf"
  | "sources"
  | "copied"
  | "copyFrom"
>;

type Props = Readonly<GuidedSetupProps>;

/** Every step, the same however many providers are on: the badges never move. */
export const setupSteps = (providers: readonly SetupProvider[]): readonly StepInfo[] => [
  FIXED_STEPS.welcome,
  FIXED_STEPS.general,
  FIXED_STEPS.theme,
  FIXED_STEPS.dashboard,
  ...providers.map(provider => ({ id: `provider:${provider.id}`, label: provider.name, provider })),
  FIXED_STEPS.preferences,
  FIXED_STEPS.save,
];

/** Welcome: a word on what codepulse does, Copy from under it when another repository has settings. */
export const welcomeRows = (props: Props, draft: StepDraft): SetupRow[] => [
  { kind: "header", label: "Welcome" },
  ...introduction(props.providers.map(p => p.name)).map(text => ({ kind: "note" as const, text })),
  ...(props.sources.length > 0
    ? [
        {
          kind: "text" as const,
          label: "Copy from",
          placeholder: "Select repository…",
          value: draft.copied,
          set: draft.copyFrom,
          suggestions: () => copyChoices(props.sources, draft.group(), props.providers),
          explanation: COPY_EXPLANATION,
          accepts: (name: string) => draft.sources.has(name.trim()),
          listFirst: true,
        },
      ]
    : []),
];

/** General: the repository, its group and its app name. */
export const generalRows = (props: Props, draft: StepDraft): SetupRow[] => [
  {
    kind: "info",
    label: "Origin",
    value: () => props.remoteUrl || "none",
    explanation: SETTING_EXPLANATIONS.origin,
    labelled: true,
    copyable: () => !!props.remoteUrl,
  },
  {
    kind: "info",
    label: "Path",
    value: () => props.repoPath,
    explanation: SETTING_EXPLANATIONS.path,
    labelled: true,
    copyable: () => true,
  },
  {
    kind: "text",
    label: "Group",
    placeholder: "Enter group…",
    value: draft.group,
    set: draft.setGroup,
    suggestions: () => groupSuggestions(props.knownRepos, props.repoPath, isSameRepo),
    explanation: SETTING_EXPLANATIONS.group,
    maxLength: REPO_METADATA_MAX_LENGTH,
  },
  {
    kind: "text",
    label: "App name",
    placeholder: "Enter name…",
    value: draft.appName,
    set: draft.setAppName,
    suggestions: () => appNameSuggestions(props.repoPath, props.remoteUrl),
    explanation: SETTING_EXPLANATIONS.appName,
    maxLength: REPO_METADATA_MAX_LENGTH,
  },
];

/** The themes, predefined then custom: a row each, picked with Enter. */
export function themeRows(themes: readonly PreferenceChoice[]): SetupRow[] {
  const themeRow = (choice: PreferenceChoice): SetupRow => ({
    kind: "theme",
    id: choice.id,
    label: choice.name,
    accent: choice.accent,
    explanation: SETTING_EXPLANATIONS.colorTheme,
  });
  const custom = themes.filter(c => c.custom);
  return [
    { kind: "header", label: "Predefined" },
    ...themes.filter(c => !c.custom).map(themeRow),
    ...(custom.length > 0 ? [{ kind: "header" as const, label: "Custom" }, ...custom.map(themeRow)] : []),
  ];
}

/** The Dashboard's step, its part of the Menu's Providers tab on a draft: Enabled, then its time window while on. */
export const dashboardRows = (draft: StepDraft): SetupRow[] =>
  buildDashboardItems(draft.dashboard(), draft.setDashboard).flatMap(item =>
    item.kind === "toggle" || item.kind === "cycle" ? settingItemToRow(item, { toggleTitle: "Dashboard" }) : [],
  );

/**
 * What a provider needs on this machine, last, as on Menu → Providers: each tool ✓ where it was found, ✗ where not, the
 * banner saying what it is for, or what is missing without it and how to get it.
 */
export function requirementRows(provider: SetupProvider, draft: StepDraft): SetupRow[] {
  const list = draft.requirementsOf(provider);
  if (list.length === 0) return [];
  return [
    { kind: "header", label: "Requirements" },
    ...list.map((need): SetupRow => {
      const check = () => draft.located().get(need.id);
      return {
        kind: "info",
        label: need.label,
        value: () => {
          const found = check();
          return found === undefined ? "" : found.found ? (found.version ?? "found") : "not found";
        },
        explanation: check()?.found === false ? need.missing : need.neededFor,
        labelled: true,
        mark: () => check()?.found ?? null,
      };
    }),
  ];
}

/**
 * A provider's step, as its part of the Menu's Providers tab: Enabled, then while it is on its Menu rows on its draft,
 * those its setup names, a section at a time, what it needs first.
 */
export function providerRows(provider: SetupProvider, draft: StepDraft): SetupRow[] {
  const settings = draft.draftOf(provider);
  return [
    {
      kind: "toggle",
      label: "Enabled",
      title: provider.name,
      value: () => draft.draftOf(provider).enabled === true,
      set: enabled => draft.setDraft(provider, { ...draft.draftOf(provider), enabled }),
      explanation: providerExplanation(provider.name, provider.setup.shows),
    },
    ...(settings.enabled === true
      ? [
          ...providerItems(
            provider,
            provider.rows(settings, next => draft.setDraft(provider, next)),
          ).flatMap(({ item, key, empty, noun }) =>
            settingItemToRow(item, {
              noun,
              explanation: provider.setup.explanations[key] ?? "",
              skipDisabledToggle: true,
              suggestions: () => provider.suggestions(key, draft.group().trim()),
              lookup: () =>
                provider.lookup?.(key, draft.draftOf(provider), {
                  group: draft.group().trim(),
                  appName: draft.appName().trim(),
                }),
              emptyNeeded: empty,
            }),
          ),
          ...requirementRows(provider, draft),
        ]
      : provider.setup.needs
        ? [{ kind: "note" as const, text: `It needs ${provider.setup.needs}.` }]
        : []),
  ];
}

/** Menu → Repository → Preferences, from the same definitions: the theme has its own step. The badge names them. */
export const preferenceRows = (draft: StepDraft): SetupRow[] =>
  REPOSITORY_PREFERENCES.flatMap((def): SetupRow[] => {
    if (def.kind === "theme") return [];
    const common = { label: def.label, explanation: def.explanation };
    const store = draft.preferenceDraft;
    if (def.kind === "toggle")
      return [{ ...common, kind: "toggle", value: store[def.key].get, set: store[def.key].set }];
    return [
      {
        ...common,
        kind: "cycle",
        options: def.options(draft.choices()),
        value: () => showStored(def, store, draft.choices()),
        set: label => setCycled(def, store, label, draft.choices()),
      },
    ];
  });

/**
 * The lines a step's list takes, counted from its rows as they draw (a header with a line above it, a note's wrapped
 * lines), and `after` below them (the Summary's): the more marker knows in the frame a step changes in.
 */
export function stepListHeight(rows: readonly SetupRow[], after = 0): number {
  return (
    rows.reduce((sum, row, at) => {
      if (row.kind === "header") return sum + (at === 0 ? 1 : 2);
      if (row.kind !== "note") return sum + 1;
      const next = rows[at + 1];
      return sum + wrapWords(row.text, ROW_WIDTH).length + (next && next.kind !== "header" ? 1 : 0);
    }, 0) + after
  );
}

/** The Summary's lines: what is still needed (a heading, a line each, a gap) and the changes under their steps. */
export const summaryHeight = (needs: number, changes: number, sections: number) =>
  (needs > 0 ? 1 + needs + 2 : 1) + Math.max(1, changes + sections);
