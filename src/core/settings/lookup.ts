import { refusingToken, type TokenPort, type TokenSettings, tokenSourceName } from "../token";
import type { Suggestion, SuggestionLookup } from "./suggestions";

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
    load: async () => {
      try {
        const token = await tokens.get(settings);
        if (!token) return { suggestions: [], failed: `No token from ${tokenSourceName(settings)}.` };
        return { suggestions: await refusingToken(tokens, settings, options.ask(token)) };
      } catch (error) {
        return { suggestions: [], failed: firstSentence(error) };
      }
    },
  };
}
