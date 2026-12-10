import type { FetchLifecycle } from "./fetch-lifecycle";
import type { GraphRow } from "./git/types";
import type { GraphBadge } from "./provider-model";
import type { ProviderStatus } from "./provider-status";

export interface ProviderAppPort {
  repoPath: () => string;
  graphRows: () => readonly GraphRow[];
  badges: () => ReadonlyMap<string, GraphBadge>;
  status: () => ProviderStatus;
  setStatus: (status: ProviderStatus) => void;
  setBadges: (badges: Map<string, GraphBadge>) => void;
  noteSuccess: () => void;
  suspended: () => boolean;
  view: () => string;
}

export type ProviderLifecycle = Pick<
  FetchLifecycle,
  | "getEpoch"
  | "isCurrent"
  | "noteFetchStarted"
  | "noteRefreshSettled"
  | "noteFetchResult"
  | "runRequest"
  | "trackFetch"
  | "fetchInitial"
  | "fetchRefresh"
  | "startAutoRefresh"
>;
