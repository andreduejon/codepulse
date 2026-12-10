import { createEffect } from "solid-js";
import type { DependencyGroupBy, DependencyScopeFilter } from "./deps-model";

interface SnykTabMemory {
  identity: string;
  query: string;
  cursor: number;
}

export interface SnykDependenciesMemory extends SnykTabMemory {
  groupBy: DependencyGroupBy;
  scope: DependencyScopeFilter;
  expanded: ReadonlySet<string>;
}

export interface SnykVulnerabilitiesMemory extends SnykTabMemory {
  groupBy: "severity" | "dependency";
  expandedSections: ReadonlySet<string>;
  expandedFindings: ReadonlySet<string>;
  collapsedGroups: ReadonlySet<string>;
}

/**
 * Mutable ref owned by the detail view, which outlives tab switches: each tab restores
 * its last state when it remounts for the same scan (e.g. after a `v` jump and back).
 */
export interface SnykViewMemory {
  dependencies?: SnykDependenciesMemory;
  vulnerabilities?: SnykVulnerabilitiesMemory;
  pendingFilter?: string;
}

type TabKey = "dependencies" | "vulnerabilities";
type TabMemory<K extends TabKey> = NonNullable<SnykViewMemory[K]>;

export function useSnykTabMemory<K extends TabKey>(options: {
  memory: SnykViewMemory | undefined;
  key: K;
  identity: () => string;
  cursor: () => number;
  active: (() => boolean) | undefined;
  view: () => Omit<TabMemory<K>, "identity" | "cursor">;
}): (identity: string) => TabMemory<K> | undefined {
  const { memory, key } = options;
  createEffect(() => {
    if (!memory) return;
    const cursor = options.cursor();
    const identity = options.identity();
    const previous = memory[key];
    const kept = previous?.identity === identity ? previous.cursor : 0;
    memory[key] = {
      ...options.view(),
      identity,
      cursor: options.active?.() === false ? kept : cursor,
    } as SnykViewMemory[K];
  });
  return identity => {
    const saved = memory?.[key];
    return saved?.identity === identity ? (saved as TabMemory<K>) : undefined;
  };
}
