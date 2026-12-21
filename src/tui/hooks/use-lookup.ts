import { createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import type { LookupResult, Suggestion, SuggestionLookup } from "../../core/settings/suggestions";

/** What each lookup answered this session, by its key: a field opened again asks no one. A failure is asked again. */
const answered = new Map<string, Promise<LookupResult>>();

/** Forgets every answer: a test's server starts again. */
export const forgetLookups = () => answered.clear();

function loadOnce(lookup: SuggestionLookup): Promise<LookupResult> {
  const known = answered.get(lookup.key);
  if (known) return known;
  const answer = lookup.load().then(result => {
    if (result.failed) answered.delete(lookup.key);
    return result;
  });
  answered.set(lookup.key, answer);
  return answer;
}

/**
 * What a field's server offers while the field is open (`lookup` none when it is closed or can't ask): its values, and
 * the list's muted line, `Loading from Jenkins…` while it waits or why it couldn't (`Jenkins refused the token.`).
 */
export function useLookup(lookup: () => SuggestionLookup | undefined) {
  const [suggestions, setSuggestions] = createSignal<readonly Suggestion[]>([]);
  const [status, setStatus] = createSignal<string | null>(null);
  // Built again as the settings it reads change: asked again only when what it would ask changed.
  const current = createMemo(lookup, undefined, { equals: (a, b) => a?.key === b?.key });
  createEffect(() => {
    const asked = current();
    setSuggestions([]);
    setStatus(asked ? `Loading from ${asked.source}…` : null);
    if (!asked) return;
    let shown = true;
    onCleanup(() => {
      shown = false;
    });
    void loadOnce(asked).then(result => {
      if (!shown) return;
      setSuggestions(result.suggestions);
      setStatus(result.failed ?? null);
    });
  });
  return { suggestions, status };
}
