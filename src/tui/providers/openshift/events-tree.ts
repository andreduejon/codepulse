import type { OpenShiftFailure } from "../../../core/openshift/failures";
import type { OpenShiftWarning } from "../../../core/openshift/warnings";

export type EventsLevel = "failure" | "warning" | "normal";

export type EventsRow =
  | { kind: "namespace"; key: string; prefix: string; namespace: string; count: number; open: boolean }
  | {
      kind: "reason";
      key: string;
      prefix: string;
      reason: string;
      count: number;
      open: boolean;
      level: EventsLevel;
      cached: boolean;
    }
  | {
      kind: "resource";
      key: string;
      prefix: string;
      resourceKind: string;
      name: string;
      removed: boolean;
      cached: boolean;
      count: number;
      lastSeen: string | null;
      status?: string;
      warning: OpenShiftWarning;
      level: EventsLevel;
    };

export interface EventsTreeOptions {
  isPresent: (warning: OpenShiftWarning) => boolean;
  isCached: (warning: OpenShiftWarning) => boolean;
  collapsed: ReadonlySet<string>;
  /** The Normal events the cluster lists now: after the warnings, never cached themselves. */
  normal?: readonly OpenShiftWarning[];
  failures?: readonly OpenShiftFailure[];
}

export const namespaceKey = (namespace: string) => `namespace:${namespace}`;
export const reasonKey = (namespace: string, reason: string, level: EventsLevel = "warning") =>
  `reason:${namespace}:${reason}${level === "warning" ? "" : `:${level}`}`;

const newestFirst = (a: OpenShiftWarning, b: OpenShiftWarning) => (b.lastSeen ?? "").localeCompare(a.lastSeen ?? "");

/** The lines before a row: each open level's `│` or blank, then its own branch. */
const branch = (lead: string, last: boolean) => `${lead}${last ? "└─ " : "├─ "}`;
const below = (lead: string, last: boolean) => `${lead}${last ? "   " : "│  "}`;

function groupBy<T>(items: readonly T[], keyOf: (item: T) => string): T[][] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }
  return [...groups.values()];
}

const LEVELS: readonly EventsLevel[] = ["failure", "warning", "normal"];

export function eventsTreeRows(warnings: readonly OpenShiftWarning[], options: EventsTreeOptions): EventsRow[] {
  const levelOf = new Map<OpenShiftWarning, EventsLevel>([
    ...(options.failures ?? []).map(entry => [entry, "failure"] as const),
    ...warnings.map(entry => [entry, "warning"] as const),
    ...(options.normal ?? []).map(entry => [entry, "normal"] as const),
  ]);
  const sorted = [...levelOf.keys()].sort(newestFirst);
  // Namespaces by name, so a new warning never moves them; reasons and resources newest first.
  const namespaces = groupBy(sorted, warning => warning.namespace).sort((a, b) =>
    (a[0]?.namespace ?? "").localeCompare(b[0]?.namespace ?? ""),
  );
  const rows: EventsRow[] = [];
  namespaces.forEach((inNamespace, nsIndex) => {
    const namespace = inNamespace[0]?.namespace ?? "";
    const nsLast = nsIndex === namespaces.length - 1;
    const nsKey = namespaceKey(namespace);
    const nsOpen = !options.collapsed.has(nsKey);
    rows.push({
      kind: "namespace",
      key: nsKey,
      prefix: branch("", nsLast),
      namespace,
      count: inNamespace.length,
      open: nsOpen,
    });
    if (!nsOpen) return;
    const nsLead = below("", nsLast);
    // What went wrong leads: what the status says, then the warnings' reasons, then the Normal events'.
    const reasons = LEVELS.flatMap(level =>
      groupBy(
        inNamespace.filter(entry => levelOf.get(entry) === level),
        entry => entry.reason,
      ).map(entries => ({ level, entries })),
    );
    // Each reason's resources, built also when it is collapsed: a reason whose resources are all cached is muted.
    reasons.forEach(({ level, entries: ofReason }, reasonIndex) => {
      const reason = (ofReason[0] as OpenShiftWarning).reason;
      const reasonLast = reasonIndex === reasons.length - 1;
      const key = reasonKey(namespace, reason, level);
      const reasonLead = below(nsLead, reasonLast);
      // One recreated under its old name is a row each, by its uid (also before the live list says which one is
      // there), so every one's events stay reachable (Enter opens the row's own object).
      const objectOf = (entry: OpenShiftWarning) =>
        `${entry.kind}:${entry.name}:${options.isPresent(entry) ? "present" : "removed"}:${entry.uid ?? ""}`;
      const resources = groupBy(ofReason, objectOf);
      const children = resources.map((events, index) => {
        const newest = events[0] as OpenShiftWarning;
        const removed = !options.isPresent(newest);
        return {
          kind: "resource" as const,
          key: `resource:${key}:${objectOf(newest)}`,
          prefix: branch(reasonLead, index === resources.length - 1),
          resourceKind: newest.kind,
          name: newest.name,
          removed,
          // A Normal event or a failure is shown only while the cluster has it: cached only when its resource is gone.
          cached: removed || (level === "warning" && events.every(options.isCached)),
          count: events.length,
          lastSeen: newest.lastSeen,
          ...(level === "failure" ? { status: (newest as OpenShiftFailure).status } : {}),
          warning: newest,
          level,
        };
      });
      const open = !options.collapsed.has(key);
      const head: EventsRow = {
        kind: "reason",
        key,
        prefix: branch(nsLead, reasonLast),
        reason,
        count: ofReason.length,
        open,
        level,
        cached: children.every(row => row.cached),
      };
      rows.push(head, ...(open ? children : []));
    });
  });
  return rows;
}
