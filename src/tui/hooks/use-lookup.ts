import { createEffect, createMemo, createSignal, onCleanup, untrack } from "solid-js";
import { offeredBy, type Suggestion, type SuggestionLookup, withLooked } from "../../core/settings/suggestions";

/**
 * What a field's list offers, in the guided setup and the Menu alike: what its server has (`lookup`, asked as the list
 * first opens, so a token command runs only then), then what the other repositories use (`shared`), a list's entry
 * already added shown with ✓ (`adds`), what else it would refuse (`accepts`) left out. `status`, the list's muted line:
 * `Loading from Jenkins…` until the server answers, then why it gave nothing, if so.
 */
export function useFieldList(opts: {
  lookup: () => SuggestionLookup | undefined;
  shared: () => readonly Suggestion[];
  accepts: () => ((value: string) => boolean) | undefined;
  adds: () => boolean;
  listOpen: () => boolean;
}) {
  const [looked, setLooked] = createSignal<readonly Suggestion[]>([]);
  const [status, setStatus] = createSignal<string | null>(null);
  // Built again as the settings it reads change: asked again only when what it would ask changed.
  const current = createMemo(opts.lookup, undefined, { equals: (a, b) => a?.key === b?.key });
  createEffect(() => {
    const asked = current();
    setLooked([]);
    setStatus(asked ? `Loading from ${asked.source}…` : null);
    if (!asked) return;
    let shown = true;
    // Leaving the field stops what it asked: a large server's answer is not waited for, nor kept.
    const leaving = new AbortController();
    onCleanup(() => {
      shown = false;
      leaving.abort();
    });
    // Each time the list opens: an answer kept is at hand at once, a failure is asked again, its line saying so.
    createEffect(() => {
      if (!opts.listOpen()) return;
      if (untrack(looked).length === 0) setStatus(`Loading from ${asked.source}…`);
      void untrack(() => asked.load(leaving.signal)).then(result => {
        if (!shown) return;
        setLooked(result.suggestions);
        setStatus(result.failed ?? (result.suggestions.length === 0 ? asked.empty : null));
      });
    });
  });
  const offered = createMemo(() => offeredBy(withLooked(looked(), opts.shared()), opts.accepts(), opts.adds()));
  return { offered, status };
}
