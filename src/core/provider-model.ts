import type { ProviderSet } from "./provider-set";

export type ProviderView = "dashboard" | "git" | (string & {});

export type EventSource = Exclude<ProviderView, "dashboard">;

export type ProviderDetailView = string;

export interface GraphStatusCounts {
  passCount: number;
  failCount: number;
  runningCount: number;
  unknownCount: number;
}

export interface NamespaceMarker {
  namespace: string;
  state: "live" | "rolling" | "fail";
}

export interface GraphBadge {
  sha: string;
  badge: "pass" | "fail" | "running" | "unknown";
  passCount: number;
  failCount: number;
  runningCount: number;
  unknownCount?: number;
  resourceCount?: number;
  lanes?: Record<string, GraphStatusCounts>;
  counts?: Readonly<Record<string, number>>;
  namespaces?: NamespaceMarker[];
  severityCounts?: { critical: number; high: number; medium: number; low: number };
  latestRunAt: string;
  latestStatus: "pass" | "fail" | "running" | "queued" | "unknown";
}

export interface ProviderRegistration {
  id: ProviderView;
  displayName: string;
  isAvailable: () => boolean;
  activity?: () => string | null;
}

export interface ProviderRegistry {
  readonly set: ProviderSet;
  register: (p: ProviderRegistration) => void;
  unregister: (id: ProviderView) => void;
  getVersion: () => number;
  getEnabledViews: () => ProviderView[];
  setDashboardEnabled: (enabled: boolean) => void;
  nextView: (current: ProviderView) => ProviderView;
  previousView: (current: ProviderView) => ProviderView;
  get: (id: ProviderView) => ProviderRegistration | undefined;
}
