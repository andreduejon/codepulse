/**
 * A provider's rows in the Menu's Providers tab, explained as its guided setup step explains them: the same text under
 * the mouse. A list's entries (`Job #1`) take what its `Job #` says.
 */
import type { SettingsSection } from "../../core/settings/provider-section";
import type { ProviderSetup } from "../providers/module";
import { providerExplanation } from "../setting-explanations";
import { listLabels } from "../settings/list-labels";
import type { SettingItem } from "./menu-items-types";

export function explainedItems(
  items: readonly SettingItem[],
  setup: ProviderSetup<SettingsSection> | undefined,
  displayName: string,
): SettingItem[] {
  if (!setup) return [...items];
  const explanations: Readonly<Record<string, string>> = {
    Enabled: providerExplanation(displayName, setup.shows),
    ...setup.explanations,
  };
  /** The labels standing for each entry of a list (`Job #`): they explain `Job #1`, `Job #2`… */
  const entries = new Set(setup.sections.flatMap(s => (s.list ? [listLabels(s.list.noun).entry] : [])));
  return items.map(item => {
    if (!("label" in item) || item.kind === "header" || "explanation" in item) return item;
    const key = Object.keys(explanations).find(l => (entries.has(l) ? item.label.startsWith(l) : item.label === l));
    return key && item.kind !== "section" && item.kind !== "requirement"
      ? { ...item, explanation: explanations[key] }
      : item;
  });
}
