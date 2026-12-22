/** OpenShift's messages: what its status and banners say. */
import { banners } from "../banner";
import { missingTokenText, type TokenSettings } from "../token";

export const OPENSHIFT_BANNER = banners({
  noServer: "OpenShift unavailable. No server configured.",
  noNamespaces: "OpenShift unavailable. No namespaces configured.",
  missingToken: (settings: TokenSettings, failure?: string | null) => missingTokenText("OpenShift", settings, failure),
  tokenExpired: "OpenShift refused the token. Live data unavailable. Reload to retry.",
  unavailable: "OpenShift unavailable.",
  inventoryFailed: "OpenShift fetch failed.",
  inventoryPartial: "OpenShift fetch partially failed.",
  invalidNamespace: "OpenShift namespace invalid.",
  timeout: "OpenShift request timed out.",
  eventsDenied: (namespaces: readonly string[]) =>
    `No permission to list events in ${namespaces.join(", ")}. The token needs list on events.`,
  watchDenied: "OpenShift watch denied. Resource data might be stale. Reload to refresh.",
  replaced: (kind: string, name: string) => `OpenShift replaced ${kind} ${name}. Reopen it to see the new one.`,
} as const);
