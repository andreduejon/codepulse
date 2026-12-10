/** OpenShift builds as the cache keeps them, and converting between them and resources. */
import { arr, nullStr, num, oneOf, opt, shape, str } from "../schema";
import { buildStatus } from "./resources";
import type { OpenShiftResource, OpenShiftStatus } from "./types";
import type { OpenShiftWarning } from "./warnings";

export { mergeById } from "../merge-by-id";

export interface OpenShiftCachedBuild {
  id: string;
  name: string;
  namespace: string;
  uid?: string;
  status: OpenShiftStatus;
  imageRefs: string[];
  commitSha: string;
  updatedAt?: string | null;
  object?: unknown;
}

export interface OpenShiftCacheEntry {
  sha: string;
  builds: OpenShiftCachedBuild[];
  /** The Kubernetes warnings about the commit's resources: kept with its builds, evicted with them. */
  warnings?: OpenShiftWarning[];
}

export interface OpenShiftCacheOptions {
  root?: string;
  /** How many commits it keeps: a provider passes its setting, a test a small number. */
  maxEntries?: number;
}

const isOpenShiftWarning = shape<OpenShiftWarning>({
  id: str,
  namespace: str,
  kind: str,
  name: str,
  reason: str,
  message: str,
  count: num,
  uid: opt(str),
  firstSeen: nullStr,
  lastSeen: nullStr,
});

const isOpenShiftCachedBuild = shape<OpenShiftCachedBuild>({
  id: str,
  name: str,
  namespace: str,
  commitSha: str,
  status: oneOf("pass", "fail", "running", "cancelled", "unknown"),
  imageRefs: arr(str),
});

export const isOpenShiftCacheEntry = shape<OpenShiftCacheEntry>({
  sha: str,
  builds: arr(isOpenShiftCachedBuild),
  warnings: opt(arr(isOpenShiftWarning)),
});

export function toCachedBuild(resource: OpenShiftResource): OpenShiftCachedBuild | null {
  if (resource.kind !== "Build" || !resource.commitSha) return null;
  return {
    id: resource.id,
    name: resource.name,
    namespace: resource.namespace,
    uid: resource.uid,
    status: resource.status,
    imageRefs: resource.imageRefs,
    commitSha: resource.commitSha,
    updatedAt: resource.updatedAt ?? null,
    object: resource.object,
  };
}

/** How a saved build ended: legacy entries saved cancelled builds as failed; its saved object still says Cancelled. */
export function cachedBuildStatus(build: OpenShiftCachedBuild): OpenShiftStatus {
  return build.status === "fail" && buildStatus(build.object) === "cancelled" ? "cancelled" : build.status;
}

export function cachedBuildToResource(build: OpenShiftCachedBuild): OpenShiftResource {
  return {
    id: build.id,
    kind: "Build",
    namespace: build.namespace,
    name: build.name,
    status: cachedBuildStatus(build),
    imageRefs: build.imageRefs,
    commitSha: build.commitSha,
    uid: build.uid,
    updatedAt: build.updatedAt ?? null,
    object: build.object,
    // Until the cluster lists it again: a fresh Build from the API replaces this one.
    cacheOnly: true,
  };
}
