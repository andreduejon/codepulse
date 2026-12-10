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
export const OPENSHIFT_WATCH_KINDS = ["Deployment", "DeploymentConfig", "Pod"] as const;

export interface OpenShiftProviderConfig {
  enabled: boolean;
  serverUrl: string;
  consoleUrl: string;
  tokenEnvVar: string;
  tokenFrom?: TokenFrom;
  tokenCommand?: string;
  namespaces: string[];
  commitShaAnnotation: string;
  cacheLimit: OpenShiftCacheLimit;
  fetchDepth: ProviderLimit;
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

export type OpenShiftResourceKind =
  | "Build"
  | "ImageStreamTag"
  | "Deployment"
  | "DeploymentConfig"
  | "Pod"
  | "ReplicaSet"
  | "ReplicationController";
export type OpenShiftInventoryKind = OpenShiftResourceKind | "ReplicaSet" | "ReplicationController";
export type OpenShiftStatus = "pass" | "fail" | "running" | "cancelled" | "unknown";

export interface OpenShiftOwnerReference {
  kind: string;
  uid: string;
}

export interface OpenShiftControllerReference {
  kind: "ReplicaSet" | "ReplicationController";
  namespace: string;
  uid: string;
  createdAt?: string;
  ownerReferences: OpenShiftOwnerReference[];
}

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
  object?: unknown;
  statusRows?: OpenShiftStatusRow[];
  cacheOnly?: boolean;
  scaledToZero?: boolean;
}

export interface OpenShiftEvent {
  id?: string;
  type: string;
  reason: string;
  message: string;
  count: number;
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
  warnings?: OpenShiftWarning[];
  /** The Normal events the cluster lists now about its resources, newest first: shown, never saved. */
  normalEvents?: OpenShiftWarning[];
  /** What its failing resources' status says is wrong (failures.ts): the red rows and count, never saved. */
  failures?: OpenShiftFailure[];
  liveFetched: boolean;
}

export interface OpenShiftInventoryResult {
  data: Map<string, OpenShiftCommitData>;
  error: string | null;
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

export interface OpenShiftListedInventory {
  resources: OpenShiftResource[];
  controllers: OpenShiftControllerReference[];
  failures: OpenShiftInventoryFailure[];
  successfulRequests: number;
  error: string | null;
  failure?: ProviderFailure;
  resourceVersions: Map<string, string>;
}

export type OpenShiftInventoryMode = "full" | "builds" | "seeds" | "live";

export type OpenShiftWatchResult = "gone" | "end" | "forbidden" | "auth";

export interface OpenShiftFetchOptions {
  commitShas?: string[];
}

export interface OpenShiftClusterConfig {
  serverUrl: string;
  namespaces: string[];
  commitShaAnnotation: string;
}
