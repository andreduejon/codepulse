import { isAbortError } from "../../core/abort";
import { debugError } from "../../core/banner";
import { type Limit, limiter } from "../../core/limited";
import { OPENSHIFT_BANNER } from "../../core/openshift/banner";
import {
  arr,
  buildOpenShiftCommitMap,
  buildPath,
  commitLabelSelector,
  commitShaFromItem,
  extractBuild,
  extractController,
  extractImageStreamTag,
  extractPod,
  extractWorkload,
  labelValue,
  matchLabelsSelector,
  metadata,
  obj,
  openShiftApiUrl,
  str,
} from "../../core/openshift/resources";
import type {
  OpenShiftClusterConfig,
  OpenShiftControllerReference,
  OpenShiftEvent,
  OpenShiftFetchOptions,
  OpenShiftInventoryFailure,
  OpenShiftInventoryKind,
  OpenShiftInventoryMode,
  OpenShiftInventoryResult,
  OpenShiftListedInventory,
  OpenShiftResource,
  OpenShiftWatchResult,
} from "../../core/openshift/types";
import { isValidOpenShiftNamespace } from "../../core/openshift/validation";
import type { OpenShiftWarning, OpenShiftWarningList } from "../../core/openshift/warnings";
import { isOpenShiftWatchGone, type OpenShiftWatchEvent, parseOpenShiftWatchBuffer } from "../../core/openshift/watch";
import { failureOf, ProviderAuthError, type ProviderFailure } from "../../core/provider-failure";
import { fetchWithRetry, fetchWithTimeout } from "../http";

const FETCH_OPTS = { timeoutMs: 15000, attempts: 2, retryDelayMs: 500, timeoutMessage: OPENSHIFT_BANNER.timeout };
export const MAX_LIST_PAGES = 100;
export const MAX_LIST_ITEMS = 50_000;
const LIVE_KINDS: OpenShiftInventoryKind[] = [
  "Deployment",
  "ReplicaSet",
  "DeploymentConfig",
  "ReplicationController",
  "Pod",
];
const ALL_KINDS: OpenShiftInventoryKind[] = ["Build", "ImageStreamTag", ...LIVE_KINDS];

class OpenShiftListError extends Error {
  constructor(
    message: string,
    readonly items: unknown[],
    /** The kind of the failure it wraps (an expired token), for failureOf. */
    readonly failure?: ProviderFailure,
    /** The HTTP status that ended the list, when the server answered with one. */
    readonly status?: number,
  ) {
    super(message);
    this.name = "OpenShiftListError";
  }
}

export const isOpenShiftAuthStatus = (status: number) => status === 401;

/**
 * The build list and the warnings read their namespaces side by side, the pages they ask of one server at most this
 * many at once, both lists together.
 */
const LIST_SLOTS = 4;
const listLimits = new Map<string, Limit>();
function listLimit(serverUrl: string): Limit {
  const limit = listLimits.get(serverUrl) ?? limiter(LIST_SLOTS);
  listLimits.set(serverUrl, limit);
  return limit;
}
const unlimited: Limit = work => work();
/** The server's list limit, where a refused token stops the rest: it stops them before its slot frees for the next. */
function stoppingLimit(serverUrl: string, stop: AbortController): Limit {
  const limit = listLimit(serverUrl);
  return work =>
    limit(async () => {
      try {
        return await work();
      } catch (err) {
        if (failureOf(err) === "auth") stop.abort();
        throw err;
      }
    });
}

function openshiftInventoryBanner(failures: OpenShiftInventoryFailure[], successfulRequests: number): string | null {
  if (failures.length === 0) return null;
  if (failures.every(f => f.error.startsWith("Invalid OpenShift namespace"))) return OPENSHIFT_BANNER.invalidNamespace;
  return successfulRequests === 0 ? OPENSHIFT_BANNER.inventoryFailed : OPENSHIFT_BANNER.inventoryPartial;
}

async function openShiftRequest(
  serverUrl: string,
  token: string,
  path: string,
  accept: string,
  signal?: AbortSignal,
): Promise<Response> {
  const res = await fetchWithRetry(
    openShiftApiUrl(serverUrl, path),
    { signal, headers: { Authorization: `Bearer ${token}`, Accept: accept } },
    FETCH_OPTS,
    "OpenShift",
  );
  if (isOpenShiftAuthStatus(res.status)) throw new ProviderAuthError(OPENSHIFT_BANNER.tokenExpired);
  return res;
}

async function fetchList(
  serverUrl: string,
  token: string,
  path: string,
  signal?: AbortSignal,
  query?: string | null,
  limit: Limit = unlimited,
): Promise<{ items: unknown[]; resourceVersion: string }> {
  const items: unknown[] = [];
  const seenTokens = new Set<string>();
  let continueToken: string | null = null;
  let resourceVersion = "0";

  for (let page = 1; page <= MAX_LIST_PAGES; page++) {
    try {
      const params = new URLSearchParams(query ?? "");
      if (continueToken) params.set("continue", continueToken);
      const pageQuery = params.toString();
      const suffix = pageQuery ? (path.includes("?") ? `&${pageQuery}` : `?${pageQuery}`) : "";
      const body = await limit(async () => {
        signal?.throwIfAborted();
        const res = await openShiftRequest(serverUrl, token, `${path}${suffix}`, "application/json", signal);
        if (!res.ok)
          throw new OpenShiftListError(`OpenShift ${path} failed: ${res.status}`, items, undefined, res.status);
        return obj(await res.json());
      });
      const pageItems = arr(body?.items);
      const remaining = MAX_LIST_ITEMS - items.length;
      items.push(...pageItems.slice(0, Math.max(0, remaining)));
      const meta = obj(body?.metadata);
      resourceVersion = str(meta?.resourceVersion) ?? resourceVersion;
      const nextToken = str(meta?.continue)?.trim() || null;

      if (pageItems.length > remaining)
        throw new OpenShiftListError(`OpenShift ${path} inventory truncated after ${MAX_LIST_ITEMS} items`, items);
      if (!nextToken) return { items, resourceVersion };
      if (items.length >= MAX_LIST_ITEMS)
        throw new OpenShiftListError(`OpenShift ${path} inventory truncated after ${MAX_LIST_ITEMS} items`, items);
      if (seenTokens.has(nextToken))
        throw new OpenShiftListError(`OpenShift ${path} pagination token repeated after ${page} pages`, items);
      if (page === MAX_LIST_PAGES)
        throw new OpenShiftListError(`OpenShift ${path} inventory truncated after ${MAX_LIST_PAGES} pages`, items);
      seenTokens.add(nextToken);
      continueToken = nextToken;
    } catch (err) {
      if (isAbortError(err, signal) || err instanceof OpenShiftListError) throw err;
      throw new OpenShiftListError(err instanceof Error ? err.message : String(err), items, failureOf(err));
    }
  }
  throw new OpenShiftListError(`OpenShift ${path} inventory truncated after ${MAX_LIST_PAGES} pages`, items);
}

async function fetchTextLog(serverUrl: string, token: string, path: string, signal?: AbortSignal): Promise<string> {
  const res = await openShiftRequest(serverUrl, token, path, "text/plain, */*", signal);
  if (!res.ok) throw new Error(`OpenShift ${path} failed: ${res.status}`);
  return res.text();
}

export const fetchOpenShiftBuildLog = (
  serverUrl: string,
  token: string,
  namespace: string,
  buildName: string,
  signal?: AbortSignal,
) =>
  fetchTextLog(
    serverUrl,
    token,
    `${buildPath(encodeURIComponent(namespace), "Build")}/${encodeURIComponent(buildName)}/log`,
    signal,
  );

export const fetchOpenShiftPodLog = (
  serverUrl: string,
  token: string,
  namespace: string,
  podName: string,
  container?: string,
  signal?: AbortSignal,
) =>
  fetchTextLog(
    serverUrl,
    token,
    `${buildPath(encodeURIComponent(namespace), "Pod")}/${encodeURIComponent(podName)}/log${container ? `?container=${encodeURIComponent(container)}` : ""}`,
    signal,
  );

/** The server ends a watch after this, and one quiet for `WATCH_SILENCE_MS` ends here: either way it starts again. */
const WATCH_TIMEOUT_SECONDS = 300;
/**
 * A watch with no event or bookmark for this long is taken as a connection lost without a word (a VPN that dropped, a
 * laptop that slept): ended as `quiet`, so it starts again from the last version it heard.
 */
const WATCH_SILENCE_MS = 150_000;
/**
 * A watch or a followed log whose answer doesn't start within this fails: the cluster answers at once, even when the
 * stream then stays quiet, so a connection that is gone is found soon, not after the silence limit.
 */
const STREAM_HEADERS_MS = 15_000;

export async function watchOpenShiftStream(
  serverUrl: string,
  token: string,
  path: string,
  resourceVersion: string,
  signal: AbortSignal,
  onEvent: (event: OpenShiftWatchEvent) => void,
  silenceMs = WATCH_SILENCE_MS,
  headersMs = STREAM_HEADERS_MS,
): Promise<OpenShiftWatchResult> {
  const url = openShiftApiUrl(
    serverUrl,
    `${path}?watch=true&allowWatchBookmarks=true&timeoutSeconds=${WATCH_TIMEOUT_SECONDS}&resourceVersion=${encodeURIComponent(resourceVersion)}`,
  );
  let res: Response;
  try {
    res = await fetchWithTimeout(
      url,
      { signal, headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } },
      {
        timeoutMs: silenceMs,
        headersTimeoutMs: headersMs,
        attempts: 1,
        retryDelayMs: 0,
        timeoutMessage: OPENSHIFT_BANNER.timeout,
      },
    );
  } catch (err) {
    if (isAbortError(err, signal)) return "end";
    throw err;
  }
  if (!res.ok) {
    // Unread, it would keep its connection open.
    await res.body?.cancel().catch(() => {});
    if (res.status === 410) return "gone";
    if (isOpenShiftAuthStatus(res.status)) return "auth";
    if (res.status === 403) return "forbidden";
    throw new Error(`OpenShift ${path} watch failed: ${res.status}`);
  }
  const reader = res.body?.getReader();
  if (!reader) return "end";
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      const parsed = parseOpenShiftWatchBuffer(buffer + decoder.decode(value, { stream: true }));
      buffer = parsed.rest;
      for (const event of parsed.events) {
        if (isOpenShiftWatchGone(event)) return "gone";
        onEvent(event);
      }
    }
  } catch (err) {
    if (isAbortError(err, signal)) return "end";
    if (err instanceof Error && err.message === OPENSHIFT_BANNER.timeout) return "quiet";
    throw err;
  } finally {
    // A watch that ends before its body does (gone, quiet) closes its connection now, not when the caller aborts.
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return "end";
}

export async function followOpenShiftLog(
  url: string,
  token: string,
  signal: AbortSignal,
  onChunk: (text: string) => void,
  headersMs = STREAM_HEADERS_MS,
): Promise<void> {
  // A log can be quiet for long (a build waiting on a step): only the wait for the answer to start has a limit.
  const res = await fetchWithTimeout(
    url,
    { signal, headers: { Authorization: `Bearer ${token}`, Accept: "text/plain, */*" } },
    {
      timeoutMs: Number.POSITIVE_INFINITY,
      headersTimeoutMs: headersMs,
      attempts: 1,
      retryDelayMs: 0,
      timeoutMessage: OPENSHIFT_BANNER.timeout,
    },
  );
  if (!res.ok) await res.body?.cancel().catch(() => {});
  if (isOpenShiftAuthStatus(res.status)) throw new ProviderAuthError(OPENSHIFT_BANNER.tokenExpired);
  if (!res.ok) throw new Error(`OpenShift log follow failed: ${res.status}`);
  onChunk("");
  const reader = res.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      const text = decoder.decode(value, { stream: true });
      if (text) onChunk(text);
    }
  } catch (err) {
    if (isAbortError(err, signal)) return;
    throw err;
  } finally {
    reader.releaseLock();
  }
}

type InventoryRequest = {
  kind: OpenShiftInventoryKind;
  path: string;
  query?: string | null;
  extract: (items: unknown[]) => OpenShiftResource[] | OpenShiftControllerReference[];
};
type ListAcc = {
  resources: OpenShiftResource[];
  controllers: OpenShiftControllerReference[];
  failures: OpenShiftInventoryFailure[];
  successfulRequests: number;
  authFailed: boolean;
  resourceVersions: Map<string, string>;
};
type NsCtx = {
  config: OpenShiftClusterConfig;
  token: string;
  signal?: AbortSignal;
  ns: string;
  encoded: string;
  key: string;
  /** The server's list limit, when its namespaces are read side by side. */
  limit?: Limit;
};

const kindRequest = (ctx: NsCtx, kind: OpenShiftInventoryKind, query?: string | null): InventoryRequest => ({
  kind,
  path: buildPath(ctx.encoded, kind),
  query,
  extract:
    kind === "Build"
      ? items => items.flatMap(item => extractBuild(ctx.ns, item, ctx.key) ?? [])
      : kind === "ImageStreamTag"
        ? items => items.flatMap(item => extractImageStreamTag(ctx.ns, item, ctx.key) ?? [])
        : kind === "Deployment" || kind === "DeploymentConfig"
          ? items => items.map(item => extractWorkload(kind, ctx.ns, item, ctx.key))
          : kind === "Pod"
            ? items => items.map(item => extractPod(ctx.ns, item, ctx.key))
            : items => items.flatMap(item => extractController(kind, ctx.ns, item) ?? []),
});

function recordFailure(
  acc: ListAcc,
  ns: string,
  kind: OpenShiftInventoryKind,
  path: string,
  error: string,
  reason?: unknown,
): void {
  acc.failures.push({ namespace: ns, kind, path, error });
  if (failureOf(reason) === "auth") acc.authFailed = true;
}

function absorb(
  acc: ListAcc,
  kind: OpenShiftInventoryKind,
  extracted: OpenShiftResource[] | OpenShiftControllerReference[],
  countSuccess = true,
): void {
  if (countSuccess) acc.successfulRequests++;
  if (kind === "ReplicaSet" || kind === "ReplicationController")
    acc.controllers.push(...(extracted as OpenShiftControllerReference[]));
  else acc.resources.push(...(extracted as OpenShiftResource[]));
}

async function runRequests(ctx: NsCtx, requests: InventoryRequest[], acc: ListAcc): Promise<void> {
  const results = await Promise.allSettled(
    requests.map(r => fetchList(ctx.config.serverUrl, ctx.token, r.path, ctx.signal, r.query, ctx.limit)),
  );
  ctx.signal?.throwIfAborted();
  results.forEach((result, i) => {
    const req = requests[i];
    if (result.status === "fulfilled") {
      if (result.value.resourceVersion) acc.resourceVersions.set(`${ctx.ns}:${req.kind}`, result.value.resourceVersion);
      absorb(acc, req.kind, req.extract(result.value.items));
      return;
    }
    if (result.reason instanceof OpenShiftListError && result.reason.items.length > 0)
      absorb(acc, req.kind, req.extract(result.reason.items), false);
    recordFailure(
      acc,
      ctx.ns,
      req.kind,
      req.path,
      result.reason instanceof Error ? result.reason.message : String(result.reason),
      result.reason,
    );
  });
}

/**
 * Namespaces (by server, namespace and annotation key) whose last full Build list held no build with the commit only in
 * its annotation, and when it was read: a label query misses those, so any other namespace is read in full each time.
 * One kept here is read by label while labelled builds come back, and in full again every `FULL_BUILD_LIST_EVERY_MS`,
 * so a build with only the annotation added since is found. Only those read within it are kept, so it can't grow with
 * every namespace a long session has seen.
 */
const labelledBuildNamespaces = new Map<string, number>();
const FULL_BUILD_LIST_EVERY_MS = 10 * 60_000;
const isRecent = (at: number, now: number) => Math.abs(now - at) < FULL_BUILD_LIST_EVERY_MS;
/** @internal Exported for testing: how many namespaces are kept as read by label. */
export const labelledBuildNamespaceCount = () => labelledBuildNamespaces.size;
const buildNamespaceKey = (ctx: NsCtx) => `${ctx.config.serverUrl}|${ctx.ns}|${ctx.key}`;

/** Lists one kind of resource and keeps what `onItems` makes of it, also of a list cut short. */
async function fetchWithPartial(
  ctx: NsCtx,
  acc: ListAcc,
  kind: OpenShiftInventoryKind,
  path: string,
  query: string | null | undefined,
  onItems: (items: unknown[], complete: boolean) => OpenShiftResource[],
  listed = fetchList(ctx.config.serverUrl, ctx.token, path, ctx.signal, query, ctx.limit),
): Promise<void> {
  try {
    const { items, resourceVersion } = await listed;
    if (resourceVersion) acc.resourceVersions.set(`${ctx.ns}:${kind}`, resourceVersion);
    absorb(acc, kind, onItems(items, true));
  } catch (reason) {
    if (isAbortError(reason, ctx.signal)) throw reason;
    if (reason instanceof OpenShiftListError && reason.items.length > 0)
      absorb(acc, kind, onItems(reason.items, false), false);
    recordFailure(acc, ctx.ns, kind, path, reason instanceof Error ? reason.message : String(reason), reason);
  }
}

async function fetchSeeds(ctx: NsCtx, acc: ListAcc, commitQuery: string | null, buildsOnly: boolean): Promise<void> {
  const fullPath = buildPath(ctx.encoded, "Build");
  const last = labelledBuildNamespaces.get(buildNamespaceKey(ctx));
  // On a namespace's first read and every `FULL_BUILD_LIST_EVERY_MS` the full list follows the label query whatever
  // it brings: it is asked for beside it. Left unread when the label query fails, as it wasn't asked for then.
  const full =
    commitQuery && (last === undefined || !isRecent(last, Date.now()))
      ? fetchList(ctx.config.serverUrl, ctx.token, fullPath, ctx.signal, null, ctx.limit)
      : undefined;
  full?.catch(() => {});
  await runRequests(
    ctx,
    [kindRequest(ctx, "Build", commitQuery), ...(buildsOnly ? [] : [kindRequest(ctx, "ImageStreamTag")])],
    acc,
  );
  if (acc.authFailed || !commitQuery) return;
  const known = new Set(acc.resources.filter(r => r.kind === "Build" && r.namespace === ctx.ns).map(r => r.id));
  // A namespace may hold labelled builds beside builds with only the annotation (a failed one among them): it is
  // listed in full while none came back by label, on its first read, and each time its full list held such a build.
  const listInFull = known.size === 0 || full !== undefined;
  // Every Build in the namespace, keeping those the label query didn't bring.
  if (!listInFull || acc.failures.some(f => f.namespace === ctx.ns && f.kind === "Build")) return;
  await fetchWithPartial(
    ctx,
    acc,
    "Build",
    fullPath,
    null,
    (items, complete) => {
      const annotatedOnly = items.some(
        item => commitShaFromItem(item, ctx.key) !== undefined && labelValue(item, ctx.key) === undefined,
      );
      // A list cut short can't tell that no such build exists.
      if (annotatedOnly) labelledBuildNamespaces.delete(buildNamespaceKey(ctx));
      else if (complete) {
        const now = Date.now();
        for (const [key, at] of labelledBuildNamespaces) if (!isRecent(at, now)) labelledBuildNamespaces.delete(key);
        labelledBuildNamespaces.set(buildNamespaceKey(ctx), now);
      }
      return items.flatMap(item => extractBuild(ctx.ns, item, ctx.key) ?? []).filter(b => !known.has(b.id));
    },
    full,
  );
}

async function fetchLabeledLive(ctx: NsCtx, acc: ListAcc, commitQuery: string): Promise<boolean> {
  await runRequests(ctx, [kindRequest(ctx, "Deployment", commitQuery)], acc);
  if (acc.authFailed) return true;
  const deploys = acc.resources.filter(
    r =>
      r.kind === "Deployment" &&
      r.namespace === ctx.ns &&
      r.commitSha &&
      r.podSelector &&
      Object.keys(r.podSelector).length > 0,
  );
  if (deploys.length === 0) return false;
  const path = buildPath(ctx.encoded, "Pod");
  const seen = new Set<string>();
  for (const deploy of deploys) {
    const query = matchLabelsSelector(deploy.podSelector ?? {});
    if (!query || seen.has(query)) continue;
    seen.add(query);
    await fetchWithPartial(ctx, acc, "Pod", path, query, items =>
      items.map(item => ({ ...extractPod(ctx.ns, item), commitSha: deploy.commitSha })),
    );
    if (acc.authFailed) return true;
  }
  return true;
}

export async function fetchOpenShiftObject(
  serverUrl: string,
  token: string,
  resource: OpenShiftResource,
  signal?: AbortSignal,
): Promise<unknown> {
  const path = `${buildPath(encodeURIComponent(resource.namespace), resource.kind)}/${encodeURIComponent(resource.name)}`;
  const res = await openShiftRequest(serverUrl, token, path, "application/json", signal);
  if (!res.ok) throw new Error(`OpenShift ${path} failed: ${res.status}`);
  return res.json();
}

function parseOpenShiftEvent(item: unknown): OpenShiftEvent {
  const event = obj(item) ?? {};
  const series = obj(event.series);
  const count = typeof series?.count === "number" ? series.count : typeof event.count === "number" ? event.count : 1;
  const id = str(metadata(item).uid);
  return {
    ...(id ? { id } : {}),
    type: str(event.type) ?? "Normal",
    reason: str(event.reason) ?? "",
    message: (str(event.note) ?? str(event.message) ?? "").replace(/\s*\n\s*/g, " ").trim(),
    count,
    lastSeen:
      str(series?.lastObservedTime) ??
      str(event.lastTimestamp) ??
      str(event.eventTime) ??
      str(event.firstTimestamp) ??
      str(metadata(item).creationTimestamp) ??
      null,
  };
}

/** A warning event as kept: what it is about (the core API's involvedObject, events.k8s.io's regarding). */
function parseOpenShiftWarning(item: unknown, namespace: string): OpenShiftWarning | null {
  const event = obj(item) ?? {};
  const about = obj(event.involvedObject) ?? obj(event.regarding);
  const kind = str(about?.kind);
  const name = str(about?.name);
  if (!kind || !name) return null;
  const parsed = parseOpenShiftEvent(item);
  const meta = metadata(item);
  const uid = str(about?.uid);
  return {
    id: str(meta.uid) ?? `${namespace}/${str(meta.name) ?? `${kind}/${name}/${parsed.reason}`}`,
    namespace,
    kind,
    name,
    ...(uid ? { uid } : {}),
    reason: parsed.reason,
    message: parsed.message,
    count: parsed.count,
    firstSeen: str(event.firstTimestamp) ?? str(event.eventTime) ?? str(meta.creationTimestamp) ?? parsed.lastSeen,
    lastSeen: parsed.lastSeen,
  };
}

/**
 * Every configured namespace's events: the warnings (type Warning: OpenShift says what went wrong, codepulse adds
 * nothing), kept with their commits, and the Normal ones, shown while listed. A namespace whose events the token may
 * not list is named, not a failure of the others.
 */
export async function fetchOpenShiftWarnings(
  config: OpenShiftClusterConfig,
  token: string,
  signal?: AbortSignal,
): Promise<OpenShiftWarningList> {
  const result: OpenShiftWarningList = { warnings: [], normal: [], denied: [], failed: [] };
  // Side by side; a refused token stops the others.
  const stop = new AbortController();
  const nsSignal = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
  const limit = stoppingLimit(config.serverUrl, stop);
  const read = await Promise.all(
    config.namespaces.filter(isValidOpenShiftNamespace).map(async ns => {
      try {
        const path = `/api/v1/namespaces/${encodeURIComponent(ns)}/events`;
        return { ns, items: (await fetchList(config.serverUrl, token, path, nsSignal, null, limit)).items };
      } catch (err) {
        if (signal?.aborted) throw err;
        return { ns, err };
      }
    }),
  );
  for (const { ns, items, err } of read) {
    if (err === undefined) {
      for (const item of items ?? []) {
        const event = parseOpenShiftWarning(item, ns);
        if (!event) continue;
        if (str(obj(item)?.type) === "Warning") result.warnings.push(event);
        else result.normal?.push(event);
      }
      continue;
    }
    if (failureOf(err) === "auth" || stop.signal.aborted) return { ...result, failure: "auth" };
    debugError("OpenShift", err);
    if (err instanceof OpenShiftListError && err.status === 403) result.denied.push(ns);
    else result.failed.push(ns);
  }
  return result;
}

/** The events about one resource (by kind and name in its namespace), newest first. */
export async function fetchOpenShiftEvents(
  serverUrl: string,
  token: string,
  resource: OpenShiftResource,
  signal?: AbortSignal,
): Promise<OpenShiftEvent[]> {
  const selector = `involvedObject.kind=${resource.kind},involvedObject.name=${resource.name}${resource.uid ? `,involvedObject.uid=${resource.uid}` : ""}`;
  const path = `/api/v1/namespaces/${encodeURIComponent(resource.namespace)}/events?fieldSelector=${encodeURIComponent(selector)}`;
  const res = await openShiftRequest(serverUrl, token, path, "application/json", signal);
  if (res.status === 403) throw new Error(OPENSHIFT_BANNER.eventsDenied([resource.namespace]));
  if (!res.ok) throw new Error(`OpenShift events failed: ${res.status}`);
  return arr(obj(await res.json())?.items)
    .map(parseOpenShiftEvent)
    .sort((a, b) => (b.lastSeen ?? "").localeCompare(a.lastSeen ?? ""));
}

export async function fetchOpenShiftResources(
  config: OpenShiftClusterConfig,
  token: string,
  signal?: AbortSignal,
  mode: OpenShiftInventoryMode = "full",
  options: OpenShiftFetchOptions = {},
): Promise<OpenShiftListedInventory> {
  const newAcc = (): ListAcc => ({
    resources: [],
    controllers: [],
    failures: [],
    successfulRequests: 0,
    authFailed: false,
    resourceVersions: new Map(),
  });
  const acc = newAcc();
  const commitQuery = commitLabelSelector(config.commitShaAnnotation, options.commitShas ?? []);
  const buildList = mode === "builds" || mode === "seeds";
  const readNamespace = async (ns: string, acc: ListAcc, ctx: NsCtx) => {
    if (!isValidOpenShiftNamespace(ns)) {
      const planned =
        mode === "builds"
          ? ["Build" as const]
          : mode === "seeds"
            ? (["Build", "ImageStreamTag"] as const)
            : mode === "live"
              ? commitQuery
                ? (["Deployment"] as const)
                : LIVE_KINDS
              : ALL_KINDS;
      for (const kind of planned)
        recordFailure(acc, ns, kind, buildPath(ctx.encoded, kind), `Invalid OpenShift namespace: ${ns}`);
      return;
    }
    if (buildList) await fetchSeeds(ctx, acc, commitQuery, mode === "builds");
    else if (mode === "live") {
      if (!commitQuery || (!(await fetchLabeledLive(ctx, acc, commitQuery)) && !acc.authFailed))
        await runRequests(
          ctx,
          LIVE_KINDS.map(k => kindRequest(ctx, k)),
          acc,
        );
    } else
      await runRequests(
        ctx,
        ALL_KINDS.map(k => kindRequest(ctx, k)),
        acc,
      );
  };
  const nsCtx = (ns: string, nsSignal: AbortSignal | undefined, limit?: Limit): NsCtx => ({
    config,
    token,
    signal: nsSignal,
    ns,
    encoded: encodeURIComponent(ns),
    key: config.commitShaAnnotation,
    ...(limit ? { limit } : {}),
  });
  if (buildList) {
    // The build list reads its namespaces side by side, each into its own list, joined in their order; a refused token
    // stops the others. The live list's five kinds a namespace already fill the server's few requests at once.
    const stop = new AbortController();
    const nsSignal = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
    const limit = stoppingLimit(config.serverUrl, stop);
    const read = await Promise.all(
      config.namespaces.map(async ns => {
        const own = newAcc();
        try {
          await readNamespace(ns, own, nsCtx(ns, nsSignal, limit));
        } catch (err) {
          if (signal?.aborted || !stop.signal.aborted) throw err;
        }
        return own;
      }),
    );
    for (const own of read) {
      acc.resources.push(...own.resources);
      acc.controllers.push(...own.controllers);
      acc.failures.push(...own.failures);
      acc.successfulRequests += own.successfulRequests;
      acc.authFailed ||= own.authFailed;
      for (const [key, version] of own.resourceVersions) acc.resourceVersions.set(key, version);
    }
    // Stopped by a refused token, also where it stopped the namespace it refused before that one noted it.
    acc.authFailed ||= stop.signal.aborted;
  } else
    for (const ns of config.namespaces) {
      signal?.throwIfAborted();
      await readNamespace(ns, acc, nsCtx(ns, signal));
      if (acc.authFailed) break;
    }
  for (const f of acc.failures) debugError("OpenShift", `${f.namespace}/${f.kind} ${f.path} ${f.error}`);
  return {
    resources: acc.resources,
    controllers: acc.controllers,
    error: acc.authFailed
      ? OPENSHIFT_BANNER.tokenExpired
      : openshiftInventoryBanner(acc.failures, acc.successfulRequests),
    ...(acc.authFailed ? { failure: "auth" as const } : {}),
    failures: acc.failures,
    successfulRequests: acc.successfulRequests,
    resourceVersions: acc.resourceVersions,
  };
}

export async function fetchOpenShiftInventory(
  config: OpenShiftClusterConfig,
  token: string,
  signal?: AbortSignal,
  mode: OpenShiftInventoryMode = "full",
  options: OpenShiftFetchOptions = {},
): Promise<OpenShiftInventoryResult> {
  const listed = await fetchOpenShiftResources(config, token, signal, mode, options);
  return {
    data: buildOpenShiftCommitMap(listed.resources, listed.controllers),
    error: listed.error,
    failure: listed.failure,
    failures: listed.failures,
    successfulRequests: listed.successfulRequests,
  };
}

/** The projects (namespaces) the token can see, by name, for the setup's list. */
export async function listOpenShiftProjects(serverUrl: string, token: string, signal?: AbortSignal): Promise<string[]> {
  try {
    const { items } = await fetchList(serverUrl, token, "/apis/project.openshift.io/v1/projects", signal);
    return items.flatMap(item => str(obj(obj(item)?.metadata)?.name) ?? []).sort((a, b) => a.localeCompare(b));
  } catch (err) {
    if (isAbortError(err, signal)) throw err;
    throw err instanceof OpenShiftListError && err.failure === "auth"
      ? new ProviderAuthError(OPENSHIFT_BANNER.tokenExpired)
      : new Error(
          err instanceof Error && err.message === OPENSHIFT_BANNER.timeout
            ? err.message
            : OPENSHIFT_BANNER.inventoryFailed,
        );
  }
}
