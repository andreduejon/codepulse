/** A token port for tests: every provider's token is this one (or none), and a refusal or a Reload is only recorded. */
import type { TokenPort, TokenSettings } from "../core/token";

export function fixedTokens(
  token: string | null = "token",
): TokenPort & { refusals: TokenSettings[]; retries: TokenSettings[] } {
  const refusals: TokenSettings[] = [];
  const retries: TokenSettings[] = [];
  return {
    refusals,
    retries,
    isSet: () => token !== null,
    get: async () => token,
    failure: () => null,
    ran: () => token !== null,
    refused: settings => {
      refusals.push(settings);
    },
    retry: settings => {
      retries.push(settings);
    },
    subscribe: () => () => {},
    checkProgram: async program => ({ found: true, version: program }),
    locateProgram: async () => ({ found: true, version: null }),
  };
}
