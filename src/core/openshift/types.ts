import type { ProviderFailure } from "../provider-failure";
import {
  DEFAULT_PROVIDER_AUTO_REFRESH_SECONDS,
  DEFAULT_PROVIDER_CACHE_LIMIT,
  type ProviderAutoRefreshSeconds,
  type ProviderCacheLimit,
  type ProviderLimit,
} from "../provider-settings";
import type { TokenFrom } from "../token";
import type { OpenShiftFailure } from "./failures";
import type { OpenShiftWarning } from "./warnings";

export type OpenShiftCacheLimit = ProviderCacheLimit;

export type OpenShiftAutoRefreshSeconds = ProviderAutoRefreshSeconds;
export const DEFAULT_OPENSHIFT_AUTO_REFRESH_SECONDS = DEFAULT_PROVIDER_AUTO_REFRESH_SECONDS;
export const OPENSHIFT_LOG_FOLLOW_MAX_LINES = 1000;
/** A followed log is cut by size too: one without line feeds is a single line. */
export const OPENSHIFT_LOG_FOLLOW_MAX_CHARS = 1_000_000;
export const OPENSHIFT_WATCH_KINDS = ["Deployment", "DeploymentConfig", "Pod"] as const;

export interface OpenShiftProviderConfig {
  enabled: boolean;
  serverUrl: string;
  /** Web console, for `o`. Not part of the fetch identity: it changes no data. */
  consoleUrl: string;
  tokenEnvVar: string;
  /** Where the token comes from: the variable unless `command` (Menu → Providers' Token from). */
  tokenFrom?: TokenFrom;
  /** What `command` runs for the token (`gh auth token`). */
  tokenCommand?: string;
  namespaces: string[];
  commitShaAnnotation: string;
  cacheLimit: OpenShiftCacheLimit;
  fetchDepth: ProviderLimit;
  /** Builds + IST poll while OpenShift view is focused. 0 = off. */
  autoRefreshSeconds: OpenShiftAutoRefreshSeconds;
}

export const DEFAULT_OPENSHIFT_CONFIG: OpenShiftProviderConfig = {
  enabled: false,
  serverUrl: "",
  consoleUrl: "",
  tokenEnvVar: "OPENSHIFT_TOKEN",
  namespaces: [],
  commitShaAnnotation: "dev/commit-sha",
  cacheLimit: DEFAULT_PROVIDER_CACHE_LIMIT,
  fetchDepth: 20,
  autoRefreshSeconds: DEFAULT_OPENSHIFT_AUTO_REFRESH_SECONDS,
};

/**
 * What a resource can be. A commit holds the first five; a ReplicaSet or ReplicationController is only what a warning
 * is about, opened for its events.
 */
export type OpenShiftResourceKind =
  | "Build"
  | "ImageStreamTag"
  | "Deployment"
  | "DeploymentConfig"
  | "Pod"
  | "ReplicaSet"
  | "ReplicationController";
export type OpenShiftInventoryKind = OpenShiftResourceKind | "ReplicaSet" | "ReplicationController";
/** `cancelled`: a Build stopped before it ended, neutral like a cancelled CI run. */
export type OpenShiftStatus = "pass" | "fail" | "running" | "cancelled" | "unknown";

export interface OpenShiftOwnerReference {
  kind: string;
  uid: string;
}

export interface OpenShiftControllerReference {
  kind: "ReplicaSet" | "ReplicationController";
  namespace: string;
  uid: string;
  /** When it was created (ISO): a Deployment's newest one marks when its current rollout began. */
  createdAt?: string;
  ownerReferences: OpenShiftOwnerReference[];
}

/** One thing a resource's status says: `waiting CrashLoopBackOff …`, `Progressing False ProgressDeadlineExceeded …`. */
export interface OpenShiftStatusRow {
  status: string;
  reason: string;
  message: string;
}

export interface OpenShiftResource {
  id: string;
  kind: OpenShiftResourceKind;
  namespace: string;
  name: string;
  status: OpenShiftStatus;
  imageRefs: string[];
  commitSha?: string;
  uid?: string;
  ownerReferences?: OpenShiftOwnerReference[];
  terminating?: boolean;
  updatedAt?: string | null;
  podSelector?: Record<string, string>;
  labels?: Record<string, string>;
  /** Full API object. Kept for Build JSON dialog / disk cache. */
  object?: unknown;
  /**
   * What a failing Pod's or workload's status says, kept when it is listed (their objects are not): the Events tab's
   * failures. A Build's come from its object.
   */
  statusRows?: OpenShiftStatusRow[];
  /** A finished Build shown from Codepulse's cache that the cluster has not listed since: `(cached)`. */
  cacheOnly?: boolean;
  /** A Deployment or DeploymentConfig with 0 replicas: it runs nothing, so it marks no namespace. */
  scaledToZero?: boolean;
}

/** One Kubernetes event about a resource, as the events view lists it. */
export interface OpenShiftEvent {
  /** The event's uid, when the cluster sent one: the same as a kept warning's id. */
  id?: string;
  /** `Normal` or `Warning`. */
  type: string;
  reason: string;
  message: string;
  count: number;
  /** When it last happened (ISO), or null when the event has no time. */
  lastSeen: string | null;
}

export interface OpenShiftNamespaceData {
  namespace: string;
  builds: OpenShiftResource[];
  imageStreamTags: OpenShiftResource[];
  deployments: OpenShiftResource[];
  deploymentConfigs: OpenShiftResource[];
  pods: OpenShiftResource[];
}

export interface OpenShiftCommitData {
  sha: string;
  namespaces: OpenShiftNamespaceData[];
  /** The Kubernetes warnings about its resources (warnings.ts), newest first. */
  warnings?: OpenShiftWarning[];
  /** The Normal events the cluster lists now about its resources, newest first: shown, never saved. */
  normalEvents?: OpenShiftWarning[];
  /** What its failing resources' status says is wrong (failures.ts): the red rows and count, never saved. */
  failures?: OpenShiftFailure[];
  /** Live inventory was applied or skipped (no digest seed). Not a cache/UI flag. */
  liveFetched: boolean;
}

export interface OpenShiftInventoryResult {
  data: Map<string, OpenShiftCommitData>;
  error: string | null;
  /** What kind of failure `error` is (core/provider-failure.ts). */
  failure?: ProviderFailure;
  failures: OpenShiftInventoryFailure[];
  successfulRequests: number;
}

export interface OpenShiftInventoryFailure {
  namespace: string;
  kind: OpenShiftInventoryKind;
  path: string;
  error: string;
}

/** What one listing of a cluster's namespaces found. */
export interface OpenShiftListedInventory {
  resources: OpenShiftResource[];
  controllers: OpenShiftControllerReference[];
  failures: OpenShiftInventoryFailure[];
  successfulRequests: number;
  error: string | null;
  /** What kind of failure `error` is (core/provider-failure.ts). */
  failure?: ProviderFailure;
  resourceVersions: Map<string, string>;
}

/** Which resources a listing reads: everything, the builds, the seeds for the live list, or the live list. */
export type OpenShiftInventoryMode = "full" | "builds" | "seeds" | "live";

/**
 * How a watch ended: the server forgot its version (list again), the stream ended, it heard nothing for too long
 * (watch again from the last version heard), or access was refused.
 */
export type OpenShiftWatchResult = "gone" | "end" | "quiet" | "forbidden" | "auth";

/** Narrows a listing to some commits. */
export interface OpenShiftFetchOptions {
  commitShas?: string[];
}

/** The cluster and namespaces a listing reads, and the annotation that names a resource's commit. */
export interface OpenShiftClusterConfig {
  serverUrl: string;
  namespaces: string[];
  commitShaAnnotation: string;
}

/** The live list's state: `loading` while it is requested, `live` while watches stream. */
export type OpenShiftLiveState = "idle" | "loading" | "live";
