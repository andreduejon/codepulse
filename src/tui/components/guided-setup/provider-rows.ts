/**
 * A provider's step from its Menu rows: which rows it shows, what it still needs, its values as the Summary compares
 * them, another repository's settings copied over, and Copy from's list. Nothing here draws or holds state.
 */
import type { SettingsSection } from "../../../core/settings/provider-section";
import {
  namesInWords,
  ownGroupHeader,
  type Suggestion,
  type SuggestionLookup,
} from "../../../core/settings/suggestions";
import type { SettingItem } from "../../hooks/menu-items-types";
import { listLabels } from "../../settings/list-labels";
import { type CopySource, NO_GROUP, onOff, type SetupProvider, type SetupRow, type SetupSection } from "./model";

/** Whether a label stands for each entry of its section's list (`Job #`). */
export const isEntry = (section: SetupSection, label: string) =>
  !!section.list && label === listLabels(section.list.noun).entry;
/** Whether a Menu row is the one a setup label names: itself, or (`entry`) an entry of the list (`Job #1`). */
export const named = (item: SettingItem, label: string, entry = false) =>
  "label" in item && (entry ? item.label.startsWith(label) : item.label === label);
/** A row that adds to a list (New job): it holds nothing itself. */
export const adds = (item: SettingItem) => item.kind === "editable" && item.staySelectedOnSave === true;

/** A list a provider needs that has nothing in it yet (no job): its row to add one shows ✗. */
export function emptyList(section: SetupSection, items: readonly SettingItem[]): boolean {
  if (!section.list || section.optional) return false;
  const { entry } = listLabels(section.list.noun);
  return !items.some(item => named(item, entry, true));
}

/**
 * A provider's rows its step shows: its Menu rows its setup names, a section at a time in the setup's order (signing in,
 * its server and its list before what it keeps and fetches), each section's in the Menu's order, each with the label
 * naming it, and whether its list is needed and empty.
 */
export function providerItems(provider: SetupProvider, items: readonly SettingItem[]) {
  return provider.setup.sections.flatMap(section => {
    const empty = emptyList(section, items);
    const adder = section.list ? listLabels(section.list.noun).adder : undefined;
    return items.flatMap(item => {
      const key = section.rows.find(label => named(item, label, isEntry(section, label)));
      return key ? [{ item, key, empty, noun: key === adder ? section.list?.noun : undefined }] : [];
    });
  });
}

/** What an entry of a section's list is (`Job`); its header without a list. */
export const entryNoun = (section: SetupSection) => {
  const noun = section.list?.noun;
  return noun ? noun.charAt(0).toUpperCase() + noun.slice(1) : section.header;
};

/**
 * A provider's values as Save compares them, by label (empty when not set), and each list's entries, by what an entry is
 * (`Job`).
 */
export function providerValues(provider: SetupProvider, settings: SettingsSection) {
  // Built on: a provider off has only its switch in the Menu.
  const items = provider.rows({ ...settings, enabled: true }, () => {});
  const values = new Map<string, string>();
  const lists = new Map<string, string[]>();
  for (const section of provider.setup.sections)
    for (const label of section.rows) {
      const entry = isEntry(section, label);
      const matching = items.filter(item => named(item, label, entry));
      if (entry)
        lists.set(
          entryNoun(section),
          matching.flatMap(item => ("get" in item && item.get ? [String(item.get())] : [])),
        );
      else
        for (const item of matching) {
          if (adds(item)) continue;
          if (item.kind === "toggle") values.set(item.label, onOff(item.get()));
          else if ("get" in item && item.get) values.set(item.label, item.get());
        }
    }
  return { values, lists };
}

/** What a needed list lacks: `a job`; its header without a list. */
export const aNew = (section: SetupSection) => (section.list ? `a ${section.list.noun}` : section.header);
/** A row a provider still needs, as a thing it lacks: `Username` is `a username`, `a job` stays. */
export const aNeed = (need: string) =>
  /^an? /.test(need) ? need : `${/^[aeio]/i.test(need) ? "an" : "a"} ${need.toLowerCase()}`;

/**
 * What a provider still needs, as one phrase: `A username and a job`, its settings first, then the tools it lacks by
 * their names (`A token, Java and Maven`), a program's as it is typed (`gh`).
 */
export function neededPhrase(needs: readonly string[], tools: readonly string[] = []): string {
  const phrases = [...needs.map(aNeed), ...tools];
  const text = phrases.length > 1 ? `${phrases.slice(0, -1).join(", ")} and ${phrases.at(-1)}` : (phrases[0] ?? "");
  return /^(an? |the )/.test(text) ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/**
 * What a provider turned on still needs before it can show anything, by the names its step shows: a value its row marks
 * ✗ (no server, a token's variable not set), a list with nothing in it. Nothing runs to know it.
 */
export function providerNeeds(provider: SetupProvider, settings: SettingsSection): string[] {
  const items = provider.rows(settings, () => {});
  const needs: string[] = [];
  for (const section of provider.setup.sections) {
    for (const label of section.rows) {
      if (isEntry(section, label)) continue;
      for (const item of items.filter(item => named(item, label))) {
        if (adds(item)) continue;
        const marked = item.kind === "editable" && item.showValidity !== false && item.valid?.() === false;
        const fact = item.kind === "info" && "valid" in item && item.valid?.() === false;
        if ((marked || fact) && "label" in item) needs.push(item.label);
      }
    }
    if (emptyList(section, items)) needs.push(aNew(section));
  }
  return needs;
}

/**
 * A provider's settings with another repository's taken over, row by row as its step shows them (its switch, signing
 * in, its server, a username): its lists (jobs, namespaces, projects) stay this repository's. Each row is set through
 * the Menu's own, so what one implies (GitHub's Allow host, only for the same host) follows.
 */
export function copiedSettings(provider: SetupProvider, from: SettingsSection, into: SettingsSection): SettingsSection {
  let next: SettingsSection = { ...into, enabled: true };
  for (const section of provider.setup.sections)
    for (const label of section.rows) {
      if (isEntry(section, label)) continue;
      const source = provider
        .rows({ ...from, enabled: true }, () => {})
        .find(item => named(item, label) && !adds(item));
      const target = provider
        .rows(next, updated => {
          next = updated;
        })
        .find(item => named(item, label) && !adds(item));
      if (!source || !target) continue;
      if (source.kind === "toggle" && target.kind === "toggle" && !target.disabled?.()) target.set(source.get());
      else if (source.kind === "cycle" && target.kind === "cycle") target.set(source.get());
      else if (source.kind === "editable" && target.kind === "editable" && source.get() !== target.get())
        target.set(source.get());
    }
  return { ...next, enabled: from.enabled === true };
}

/** The repositories under their groups' names, this one's first, those without one last. No group anywhere: no headers. */
export function copyChoices(
  sources: readonly CopySource[],
  group: string,
  providers: readonly Pick<SetupProvider, "id" | "name">[],
): Suggestion[] {
  const own = group.trim();
  const groupOf = (s: CopySource) => s.group?.trim() || NO_GROUP;
  /** What it would copy, for the help while it is chosen: its group and the providers it has on. */
  const about = (s: CopySource) => {
    const on = providers.filter(p => s.providers[p.id]?.enabled).map(p => p.name);
    const where = s.group?.trim() ? `In group ${s.group.trim()}.` : "In no group.";
    return `${where} ${on.length === 0 ? "No provider is on." : `${namesInWords(on, on.length)} ${on.length === 1 ? "is" : "are"} on.`}`;
  };
  // One group (or none): nothing to tell apart, no headers.
  if (new Set(sources.map(groupOf)).size < 2) return sources.map(s => ({ value: s.name, about: about(s) }));
  const rank = (name: string) => (name === own ? 0 : name === NO_GROUP ? 2 : 1);
  const header = (name: string) =>
    name === own ? ownGroupHeader(own) : name === NO_GROUP ? NO_GROUP : `In group ${name}`;
  return [...sources]
    .sort(
      (a, b) =>
        rank(groupOf(a)) - rank(groupOf(b)) || groupOf(a).localeCompare(groupOf(b)) || a.name.localeCompare(b.name),
    )
    .map(s => ({ value: s.name, group: header(groupOf(s)), about: about(s) }));
}

export function settingItemToRow(
  item: SettingItem,
  opts: {
    explanation?: string;
    toggleTitle?: string;
    skipDisabledToggle?: boolean;
    suggestions?: () => Suggestion[];
    lookup?: () => SuggestionLookup | undefined;
    emptyNeeded?: boolean;
    /** The row adds to a list: what one entry is (`job`). */
    noun?: string;
  } = {},
): SetupRow[] {
  const explanation = opts.explanation ?? ("explanation" in item ? (item.explanation ?? "") : "");
  switch (item.kind) {
    case "editable":
      return [
        {
          kind: "text",
          label: item.label,
          placeholder: item.placeholder ?? "",
          value: item.get,
          set: item.set,
          suggestions: opts.suggestions ?? (() => []),
          ...(opts.lookup ? { lookup: opts.lookup } : {}),
          explanation,
          accepts: item.isDraftValid,
          // The row adding to a list the provider needs shows ✗ while that list is empty, as the badge does.
          mark: adds(item) && opts.emptyNeeded ? () => false : item.showValidity === false ? undefined : item.valid,
          adds: adds(item),
          ...(opts.noun ? { noun: opts.noun } : {}),
          keepStart: item.keepStart,
        },
      ];
    case "toggle":
      return opts.skipDisabledToggle && item.disabled?.()
        ? []
        : [
            {
              kind: "toggle",
              label: item.label,
              title: opts.toggleTitle,
              value: item.get,
              set: item.set,
              explanation,
              disabled: item.disabled,
            },
          ];
    case "cycle":
      return [{ kind: "cycle", label: item.label, options: item.options, value: item.get, set: item.set, explanation }];
    case "info":
      return [{ kind: "info", label: item.label, value: item.get, explanation, labelled: true, mark: item.valid }];
    case "copyable":
      return item.onForget
        ? [{ kind: "entry", label: item.label, value: item.get, forget: item.onForget, explanation }]
        : [];
    default:
      return [];
  }
}
