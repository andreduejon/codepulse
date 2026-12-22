/** OpenShift resources read from the cluster's objects: their status, commit and images, the commit map and the graph's badges. */
import type { GraphBadge, GraphStatusCounts, NamespaceMarker } from "../provider-model";
import {
  OPENSHIFT_WATCH_KINDS,
  type OpenShiftCommitData,
  type OpenShiftControllerReference,
  type OpenShiftInventoryKind,
  type OpenShiftListedInventory,
  type OpenShiftOwnerReference,
  type OpenShiftResource,
  type OpenShiftResourceKind,
  type OpenShiftStatus,
  type OpenShiftStatusRow,
} from "./types";
import type { OpenShiftWarning } from "./warnings";
import { isOpenShiftWatchGone, type OpenShiftWatchEvent } from "./watch";

type AnyObj = Record<string, unknown>;

export const isTerminalBuildStatus = (status: OpenShiftStatus) =>
  status === "pass" || status === "fail" || status === "cancelled";
export const normalizeOpenShiftServerUrl = (value: string) => value.trim().replace(/\/+$/, "");
export const openShiftApiUrl = (serverUrl: string, path: string) =>
  `${normalizeOpenShiftServerUrl(serverUrl)}${path.startsWith("/") ? path : `/${path}`}`;
export const obj = (value: unknown): AnyObj | null =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as AnyObj) : null;
export const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
export const str = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value : undefined;
export const metadata = (item: unknown): AnyObj => obj(obj(item)?.metadata) ?? {};
const labels = (item: unknown): AnyObj => obj(metadata(item).labels) ?? {};
export const annotation = (item: unknown, key: string) => str(obj(metadata(item).annotations)?.[key]);
export const labelValue = (item: unknown, key: string) => str(labels(item)[key]);

const ownerReferences = (item: unknown): OpenShiftOwnerReference[] =>
  arr(metadata(item).ownerReferences).flatMap(value => {
    const ref = obj(value);
    const kind = str(ref?.kind);
    const uid = str(ref?.uid);
    return kind && uid ? [{ kind, uid }] : [];
  });

const annotationBag = (value: unknown): AnyObj => {
  const parsed = obj(value);
  return obj(parsed?.annotations) ?? obj(obj(parsed?.metadata)?.annotations) ?? {};
};

/** Label first, then metadata / tag / nested image annotations. */
export const commitShaFromItem = (item: unknown, key: string): string | undefined =>
  labelValue(item, key) ??
  str(annotationBag(item)[key]) ??
  str(annotationBag(obj(item)?.tag)[key]) ??
  str(annotationBag(obj(item)?.image)[key]);

export function commitLabelSelector(key: string, shas: readonly string[]): string | null {
  const values = [...new Set(shas.map(sha => sha.toLowerCase()).filter(sha => /^[0-9a-f]{40,64}$/i.test(sha)))];
  // A label value holds at most 63 characters: a SHA-256 commit is only found by listing in full.
  return values.length === 0 || values.some(sha => sha.length > 63)
    ? null
    : `labelSelector=${encodeURIComponent(`${key} in (${values.join(",")})`)}`;
}

export function matchLabelsSelector(matchLabels: Record<string, string>): string | null {
  const parts = Object.entries(matchLabels).filter(([name, value]) => name && value);
  return parts.length === 0
    ? null
    : `labelSelector=${encodeURIComponent(parts.map(([name, value]) => `${name}=${value}`).join(","))}`;
}

function nonEmptyStrings(raw: AnyObj | null): Record<string, string> | undefined {
  if (!raw) return undefined;
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(raw)) if (typeof value === "string" && value) out[name] = value;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** The labels a workload's pods carry: a Deployment's `selector.matchLabels`, a DeploymentConfig's flat `selector`. */
const podSelectorFrom = (kind: "Deployment" | "DeploymentConfig", item: unknown) => {
  const selector = obj(obj(obj(item)?.spec)?.selector);
  return nonEmptyStrings(kind === "DeploymentConfig" ? selector : obj(selector?.matchLabels));
};

export function imageTokens(ref: string | undefined): string[] {
  if (!ref) return [];
  const out = new Set<string>([ref]);
  const digest = ref.match(/sha256:[a-fA-F0-9]+/)?.[0];
  if (digest) out.add(digest);
  const tail = ref.split("/").at(-1);
  if (tail) out.add(tail);
  return [...out];
}

/** Replicas a Deployment or DeploymentConfig asks for: 1 when unset, 0 for a DeploymentConfig in test mode. */
const desiredReplicas = (spec: AnyObj) =>
  spec.test === true ? 0 : typeof spec.replicas === "number" ? spec.replicas : 1;

function workloadStatus(item: unknown): OpenShiftStatus {
  const md = metadata(item);
  const spec = obj(obj(item)?.spec) ?? {};
  const status = obj(obj(item)?.status) ?? {};
  const conditions = arr(status.conditions).map(c => obj(c) ?? {});
  const generation = typeof md.generation === "number" ? md.generation : null;
  const observedGeneration = typeof status.observedGeneration === "number" ? status.observedGeneration : null;
  if (generation !== null && observedGeneration !== null && observedGeneration < generation)
    return spec.paused === true ? "unknown" : "running";

  const hasCondition = (types: string[], expectedStatus: string) =>
    conditions.some(c => types.includes(String(c.type)) && c.status === expectedStatus);
  if (hasCondition(["Failed", "Degraded", "ReplicaFailure"], "True") || hasCondition(["Progressing"], "False"))
    return "fail";

  const num = (v: unknown) => (typeof v === "number" ? v : 0);
  const desired = desiredReplicas(spec);
  const hasReplicaStatus = (["replicas", "updatedReplicas", "availableReplicas", "unavailableReplicas"] as const).some(
    f => typeof status[f] === "number",
  );
  if (desired === 0 || hasReplicaStatus) {
    const unavailable =
      typeof status.unavailableReplicas === "number"
        ? status.unavailableReplicas
        : desired === 0
          ? 0
          : Math.max(desired - num(status.availableReplicas), 0);
    return num(status.replicas) === desired &&
      num(status.updatedReplicas) === desired &&
      num(status.availableReplicas) === desired &&
      unavailable === 0
      ? "pass"
      : "running";
  }

  if (hasCondition(["Available", "Complete", "Completed"], "True")) return "pass";
  if (hasCondition(["Progressing", "Pending"], "True") || hasCondition(["Available"], "False")) return "running";
  return "unknown";
}

const FATAL_WAITING_REASONS = new Set([
  "CrashLoopBackOff",
  "ImagePullBackOff",
  "ErrImagePull",
  "CreateContainerError",
  "CreateContainerConfigError",
  "InvalidImageName",
  "RunContainerError",
]);

/** A container that makes its Pod fail: waiting on a fatal reason, or ended with a non-zero exit code. */
function isFatalContainer(container: unknown): boolean {
  const state = obj(obj(container)?.state) ?? {};
  const waitingReason = str(obj(state.waiting)?.reason);
  const terminated = obj(state.terminated);
  return (
    (waitingReason !== undefined && FATAL_WAITING_REASONS.has(waitingReason)) ||
    (terminated?.reason !== "Completed" && typeof terminated?.exitCode === "number" && terminated.exitCode !== 0)
  );
}

function podStatus(pod: unknown): OpenShiftStatus {
  if (str(metadata(pod).deletionTimestamp)) return "unknown";
  const status = obj(obj(pod)?.status) ?? {};
  const containers = [...arr(status.initContainerStatuses), ...arr(status.containerStatuses)];
  if (containers.some(isFatalContainer)) return "fail";
  const phase = str(status.phase);
  if (phase === "Failed") return "fail";
  if (phase === "Succeeded") return "pass";
  if (phase === "Pending") return "running";
  if (phase === "Running")
    return obj(arr(status.conditions).find(c => obj(c)?.type === "Ready"))?.status === "True" ? "pass" : "running";
  return "unknown";
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** One thing a resource's status says is wrong: `waiting  CrashLoopBackOff  back-off 5m0s restarting…`. */
export type { OpenShiftStatusRow } from "./types";

/** Workload conditions in the state that says something is wrong; the healthy ones are left out. */
const PROBLEM_CONDITIONS: Record<string, string> = {
  Available: "False",
  Progressing: "False",
  ReplicaFailure: "True",
  Failed: "True",
  Degraded: "True",
};

/** `OOMKilled · exit 137`, `Error · exit 1`: how a container run ended. */
const endedText = (terminated: AnyObj) =>
  `${str(terminated.reason) ?? "Error"}${typeof terminated.exitCode === "number" ? ` · exit ${terminated.exitCode}` : ""}`;

/**
 * Why a resource is unhealthy, from its status, which outlives its events (3 hours): what a Pod's containers wait on
 * or how they ended, its conditions that are False, a workload's failing conditions, a Build's failure.
 */
export function openShiftStatusRows(kind: OpenShiftResourceKind, object: unknown): OpenShiftStatusRow[] {
  const status = obj(obj(object)?.status);
  if (!status) return [];
  const row = (label: string, reason: string | undefined, message: unknown): OpenShiftStatusRow => ({
    status: label,
    reason: reason ?? "",
    message: str(message) ?? "",
  });
  if (kind === "Pod") {
    const rows: OpenShiftStatusRow[] = [];
    const podReason = str(status.reason);
    if (podReason) rows.push(row(str(status.phase) ?? "Pod", podReason, status.message));
    const containers = [...arr(status.initContainerStatuses), ...arr(status.containerStatuses)].map(c => obj(c) ?? {});
    const label = (text: string, c: AnyObj) => (containers.length > 1 && str(c.name) ? `${text} ${c.name}` : text);
    for (const c of containers) {
      const state = obj(c.state) ?? {};
      const waiting = obj(state.waiting);
      if (waiting) rows.push(row(label("waiting", c), str(waiting.reason), waiting.message));
      const ended = obj(state.terminated);
      if (ended) rows.push(row(label("ended", c), endedText(ended), ended.message));
      const lastRun = obj(obj(c.lastState)?.terminated);
      const restarts = typeof c.restartCount === "number" ? c.restartCount : 0;
      if (lastRun)
        rows.push(
          row(
            label("last run", c),
            [endedText(lastRun), restarts > 0 ? plural(restarts, "restart") : ""].filter(Boolean).join(" · "),
            lastRun.message,
          ),
        );
    }
    for (const c of arr(status.conditions).map(v => obj(v) ?? {}))
      if (c.status === "False") rows.push(row(`${c.type} False`, str(c.reason), c.message));
    return rows;
  }
  if (kind === "Deployment" || kind === "DeploymentConfig")
    return arr(status.conditions)
      .map(v => obj(v) ?? {})
      .filter(c => PROBLEM_CONDITIONS[String(c.type)] === c.status)
      .map(c => row(`${c.type} ${c.status}`, str(c.reason), c.message));
  if (kind === "Build" && buildStatus(object) === "fail") {
    // Its reason is optional: without one, the phase says it failed.
    const phase = str(status.phase) ?? "Failed";
    return [row(phase, str(status.reason) ?? phase, status.message)];
  }
  return [];
}

const BUILD_PHASE_STATUS: Record<string, OpenShiftStatus> = {
  Complete: "pass",
  Running: "running",
  Pending: "running",
  New: "running",
  Failed: "fail",
  Error: "fail",
  Cancelled: "cancelled",
};

/** A Build's status from its object's phase. */
export const buildStatus = (build: unknown): OpenShiftStatus =>
  BUILD_PHASE_STATUS[str(obj(obj(build)?.status)?.phase) ?? ""] ?? "unknown";

function baseResource(
  kind: OpenShiftResource["kind"],
  namespace: string,
  item: unknown,
): Omit<OpenShiftResource, "status" | "imageRefs"> {
  const md = metadata(item);
  const name = str(md.name) ?? "unknown";
  return {
    id: `${kind}:${namespace}:${name}`,
    kind,
    namespace,
    name,
    uid: str(md.uid),
    ownerReferences: ownerReferences(item),
    terminating: str(md.deletionTimestamp) !== undefined,
    updatedAt: str(md.creationTimestamp) ?? null,
    labels: nonEmptyStrings(labels(item)),
  };
}

export const matchesPodSelector = (
  podLabels: Record<string, string> | undefined,
  selector: Record<string, string> | undefined,
): boolean =>
  !!selector &&
  Object.keys(selector).length > 0 &&
  Object.entries(selector).every(([name, value]) => podLabels?.[name] === value);

/** A failing resource's status rows, kept without its object. */
function failingRows(status: OpenShiftStatus, kind: OpenShiftResourceKind, item: unknown): Partial<OpenShiftResource> {
  if (status !== "fail") return {};
  const rows = openShiftStatusRows(kind, item);
  return rows.length > 0 ? { statusRows: rows } : {};
}

export function extractBuild(namespace: string, item: unknown, annotationKey: string): OpenShiftResource | null {
  const commitSha = commitShaFromItem(item, annotationKey);
  if (!commitSha) return null;
  const ref =
    str(obj(obj(item)?.status)?.outputDockerImageReference) ?? str(obj(obj(obj(obj(item)?.spec)?.output)?.to)?.name);
  return {
    ...baseResource("Build", namespace, item),
    status: buildStatus(item),
    imageRefs: imageTokens(ref),
    commitSha,
    object: item,
  };
}

export function extractImageStreamTag(
  namespace: string,
  item: unknown,
  annotationKey: string,
): OpenShiftResource | null {
  const commitSha = commitShaFromItem(item, annotationKey);
  if (!commitSha) return null;
  const image = obj(obj(item)?.image);
  const ref = str(image?.dockerImageReference);
  const digest = str(obj(image?.metadata)?.name) ?? ref;
  return {
    ...baseResource("ImageStreamTag", namespace, item),
    status: digest?.includes("sha256:") ? "pass" : "unknown",
    imageRefs: imageTokens(ref),
    commitSha,
  };
}

const containerImages = (spec: unknown): string[] =>
  arr(obj(obj(spec)?.template)?.spec ? obj(obj(obj(spec)?.template)?.spec)?.containers : obj(spec)?.containers).flatMap(
    c => imageTokens(str(obj(c)?.image)),
  );

export function extractWorkload(
  kind: "Deployment" | "DeploymentConfig",
  namespace: string,
  item: unknown,
  annotationKey: string,
): OpenShiftResource {
  const status = workloadStatus(item);
  return {
    ...baseResource(kind, namespace, item),
    status,
    ...failingRows(status, kind, item),
    scaledToZero: desiredReplicas(obj(obj(item)?.spec) ?? {}) === 0 || undefined,
    imageRefs: containerImages(obj(item)?.spec),
    commitSha: commitShaFromItem(item, annotationKey),
    podSelector: podSelectorFrom(kind, item),
  };
}

/** A Pod: its own commit label or annotation (under `annotationKey`) first, else its image or workload matches it. */
export function extractPod(namespace: string, item: unknown, annotationKey?: string): OpenShiftResource {
  const statuses = arr(obj(obj(item)?.status)?.containerStatuses);
  const imageRefs = statuses.flatMap(s => [...imageTokens(str(obj(s)?.image)), ...imageTokens(str(obj(s)?.imageID))]);
  const status = podStatus(item);
  const commitSha = annotationKey ? commitShaFromItem(item, annotationKey) : undefined;
  return {
    ...baseResource("Pod", namespace, item),
    status,
    imageRefs,
    ...(commitSha ? { commitSha } : {}),
    ...failingRows(status, "Pod", item),
  };
}

export function resourceFromWatchObject(object: unknown, annotationKey: string): OpenShiftResource | null {
  const kind = str(obj(object)?.kind);
  const namespace = str(metadata(object).namespace);
  if (!kind || !namespace) return null;
  if (kind === "Deployment" || kind === "DeploymentConfig")
    return extractWorkload(kind, namespace, object, annotationKey);
  return kind === "Pod" ? extractPod(namespace, object, annotationKey) : null;
}

export function applyOpenShiftWatchEvent(
  listed: OpenShiftListedInventory,
  event: OpenShiftWatchEvent,
  annotationKey: string,
): "gone" | "applied" | "ignored" {
  if (isOpenShiftWatchGone(event)) return "gone";
  if (event.type === "BOOKMARK" || event.type === "ERROR") return "ignored";
  const resource = resourceFromWatchObject(event.object, annotationKey);
  if (!resource || !(OPENSHIFT_WATCH_KINDS as readonly string[]).includes(resource.kind)) return "ignored";
  if (event.type === "DELETED") {
    listed.resources = listed.resources.filter(item => item.id !== resource.id);
    return "applied";
  }
  if (event.type !== "ADDED" && event.type !== "MODIFIED") return "ignored";
  const index = listed.resources.findIndex(item => item.id === resource.id);
  if (index >= 0) listed.resources[index] = resource;
  else listed.resources.push(resource);
  return "applied";
}

const KIND_PATH: Record<OpenShiftInventoryKind, (encoded: string) => string> = {
  Build: ns => `/apis/build.openshift.io/v1/namespaces/${ns}/builds`,
  ImageStreamTag: ns => `/apis/image.openshift.io/v1/namespaces/${ns}/imagestreamtags`,
  Deployment: ns => `/apis/apps/v1/namespaces/${ns}/deployments`,
  ReplicaSet: ns => `/apis/apps/v1/namespaces/${ns}/replicasets`,
  DeploymentConfig: ns => `/apis/apps.openshift.io/v1/namespaces/${ns}/deploymentconfigs`,
  ReplicationController: ns => `/api/v1/namespaces/${ns}/replicationcontrollers`,
  Pod: ns => `/api/v1/namespaces/${ns}/pods`,
};

/** A namespace's list path for a kind of resource. */
export const buildPath = (encoded: string, kind: OpenShiftInventoryKind) => KIND_PATH[kind](encoded);
export const openShiftKindPath = (namespace: string, kind: OpenShiftInventoryKind) =>
  buildPath(encodeURIComponent(namespace), kind);

export function extractController(
  kind: OpenShiftControllerReference["kind"],
  namespace: string,
  item: unknown,
): OpenShiftControllerReference | null {
  const uid = str(metadata(item).uid);
  if (!uid) return null;
  const createdAt = str(metadata(item).creationTimestamp);
  return { kind, namespace, uid, ...(createdAt ? { createdAt } : {}), ownerReferences: ownerReferences(item) };
}

export function openShiftBuildLogUrl(serverUrl: string, namespace: string, buildName: string, follow = false): string {
  const path = `${buildPath(encodeURIComponent(namespace), "Build")}/${encodeURIComponent(buildName)}/log`;
  return openShiftApiUrl(serverUrl, follow ? `${path}?follow=true` : path);
}

export function openShiftPodLogUrl(
  serverUrl: string,
  namespace: string,
  podName: string,
  container?: string,
  follow = false,
): string {
  const params = new URLSearchParams();
  if (container) params.set("container", container);
  if (follow) params.set("follow", "true");
  const query = params.toString();
  const path = `${buildPath(encodeURIComponent(namespace), "Pod")}/${encodeURIComponent(podName)}/log`;
  return openShiftApiUrl(serverUrl, query ? `${path}?${query}` : path);
}

const NS_LIST_KEY: Partial<
  Record<OpenShiftResource["kind"], keyof Omit<OpenShiftCommitData["namespaces"][number], "namespace">>
> = {
  Build: "builds",
  ImageStreamTag: "imageStreamTags",
  Deployment: "deployments",
  DeploymentConfig: "deploymentConfigs",
  Pod: "pods",
};

function add(nsMap: Map<string, OpenShiftCommitData>, sha: string, resource: OpenShiftResource) {
  sha = sha.toLowerCase();
  const data = nsMap.get(sha) ?? { sha, namespaces: [], liveFetched: false };
  let ns = data.namespaces.find(n => n.namespace === resource.namespace);
  if (!ns) {
    ns = {
      namespace: resource.namespace,
      builds: [],
      imageStreamTags: [],
      deployments: [],
      deploymentConfigs: [],
      pods: [],
    };
    data.namespaces.push(ns);
  }
  const target = ns[NS_LIST_KEY[resource.kind] ?? "pods"];
  if (!target.some(existing => existing.id === resource.id)) target.push(resource);
  nsMap.set(sha, data);
}

const inventoryKey = (namespace: string, kind: string, uid: string) => `${namespace}:${kind}:${uid}`;
const imageDigests = (ref: string) => ref.match(/(?:sha256:)[a-fA-F0-9]+/g) ?? [];

export function buildOpenShiftCommitMap(
  resources: OpenShiftResource[],
  controllers: OpenShiftControllerReference[] = [],
): Map<string, OpenShiftCommitData> {
  const map = new Map<string, OpenShiftCommitData>();
  const tokensBySha = new Map<string, Set<string>>();
  const matchedPods: { sha: string; pod: OpenShiftResource }[] = [];
  const controllerByUid = new Map(controllers.map(c => [inventoryKey(c.namespace, c.kind, c.uid), c]));
  const workloadByUid = new Map(
    resources.flatMap(r =>
      r.uid && (r.kind === "Deployment" || r.kind === "DeploymentConfig")
        ? [[inventoryKey(r.namespace, r.kind, r.uid), r] as const]
        : [],
    ),
  );
  // Terminating pods are omitted even when explicitly annotated or matched.
  const shown = resources.filter(r => !(r.kind === "Pod" && r.terminating));
  for (const r of shown) {
    if (!r.commitSha) continue;
    add(map, r.commitSha, r);
    const digests = new Set(r.imageRefs.flatMap(imageDigests));
    // More than one image (a pod's or workload's sidecar) may be shared with other applications: none of them tells.
    if (digests.size > 1) continue;
    const set = tokensBySha.get(r.commitSha) ?? new Set<string>();
    for (const token of digests) set.add(token);
    tokensBySha.set(r.commitSha, set);
  }
  for (const r of shown) {
    if (r.commitSha) continue;
    // The commits its image is from: during a rollout an old pod still matches the Deployment's selector, but runs
    // the previous commit's image, so a known image wins over the selector.
    const digests = r.imageRefs.flatMap(imageDigests);
    const byImage = new Set(
      [...tokensBySha].filter(([, tokens]) => digests.some(ref => tokens.has(ref))).map(([sha]) => sha),
    );
    if (r.kind === "Pod") {
      for (const deploy of resources) {
        if (
          (deploy.kind !== "Deployment" && deploy.kind !== "DeploymentConfig") ||
          !deploy.commitSha ||
          deploy.namespace !== r.namespace
        )
          continue;
        if (!matchesPodSelector(r.labels, deploy.podSelector) || (byImage.size > 0 && !byImage.has(deploy.commitSha)))
          continue;
        add(map, deploy.commitSha, { ...r, commitSha: deploy.commitSha });
        matchedPods.push({ sha: deploy.commitSha, pod: r });
      }
    }
    for (const sha of byImage) {
      add(map, sha, r);
      if (r.kind === "Pod") matchedPods.push({ sha, pod: r });
    }
  }
  for (const { sha, pod } of matchedPods) {
    for (const podOwner of pod.ownerReferences ?? []) {
      const workloadKind =
        podOwner.kind === "ReplicaSet"
          ? "Deployment"
          : podOwner.kind === "ReplicationController"
            ? "DeploymentConfig"
            : null;
      if (!workloadKind) continue;
      const controller = controllerByUid.get(inventoryKey(pod.namespace, podOwner.kind, podOwner.uid));
      if (!controller) continue;
      for (const owner of controller.ownerReferences) {
        if (owner.kind !== workloadKind) continue;
        const workload = workloadByUid.get(inventoryKey(pod.namespace, workloadKind, owner.uid));
        if (workload) add(map, sha, workload);
      }
    }
  }
  return map;
}

const statusCounts = (resources: readonly OpenShiftResource[]): GraphStatusCounts => ({
  failCount: resources.filter(r => r.status === "fail").length,
  runningCount: resources.filter(r => r.status === "running").length,
  passCount: resources.filter(r => r.status === "pass").length,
  // Neutral, as CI counts its cancelled runs: a grey chip.
  unknownCount: resources.filter(r => r.status === "unknown" || r.status === "cancelled").length,
});

const worstStatus = (c: GraphStatusCounts): GraphBadge["badge"] =>
  c.failCount > 0 ? "fail" : c.runningCount > 0 ? "running" : c.unknownCount > 0 ? "unknown" : "pass";

const MARKER_RANK: Record<NamespaceMarker["state"], number> = { live: 0, rolling: 1, fail: 2 };

/**
 * The namespaces each commit runs in now, from the listed Deployments and DeploymentConfigs (every one in the
 * namespace, not only the fetch window): ready is `live`, a rollout in progress `rolling`, a failing one `fail`.
 * One marker per namespace and commit, the most telling state winning; in the configured namespace order.
 */
export function buildOpenShiftNamespaceMarkers(
  resources: readonly OpenShiftResource[],
  namespaces: readonly string[],
): Map<string, NamespaceMarker[]> {
  const byCommit = new Map<string, Map<string, NamespaceMarker["state"]>>();
  for (const r of resources) {
    if ((r.kind !== "Deployment" && r.kind !== "DeploymentConfig") || !r.commitSha || r.terminating || r.scaledToZero)
      continue;
    const state = r.status === "pass" ? "live" : r.status === "running" ? "rolling" : r.status;
    // Only a Build is ever cancelled; a workload's unknown state marks nothing.
    if (state === "unknown" || state === "cancelled") continue;
    const sha = r.commitSha.toLowerCase();
    const states = byCommit.get(sha) ?? new Map<string, NamespaceMarker["state"]>();
    const prev = states.get(r.namespace);
    if (!prev || MARKER_RANK[state] > MARKER_RANK[prev]) states.set(r.namespace, state);
    byCommit.set(sha, states);
  }
  const order = (ns: string) => {
    const i = namespaces.indexOf(ns);
    return i < 0 ? namespaces.length : i;
  };
  return new Map(
    [...byCommit].map(([sha, states]) => [
      sha,
      [...states]
        .map(([namespace, state]) => ({ namespace, state }))
        .sort((a, b) => order(a.namespace) - order(b.namespace) || a.namespace.localeCompare(b.namespace)),
    ]),
  );
}

/** OpenShift's own counts on a graph badge (`GraphBadge.counts`), each only above zero. */
export interface OpenShiftBadgeCounts {
  /** Its resources only the cache has: the cluster no longer lists them (Resources, muted). */
  cached?: number;
  /** What its failing resources' status says is wrong (Events, red). */
  failures?: number;
  /** The warnings the cluster still reports (Events, the warning color). */
  warnings?: number;
  /** The Normal events the cluster lists now (Events, green). */
  normal?: number;
  /** Its events shown from the cache: a warning OpenShift deleted, or one about a resource that is gone (Events, muted). */
  cachedEvents?: number;
}
/** A badge's OpenShift counts. */
export const openShiftBadgeCounts = (badge: GraphBadge | undefined): OpenShiftBadgeCounts => badge?.counts ?? {};

/**
 * A commit's badges: the status counts of what the cluster lists now, and how many resources only the cache has;
 * the warnings the cluster still reports, and how many only the cache has (`isCachedWarning`; by default none).
 */
export function buildOpenShiftGraphBadges(
  data: Map<string, OpenShiftCommitData>,
  isCachedWarning: (sha: string, warning: OpenShiftWarning) => boolean = () => false,
  /** A Normal event or a failure: cached only when what it is about is gone. */
  isAboutGoneResource: (sha: string, event: OpenShiftWarning) => boolean = () => false,
): Map<string, GraphBadge> {
  const badges = new Map<string, GraphBadge>();
  for (const [sha, entry] of data) {
    const resources = entry.namespaces.flatMap(ns => [
      ...ns.pods,
      ...ns.deployments,
      ...ns.deploymentConfigs,
      ...ns.builds,
      ...ns.imageStreamTags,
    ]);
    const warnings = entry.warnings ?? [];
    const normal = entry.normalEvents ?? [];
    // A failure is the status of what it is about: shown from the cache once that is gone (a pruned Build).
    const failures = entry.failures ?? [];
    if (resources.length === 0 && warnings.length === 0 && normal.length === 0) continue;
    const cachedWarnings = warnings.filter(w => isCachedWarning(sha, w)).length;
    const goneNormal = normal.filter(e => isAboutGoneResource(sha, e)).length;
    const goneFailures = failures.filter(f => isAboutGoneResource(sha, f)).length;
    const listed = resources.filter(r => !r.cacheOnly);
    const totals = statusCounts(resources);
    const badge = worstStatus(totals);
    const counts = Object.fromEntries(
      Object.entries({
        cached: resources.length - listed.length,
        failures: failures.length - goneFailures,
        warnings: warnings.length - cachedWarnings,
        normal: normal.length - goneNormal,
        cachedEvents: cachedWarnings + goneNormal + goneFailures,
      }).filter(([, n]) => n > 0),
    );
    badges.set(sha, {
      sha,
      badge,
      ...totals,
      resourceCount: resources.length,
      lanes: { live: statusCounts(listed) },
      latestRunAt: "",
      latestStatus: badge,
      ...(Object.keys(counts).length > 0 ? { counts } : {}),
    });
  }
  return badges;
}
