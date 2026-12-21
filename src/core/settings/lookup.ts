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
  ask: (token: string) => Promise<Suggestion[]>;
}): SuggestionLookup | undefined {
  const { source, tokens, settings } = options;
  if (!tokens.isSet(settings)) return undefined;
  return {
    key: [source, settings.tokenFrom ?? "variable", tokenSourceName(settings), ...options.key].join("\n"),
    source,
    empty: options.empty,
    load: async () => {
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
        return { suggestions: await refusingToken(tokens, settings, options.ask(token)) };
      } catch (error) {
        return { suggestions: [], failed: firstSentence(error) };
      }
    },
  };
}

/** What each lookup answered, by its key: a field opened again asks no one. One an app; a failure is asked again. */
export interface LookupCache {
  load: (lookup: SuggestionLookup) => Promise<LookupResult>;
  /** Forgets every answer: codepulse reloaded, and what the servers hold may have changed. */
  clear: () => void;
}

export function createLookupCache(): LookupCache {
  const answered = new Map<string, Promise<LookupResult>>();
  return {
    load: lookup => {
      const known = answered.get(lookup.key);
      if (known) return known;
      const answer = lookup
        .load()
        .catch((error: unknown): LookupResult => ({ suggestions: [], failed: firstSentence(error) }))
        .then(result => {
          // Only its own: an answer asked since a clear is kept.
          if (result.failed && answered.get(lookup.key) === answer) answered.delete(lookup.key);
          return result;
        });
      answered.set(lookup.key, answer);
      return answer;
    },
    clear: () => answered.clear(),
  };
}
