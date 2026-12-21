import { tokenLookup } from "../settings/lookup";
import { ON_THE_SERVER, type SuggestionLookup } from "../settings/suggestions";
import type { OpenShiftSettings } from "./definition";
import type { OpenShiftAdapters } from "./service";
import { isValidOpenShiftServerUrl } from "./validation";

/** New namespace's list: the projects the token can see on the server. None without a server or a token. */
export function openShiftNamespaceLookup(
  adapters: Pick<OpenShiftAdapters, "api" | "token">,
  settings: OpenShiftSettings,
): SuggestionLookup | undefined {
  const server = settings.serverUrl.trim();
  if (!isValidOpenShiftServerUrl(server)) return undefined;
  return tokenLookup({
    source: "OpenShift",
    empty: "The token sees no namespaces.",
    tokens: adapters.token,
    settings,
    key: [server],
    ask: async (token, signal) =>
      (await adapters.api.listProjects(server, token, signal)).map(name => ({ value: name, group: ON_THE_SERVER })),
  });
}
