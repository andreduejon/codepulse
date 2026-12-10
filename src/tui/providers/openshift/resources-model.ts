/**
 * The OpenShift tab's rows without a screen: which namespaces show (those with resources), the resources under an
 * open one in the order they are drawn, each row's key, which resources get `!`, what Enter does on each row, and which
 * namespaces stay open as a commit's data changes. The tab draws them.
 */
import type { OpenShiftCommitData, OpenShiftResource, OpenShiftStatus } from "../../../core/openshift/types";
import { isWarnedNow, type OpenShiftWarning } from "../../../core/openshift/warnings";
import type { StatusCategory } from "../../../core/status";

export type NamespaceData = OpenShiftCommitData["namespaces"][number];
export type ResourceItem =
  | { kind: "reload" }
  | { kind: "namespace"; namespace: string }
  | { kind: "resource"; resource: OpenShiftResource };
type ResourceListKey = keyof Pick<NamespaceData, "deployments" | "deploymentConfigs" | "pods" | "builds">;

/** The resource groups under a namespace, in their order; its image streams come last. */
export const RESOURCE_GROUPS: { label: string; key: ResourceListKey }[] = [
  { label: "Deployments", key: "deployments" },
  { label: "DeploymentConfigs", key: "deploymentConfigs" },
  { label: "Pods", key: "pods" },
  { label: "Builds", key: "builds" },
];

export const statusCategory = (status: OpenShiftStatus): StatusCategory =>
  status === "pass" || status === "fail" || status === "running" || status === "cancelled" ? status : "unknown";

export const namespaceResources = (ns: NamespaceData): OpenShiftResource[] => [
  ...ns.imageStreamTags,
  ...ns.deployments,
  ...ns.deploymentConfigs,
  ...ns.pods,
  ...ns.builds,
];

export const imageStreamParts = (resource: OpenShiftResource) => {
  const [stream, tag] = resource.name.split(":");
  return { stream: stream || resource.name, tag: tag || "latest" };
};

/** A namespace's image stream tags by stream, streams and tags in name order. */
export function groupedImageStreams(resources: readonly OpenShiftResource[]) {
  const groups = new Map<string, OpenShiftResource[]>();
  for (const r of resources) {
    const { stream } = imageStreamParts(r);
    groups.set(stream, [...(groups.get(stream) ?? []), r]);
  }
  return [...groups.entries()]
    .map(([stream, tags]) => ({
      stream,
      tags: tags.sort((a, b) => imageStreamParts(a).tag.localeCompare(imageStreamParts(b).tag)),
    }))
    .sort((a, b) => a.stream.localeCompare(b.stream));
}

/**
 * Muted text after a resource's name: shown only from the cache, or that it runs nothing. Why a resource fails is
 * left to its ✗ and the resource dialog, which keeps the tree quiet.
 */
export const resourceTail = (r: OpenShiftResource) =>
  `${r.cacheOnly ? " (cached)" : ""}${r.scaledToZero ? "  0 replicas" : ""}`;

/** A namespace's resources in the order the tree draws them: each group's, then the image streams' tags. */
const drawnResources = (ns: NamespaceData): OpenShiftResource[] => [
  ...RESOURCE_GROUPS.flatMap(g => ns[g.key]),
  ...groupedImageStreams(ns.imageStreamTags).flatMap(g => g.tags),
];

export const resourceKey = (resource: OpenShiftResource) => `resource:${resource.id}`;
export const namespaceKey = (namespace: string) => `namespace:${namespace}`;
export const resourceItemKey = (item: ResourceItem) =>
  item.kind === "reload"
    ? "reload"
    : item.kind === "namespace"
      ? namespaceKey(item.namespace)
      : resourceKey(item.resource);
/** The row of the Dashboard's target: a namespace's id is its key already, a resource's is its id. */
export const targetKey = (id: string) => (id.startsWith("namespace:") ? id : `resource:${id}`);

/** The namespaces shown: those without matched resources are left out of the tree and the cursor order. */
export const shownNamespaces = (data: OpenShiftCommitData | null): NamespaceData[] =>
  (data?.namespaces ?? []).filter(ns => namespaceResources(ns).length > 0);

/** The rows the cursor moves through: Reload commit when it can be used, each namespace, an open one's resources. */
export const resourceItems = (input: {
  namespaces: readonly NamespaceData[];
  expanded: ReadonlySet<string>;
  reload: boolean;
}): ResourceItem[] => [
  ...(input.reload ? [{ kind: "reload" as const }] : []),
  ...input.namespaces.flatMap(ns => [
    { kind: "namespace" as const, namespace: ns.namespace },
    ...(input.expanded.has(ns.namespace)
      ? drawnResources(ns).map(resource => ({ kind: "resource" as const, resource }))
      : []),
  ]),
];

/** The resources OpenShift still warns about, by id (they get `!`); null when none. */
export function warnedIds(
  resources: readonly OpenShiftResource[],
  warnings: readonly OpenShiftWarning[],
  isCached: (warning: OpenShiftWarning) => boolean,
): ReadonlySet<string> | null {
  const ids = resources.filter(r => isWarnedNow(r, warnings, isCached)).map(r => r.id);
  return ids.length > 0 ? new Set(ids) : null;
}

/** What Enter does on the cursor's row, as the footer names it; null when nothing. */
export function resourceAction(
  item: ResourceItem | undefined,
  can: { reload: boolean; loaded: boolean; expanded: ReadonlySet<string> },
): string | null {
  if (!item) return null;
  if (item.kind === "reload") return can.reload ? (can.loaded ? "reload" : "load") : null;
  if (item.kind === "namespace") return can.expanded.has(item.namespace) ? "collapse" : "expand";
  return "open";
}

/** The namespaces a commit had and the ones open, for the commit `sha`. */
export interface NamespaceMemory {
  sha: string | null;
  known: Set<string>;
  expanded: Set<string>;
}
export const newNamespaceMemory = (): NamespaceMemory => ({ sha: null, known: new Set(), expanded: new Set() });

/**
 * The open namespaces after the shown namespaces change. A new commit opens every one (and the cursor goes to the
 * top). The same commit keeps the user's open and closed ones and opens those it hadn't. The memory keeps both.
 */
export function followNamespaces(
  kept: NamespaceMemory,
  sha: string,
  names: readonly string[],
  expanded: Set<string>,
): { expanded: Set<string>; newCommit: boolean } {
  const newCommit = sha !== kept.sha;
  const added = newCommit ? [] : names.filter(name => !kept.known.has(name));
  const next = newCommit ? new Set(names) : added.length > 0 ? new Set([...expanded, ...added]) : expanded;
  kept.sha = sha;
  kept.known = new Set(names);
  kept.expanded = next;
  return { expanded: next, newCommit };
}
