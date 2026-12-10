import type {
  OpenShiftCommitData,
  OpenShiftControllerReference,
  OpenShiftResource,
  OpenShiftResourceKind,
} from "./types";

export interface OpenShiftWarning {
  id: string;
  namespace: string;
  kind: string;
  name: string;
  uid?: string;
  reason: string;
  message: string;
  count: number;
  firstSeen: string | null;
  lastSeen: string | null;
}

export interface OpenShiftWarningList {
  warnings: OpenShiftWarning[];
  /** The Normal events listed now, in the same shape: shown while the cluster lists them, never saved. */
  normal?: OpenShiftWarning[];
  denied: string[];
  failed: string[];
  failure?: "auth";
}

const newestFirst = (a: OpenShiftWarning, b: OpenShiftWarning) => (b.lastSeen ?? "").localeCompare(a.lastSeen ?? "");

/** One entry per warning, the newest read of each (an older read never undoes a newer one), newest first. */
export function mergeWarnings(
  existing: readonly OpenShiftWarning[],
  incoming: readonly OpenShiftWarning[],
): OpenShiftWarning[] {
  const byId = new Map<string, OpenShiftWarning>();
  for (const entry of [...existing, ...incoming]) {
    const kept = byId.get(entry.id);
    const newer =
      !kept ||
      (entry.lastSeen ?? "") > (kept.lastSeen ?? "") ||
      ((entry.lastSeen ?? "") === (kept.lastSeen ?? "") && entry.count >= kept.count);
    if (newer) byId.set(entry.id, entry);
  }
  return [...byId.values()].sort(newestFirst);
}

const resourceKey = (namespace: string, kind: string, name: string) => `${namespace}\u0000${kind}\u0000${name}`;

function resourcesOf(commit: OpenShiftCommitData): OpenShiftResource[] {
  return commit.namespaces.flatMap(ns => [
    ...ns.builds,
    ...ns.imageStreamTags,
    ...ns.deployments,
    ...ns.deploymentConfigs,
    ...ns.pods,
  ]);
}

const sameObject = (warning: OpenShiftWarning, resource: OpenShiftResource) =>
  warning.namespace === resource.namespace &&
  warning.kind === resource.kind &&
  warning.name === resource.name &&
  (!warning.uid || !resource.uid || warning.uid === resource.uid);

const isWorkload = (kind: string) => kind === "Deployment" || kind === "DeploymentConfig";

interface Held {
  sha: string;
  resource: OpenShiftResource;
}

export function linkWarningsToCommits(
  warnings: readonly OpenShiftWarning[],
  commits: ReadonlyMap<string, OpenShiftCommitData>,
  controllers: readonly OpenShiftControllerReference[] = [],
  buildPods: readonly OpenShiftResource[] = [],
): Map<string, OpenShiftWarning[]> {
  const byResource = new Map<string, Held[]>();
  const buildsByUid = new Map<string, string[]>();
  const workloadsByUid = new Map<string, Held[]>();
  const shasByController = new Map<string, Set<string>>();
  const oldestPod = new Map<string, string>();
  const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
    const list = map.get(key) ?? [];
    list.push(value);
    map.set(key, list);
  };
  for (const [sha, commit] of commits)
    for (const resource of resourcesOf(commit)) {
      if (resource.kind === "Pod") {
        if (resource.updatedAt) {
          const key = `${sha}\u0000${resource.namespace}`;
          const oldest = oldestPod.get(key);
          if (!oldest || resource.updatedAt < oldest) oldestPod.set(key, resource.updatedAt);
        }
        for (const owner of resource.ownerReferences ?? []) {
          const key = `${resource.namespace}\u0000${owner.uid}`;
          shasByController.set(key, (shasByController.get(key) ?? new Set()).add(sha));
        }
      }
      push(byResource, resourceKey(resource.namespace, resource.kind, resource.name), { sha, resource });
      if (resource.kind === "Build" && resource.uid)
        push(buildsByUid, `${resource.namespace}\u0000${resource.uid}`, sha);
      if (resource.uid && isWorkload(resource.kind))
        push(workloadsByUid, `${resource.namespace}\u0000${resource.uid}`, { sha, resource });
    }
  const rolloutBegan = (sha: string, namespace: string) => oldestPod.get(`${sha}\u0000${namespace}`) ?? "";
  const runningCommit = (held: readonly Held[]): Held | undefined => {
    const named = held.find(entry => entry.resource.commitSha);
    if (named) return held.find(entry => entry.sha === named.resource.commitSha?.toLowerCase());
    return [...held].sort(
      (a, b) =>
        rolloutBegan(b.sha, b.resource.namespace).localeCompare(rolloutBegan(a.sha, a.resource.namespace)) ||
        b.sha.localeCompare(a.sha),
    )[0];
  };
  const rolloutStart = new Map<string, string>();
  const workloadOfController = new Map<string, string>();
  for (const controller of controllers)
    for (const owner of controller.ownerReferences) {
      const key = `${controller.namespace}\u0000${owner.uid}`;
      workloadOfController.set(`${controller.namespace}\u0000${controller.uid}`, key);
      if (controller.createdAt && controller.createdAt > (rolloutStart.get(key) ?? ""))
        rolloutStart.set(key, controller.createdAt);
    }
  const shasOf = (entry: OpenShiftWarning): string[] => {
    const own = (byResource.get(resourceKey(entry.namespace, entry.kind, entry.name)) ?? []).filter(held =>
      sameObject(entry, held.resource),
    );
    if (own.length > 0 && isWorkload(entry.kind)) {
      const running = runningCommit(own);
      if (!running) return [];
      const starts = [
        running.resource.uid ? rolloutStart.get(`${entry.namespace}\u0000${running.resource.uid}`) : undefined,
        oldestPod.get(`${running.sha}\u0000${entry.namespace}`),
      ].filter((time): time is string => !!time);
      const began = starts.sort().at(-1);
      return began && entry.lastSeen && entry.lastSeen < began ? [] : [running.sha];
    }
    if (own.length > 0) return [...new Set(own.map(held => held.sha))];
    if (entry.kind === "Pod") return buildShasOf(entry);
    if (!entry.uid) return [];
    const controllerKey = `${entry.namespace}\u0000${entry.uid}`;
    const byPods = shasByController.get(controllerKey);
    if (byPods) return [...byPods];
    const workload = workloadOfController.get(controllerKey);
    const running = workload ? runningCommit(workloadsByUid.get(workload) ?? []) : undefined;
    return running ? [running.sha] : [];
  };
  function buildShasOf(entry: OpenShiftWarning): string[] {
    const pod = buildPods.find(
      candidate =>
        candidate.namespace === entry.namespace &&
        candidate.name === entry.name &&
        (!entry.uid || !candidate.uid || entry.uid === candidate.uid),
    );
    const ownerUid = pod?.ownerReferences?.find(owner => owner.kind === "Build")?.uid;
    const buildName =
      pod?.labels?.["openshift.io/build.name"] ?? (entry.name.endsWith("-build") ? entry.name.slice(0, -6) : null);
    const byOwner = ownerUid ? buildsByUid.get(`${entry.namespace}\u0000${ownerUid}`) : undefined;
    if (byOwner) return [...new Set(byOwner)];
    if (!buildName) return [];
    const byName = byResource.get(resourceKey(entry.namespace, "Build", buildName)) ?? [];
    return [...new Set(byName.map(held => held.sha))];
  }
  const linked = new Map<string, OpenShiftWarning[]>();
  for (const entry of warnings) for (const sha of shasOf(entry)) push(linked, sha, entry);
  for (const [sha, list] of linked) linked.set(sha, list.sort(newestFirst));
  return linked;
}

export function sameWarnings(a: readonly OpenShiftWarning[], b: readonly OpenShiftWarning[]): boolean {
  return (
    a.length === b.length &&
    a.every((entry, i) => {
      const other = b[i];
      return other?.id === entry.id && other.count === entry.count && other.lastSeen === entry.lastSeen;
    })
  );
}

const RESOURCE_KINDS: ReadonlySet<string> = new Set<OpenShiftResourceKind>([
  "Build",
  "ImageStreamTag",
  "Deployment",
  "DeploymentConfig",
  "Pod",
  "ReplicaSet",
  "ReplicationController",
]);

export function resourceOfWarning(
  warning: OpenShiftWarning,
  commit: OpenShiftCommitData | null,
): OpenShiftResource | null {
  if (!RESOURCE_KINDS.has(warning.kind)) return null;
  const own = heldResourceOf(warning, commit);
  if (own) return own;
  return {
    id: `${warning.namespace}/${warning.kind}/${warning.name}`,
    kind: warning.kind as OpenShiftResourceKind,
    namespace: warning.namespace,
    name: warning.name,
    ...(warning.uid ? { uid: warning.uid } : {}),
    status: "unknown",
    imageRefs: [],
  };
}

export function heldResourceOf(
  warning: OpenShiftWarning,
  commit: OpenShiftCommitData | null | undefined,
): OpenShiftResource | undefined {
  return commit ? resourcesOf(commit).find(resource => sameObject(warning, resource)) : undefined;
}

export function isAboutPresentResource(
  warning: OpenShiftWarning,
  commit: OpenShiftCommitData | null | undefined,
  controllers: readonly OpenShiftControllerReference[],
): boolean {
  if (warning.kind === "ReplicaSet" || warning.kind === "ReplicationController")
    return (
      !warning.uid ||
      controllers.some(controller => controller.namespace === warning.namespace && controller.uid === warning.uid)
    );
  // One shown only from the cache (a Build OpenShift pruned) is no longer in the cluster either.
  return commit ? resourcesOf(commit).some(resource => !resource.cacheOnly && sameObject(warning, resource)) : false;
}

export const isWarnedNow = (
  resource: OpenShiftResource,
  warnings: readonly OpenShiftWarning[],
  isCached: (warning: OpenShiftWarning) => boolean,
) => !resource.cacheOnly && warningsAbout(resource, warnings).some(warning => !isCached(warning));

export const warningTarget = (warning: OpenShiftWarning) =>
  [warning.namespace, warning.reason, warning.kind, warning.name, warning.uid ?? ""].join("\u0000");

export function warningsAbout(resource: OpenShiftResource, warnings: readonly OpenShiftWarning[]): OpenShiftWarning[] {
  return warnings.filter(entry => sameObject(entry, resource));
}
