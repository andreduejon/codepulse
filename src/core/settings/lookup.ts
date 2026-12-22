import { refusingToken, type TokenPort, type TokenSettings, tokenSourceName } from "../token";
import type { LookupResult, Suggestion, SuggestionLookup } from "./suggestions";

/** An error's first sentence: `Jenkins refused the token.`, without what the app's banner adds (`Reload to retry.`). */
const firstSentence = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  return message.match(/^.*?\.(?=\s|$)/)?.[0] ?? message;
};

/**
 * A lookup asking a provider's server with its token: none while no token is set up. A refused token is forgotten, as
 * any request's, and what failed is the list's line, never an error thrown.
 */
export function tokenLookup(options: {
  source: string;
  /** The list's line when the server has none. */
  empty: string;
  tokens: TokenPort;
  settings: TokenSettings;
  /** What else the answer depends on: the server, the user, the repository it is matched to. */
  key: readonly string[];
  ask: (token: string, signal?: AbortSignal) => Promise<Suggestion[]>;
}): SuggestionLookup | undefined {
  const { source, tokens, settings } = options;
  if (!tokens.isSet(settings)) return undefined;
  return {
    key: [source, settings.tokenFrom ?? "variable", tokenSourceName(settings), ...options.key].join("\n"),
    source,
    empty: options.empty,
    load: async signal => {
      try {
        // Opening the list asks again, as Reload does: a command that gave none runs again (signed in since).
        tokens.retry(settings);
        const token = await tokens.get(settings);
        const failure = tokens.failure(settings);
        if (!token)
          return {
            suggestions: [],
            failed: `No token from ${tokenSourceName(settings)}${failure ? `: ${failure}` : ""}.`,
          };
        return { suggestions: await refusingToken(tokens, settings, options.ask(token, signal)) };
      } catch (error) {
        return { suggestions: [], failed: firstSentence(error) };
      }
    },
  };
}

/**
 * What a server answered, kept by `key` until Reload: what several lookups rank each their own way (Jenkins' jobs, for
 * each repository) is asked once. One that fails, or whose field was left (`signal`) before it came, is asked again;
 * leaving the field after it came keeps it.
 */
export type KeepAnswer = <T>(key: string, ask: () => Promise<T>, signal?: AbortSignal) => Promise<T>;

/** What each lookup answered, by its key: a field opened again asks no one. One an app; a failure is asked again. */
export interface LookupCache {
  load: (lookup: SuggestionLookup, signal?: AbortSignal) => Promise<LookupResult>;
  keep: KeepAnswer;
  /** Forgets every answer: codepulse reloaded, and what the servers hold may have changed. */
  clear: () => void;
}

export function createLookupCache(): LookupCache {
  const answered = new Map<string, Promise<unknown>>();
  const remember = <T>(key: string, ask: () => Promise<T>, failed: (answer: T) => boolean, signal?: AbortSignal) => {
    const known = answered.get(key);
    if (known) return known as Promise<T>;
    // Only its own: an answer asked since a clear is kept.
    const forget = () => {
      if (answered.get(key) === answer) answered.delete(key);
    };
    const answer = ask().then(
      result => {
        // It came: leaving the field now keeps it.
        signal?.removeEventListener("abort", forget);
        if (failed(result)) forget();
        return result;
      },
      (error: unknown) => {
        signal?.removeEventListener("abort", forget);
        forget();
        throw error;
      },
    );
    answered.set(key, answer);
    if (signal?.aborted) forget();
    else signal?.addEventListener("abort", forget, { once: true });
    return answer;
  };
  return {
    load: (lookup, signal) =>
      remember(
        lookup.key,
        () =>
          lookup
            .load(signal)
            .catch((error: unknown): LookupResult => ({ suggestions: [], failed: firstSentence(error) })),
        result => !!result.failed,
        signal,
      ),
    keep: (key, ask, signal) => remember(key, ask, () => false, signal),
    clear: () => answered.clear(),
  };
}
