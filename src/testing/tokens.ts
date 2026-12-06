/** A token port for tests: every provider's token is this one (or none), and a refusal is only recorded. */
import type { TokenPort, TokenSettings } from "../core/token";

export function fixedTokens(token: string | null = "token"): TokenPort & { refusals: TokenSettings[] } {
  const refusals: TokenSettings[] = [];
  return {
    refusals,
    isSet: () => token !== null,
    get: async () => token,
    failure: () => null,
    refused: settings => {
      refusals.push(settings);
    },
    checkProgram: async program => ({ found: true, version: program }),
  };
}
