import { beforeEach, describe, expect, test } from "bun:test";
import { eventually, settle } from "../../testing/wait";
import { clearDebugEvents, getDebugEvents } from "../debug-events";
import { createRunJobsLoader, fetchProviderJobs } from "./run-jobs";
import type { ProviderTreeJob, ProviderTreeJobFetchResult, ProviderTreeRun } from "./run-tree";

describe("fetchProviderJobs", () => {
  beforeEach(clearDebugEvents);

  test("returns provider-classified errors without duplicate debug logging", async () => {
    const ctrl = new AbortController();
    const outcome = await fetchProviderJobs(
      async () => ({ jobs: [], error: "GitHub jobs failed." }),
      ctrl.signal,
      "GitHub",
    );

    expect(outcome).toEqual({ kind: "result", jobs: [], error: "GitHub jobs failed." });
    expect(getDebugEvents()).toEqual([]);
  });

  test("logs unexpected rejections and returns unavailable state", async () => {
    const ctrl = new AbortController();
    const outcome = await fetchProviderJobs(
      async () => {
        throw new Error("Jobs HTTP 502");
      },
      ctrl.signal,
      "GitHub",
    );

    expect(outcome).toEqual({ kind: "rejected", jobs: [], error: "Unavailable" });
    expect(getDebugEvents()).toMatchObject([{ source: "GitHub", status: "error", message: "Jobs HTTP 502" }]);
  });

  test("keeps cancellation silent", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const outcome = await fetchProviderJobs(
      async () => {
        throw new DOMException("The operation was aborted.", "AbortError");
      },
      ctrl.signal,
      "Jenkins",
    );

    expect(outcome).toEqual({ kind: "cancelled" });
    expect(getDebugEvents()).toEqual([]);
  });

  test("an answer that came too late (the settings changed meanwhile) is cancelled, not a run with no jobs", async () => {
    const ctrl = new AbortController();
    const outcome = await fetchProviderJobs(
      async () => ({ jobs: [], error: null, stale: true }),
      ctrl.signal,
      "GitHub",
    );
    expect(outcome).toEqual({ kind: "cancelled" });
  });

  test("allows a successful retry after rejection", async () => {
    const ctrl = new AbortController();
    let attempt = 0;
    const fetcher = async () => {
      attempt++;
      if (attempt === 1) throw new Error("temporary failure");
      return { jobs: [{ id: "job-1" }], error: null };
    };

    expect((await fetchProviderJobs(fetcher, ctrl.signal, "Jenkins")).kind).toBe("rejected");
    expect(await fetchProviderJobs(fetcher, ctrl.signal, "Jenkins")).toEqual({
      kind: "result",
      jobs: [{ id: "job-1" }],
      error: null,
    });
  });
});

describe("createRunJobsLoader", () => {
  type Run = ProviderTreeRun<null>;
  type Job = ProviderTreeJob<null>;
  const run = (id: string, status = "completed", updatedAt = "2026-03-02T10:00:00Z"): Run => ({
    id,
    label: id,
    status,
    conclusion: status === "completed" ? "failure" : null,
    runNumber: 1,
    updatedAt,
    raw: null,
  });
  const job = (id: string, status = "completed"): Job => ({
    id,
    name: id,
    status,
    conclusion: status === "completed" ? "failure" : null,
    completedAt: null,
    steps: [],
    raw: null,
  });
  const cell = <T>(value: T) => ({
    get: () => value,
    set: (next: T) => {
      value = next;
    },
  });
  const setup = (fetchJobs: (run: Run, signal: AbortSignal) => Promise<ProviderTreeJobFetchResult<null>>) => {
    const store = {
      jobs: cell<ReadonlyMap<string, Job[]>>(new Map()),
      errors: cell<ReadonlyMap<string, string>>(new Map()),
      loaded: cell<ReadonlySet<string>>(new Set()),
      loading: cell<ReadonlySet<string>>(new Set()),
    };
    const open = new Set<string>();
    const runs = new Map<string, Run>();
    const nothing: string[] = [];
    const loader = createRunJobsLoader<null, null>({
      store,
      fetchJobs,
      debugSource: "GitHub",
      isOpen: id => open.has(id),
      currentRun: id => runs.get(id),
      onNothing: id => nothing.push(id),
    });
    return { store, open, runs, nothing, loader };
  };

  test("a run's jobs load into the store, an error kept for Reload and nothing to put the cursor on", async () => {
    const t = setup(async r =>
      r.id === "bad" ? { jobs: [], error: "GitHub jobs failed." } : { jobs: [job("unit")], error: null },
    );
    await t.loader.load(run("ok"));
    await t.loader.load(run("bad"));
    expect(
      t.store.jobs
        .get()
        .get("ok")
        ?.map(j => j.id),
    ).toEqual(["unit"]);
    expect([...t.store.loaded.get()]).toEqual(["ok"]);
    expect(t.store.errors.get().get("bad")).toBe("GitHub jobs failed.");
    expect(t.store.loading.get().size).toBe(0);
    expect(t.nothing).toEqual(["bad"]);
    expect(t.loader.unsettled([run("ok"), run("bad")])).toEqual(new Set(["bad"]));
  });

  test("a closed run's request is stopped and what it brings is dropped", async () => {
    let release = () => {};
    const t = setup(
      (_run, signal) =>
        new Promise((resolve, reject) => {
          release = () => resolve({ jobs: [job("late")], error: null });
          signal.addEventListener("abort", () => reject(signal.reason));
        }),
    );
    const loading = t.loader.load(run("r"));
    expect(t.loader.has("r")).toBe(true);
    t.loader.abort("r");
    release();
    await loading;
    expect(t.store.jobs.get().size).toBe(0);
    expect(t.loader.has("r")).toBe(false);
  });

  test("an open run that moved while its jobs loaded loads once more, with the run as it is now", async () => {
    const seen: string[] = [];
    let release = () => {};
    const t = setup(r => {
      seen.push(r.updatedAt);
      return seen.length === 1
        ? new Promise(resolve => {
            release = () => resolve({ jobs: [job("a", "in_progress")], error: null });
          })
        : Promise.resolve({ jobs: [job("a")], error: null });
    });
    const signatures = new Map<string, string>();
    const first = run("r", "in_progress", "10:00");
    t.open.add("r");
    t.loader.runsMoved([first], signatures);
    const loading = t.loader.load(first);
    const moved = { ...first, status: "completed", conclusion: "failure", updatedAt: "10:05" };
    t.runs.set("r", moved);
    t.loader.runsMoved([moved], signatures);
    release();
    await loading;
    await eventually(() => expect(seen).toEqual(["10:00", "10:05"]));
    await eventually(() => expect(t.store.jobs.get().get("r")?.[0]?.status).toBe("completed"));
  });

  test("a run that moved while closed reads its jobs again when it opens: its old ones aren't shown or copied", async () => {
    let reads = 0;
    const t = setup(async () => ({ jobs: [job("a", ++reads === 1 ? "in_progress" : "completed")], error: null }));
    const signatures = new Map<string, string>();
    const first = run("r", "in_progress", "10:00");
    t.open.add("r");
    t.loader.runsMoved([first], signatures);
    await t.loader.load(first);
    t.open.delete("r");
    const moved = { ...first, status: "completed", conclusion: "success", updatedAt: "10:05" };
    t.runs.set("r", moved);
    t.loader.runsMoved([moved], signatures);
    // Opened again: the tree loads what the loader doesn't have.
    expect(t.loader.has("r")).toBe(false);
    await t.loader.load(moved);
    expect(t.store.jobs.get().get("r")?.[0]?.status).toBe("completed");
  });

  test("seeded jobs show until they load, never over jobs already there, and stop leaves nothing loading", async () => {
    const t = setup(() => new Promise(() => {}));
    expect(t.loader.seed("r", [job("from-run")])).toBe(true);
    expect(t.loader.seed("r", [job("other")])).toBe(false);
    expect(t.loader.seed("s", [])).toBe(false);
    void t.loader.load(run("r"));
    t.loader.stop();
    expect(t.store.loading.get().size).toBe(0);
    expect(t.store.jobs.get().get("r")?.[0]?.id).toBe("from-run");
    t.loader.reset();
    expect(t.store.jobs.get().size).toBe(0);
  });

  test("reset stops what is being read, so the last commit's jobs never land in the next one's store", async () => {
    let release = () => {};
    const t = setup(
      () =>
        new Promise(resolve => {
          release = () => resolve({ jobs: [job("old")], error: null });
        }),
    );
    const loading = t.loader.load(run("r"));
    t.loader.reset();
    release();
    await loading;
    expect(t.store.jobs.get().size).toBe(0);
    expect(t.store.loaded.get().size).toBe(0);
  });

  test("a run closed after it moved, opened again, loads once", async () => {
    const releases: (() => void)[] = [];
    let calls = 0;
    const t = setup(
      (_run, signal) =>
        new Promise((resolve, reject) => {
          calls++;
          releases.push(() => resolve({ jobs: [job("a")], error: null }));
          signal.addEventListener("abort", () => reject(signal.reason));
        }),
    );
    const signatures = new Map<string, string>();
    const first = run("r", "in_progress", "10:00");
    t.open.add("r");
    t.runs.set("r", first);
    t.loader.runsMoved([first], signatures);
    const loading = t.loader.load(first);
    t.loader.runsMoved([{ ...first, updatedAt: "10:05" }], signatures);
    t.open.delete("r");
    t.loader.abort("r");
    await loading;
    t.open.add("r");
    const again = t.loader.load(first);
    releases.at(-1)?.();
    await again;
    await settle();
    expect(calls).toBe(2);
  });

  test("a run closed while its jobs load again, after it moved, reads them again when it opens: the old ones aren't copied", async () => {
    let reads = 0;
    const t = setup(
      (_run, signal) =>
        new Promise((resolve, reject) => {
          if (++reads === 1) resolve({ jobs: [job("a", "in_progress")], error: null });
          signal.addEventListener("abort", () => reject(signal.reason));
        }),
    );
    const signatures = new Map<string, string>();
    const first = run("r", "in_progress", "10:00");
    t.open.add("r");
    t.loader.runsMoved([first], signatures);
    await t.loader.load(first);
    // It finished: its jobs load again, and it closes before they come.
    t.loader.runsMoved([{ ...first, status: "completed", conclusion: "success", updatedAt: "10:05" }], signatures);
    expect(t.store.loading.get().has("r")).toBe(true);
    t.open.delete("r");
    t.loader.abort("r");
    await settle();
    expect(t.loader.has("r")).toBe(false);
    // Still shown until the new ones come.
    expect(t.store.jobs.get().get("r")?.[0]?.status).toBe("in_progress");
  });
});
