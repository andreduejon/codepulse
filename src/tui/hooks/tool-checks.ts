import { createSignal } from "solid-js";
import type { Requirement, ToolCheck } from "../../core/requirements";

/**
 * Each tool's check as it comes in, by its id: Menu → Providers runs a tool (`check`), the guided setup only looks it up
 * (`locate`). A check run again keeps the last one meanwhile. With `join`, a tool being checked isn't checked again
 * until that check ends (the setup's lookups); without it a new check starts and an older one that ends after it is
 * dropped (the Menu's, after an install). One that fails gives `failed`, so its row says so rather than checking
 * forever.
 */
export function createToolChecks(
  probe: (need: Requirement) => Promise<ToolCheck> | undefined,
  options: { failed?: ToolCheck; join?: boolean } = {},
) {
  const failed = options.failed ?? { found: false, version: null, broken: true };
  /** The tools whose check hasn't ended. */
  const running = new Set<string>();
  const [checks, setChecks] = createSignal<ReadonlyMap<string, ToolCheck>>(new Map());
  const [checking, setChecking] = createSignal<ReadonlySet<string>>(new Set());
  const runs = new Map<string, number>();
  const done = (id: string) =>
    setChecking(prev => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  /** Checks the tool now, also when it was. */
  const run = (need: Requirement) => {
    if (options.join && running.has(need.id)) return;
    const check = probe(need);
    if (!check) return;
    const number = (runs.get(need.id) ?? 0) + 1;
    runs.set(need.id, number);
    running.add(need.id);
    setChecking(prev => new Set(prev).add(need.id));
    void check
      .catch(() => failed)
      .then(result => {
        if (runs.get(need.id) !== number) return;
        running.delete(need.id);
        setChecks(prev => new Map(prev).set(need.id, result));
        done(need.id);
      });
  };
  return {
    /** Each tool's last check. */
    checks,
    /** The tools being checked now. */
    checking,
    run,
    /** Checks the tool unless it was. */
    once: (need: Requirement) => {
      if (!runs.has(need.id)) run(need);
    },
    /** Says the tool is being checked while what it needs is read first (the tracked paths). */
    begin: (id: string) => setChecking(prev => new Set(prev).add(id)),
    end: done,
  };
}

export type ToolChecks = ReturnType<typeof createToolChecks>;
