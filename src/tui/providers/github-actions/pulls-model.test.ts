import { describe, expect, test } from "bun:test";
import type { GitHubPullRequest } from "../../../core/github/types";
import { makeGraphChain } from "../../../testing/fixtures";
import { settle } from "../../../testing/wait";
import {
  createPullFilesReader,
  folderKey,
  type Loaded,
  type PullFiles,
  pullAction,
  pullBases,
  pullKeys,
  pullRows,
  RELOAD,
  readyOrMissing,
  versionKey,
} from "./pulls-model";

const pull = (overrides: Partial<GitHubPullRequest> = {}): GitHubPullRequest => ({
  number: 124,
  state: "open",
  createdAt: "2026-12-01T10:00:00Z",
  closedAt: null,
  title: "release: dev into main",
  url: "https://github.com/demo/shop/pull/124",
  draft: false,
  author: "ana-lima",
  headSha: "a".repeat(40),
  headRef: "dev",
  baseRef: "main",
  baseSha: "c".repeat(40),
  updatedAt: "2026-12-01T11:00:00Z",
  ...overrides,
});

const files: PullFiles = {
  mergeBase: "b".repeat(40),
  files: [
    { path: "src/a.ts", status: "M", additions: 12, deletions: 3 },
    { path: "src/b.ts", status: "A", additions: 1, deletions: 0 },
  ] as PullFiles["files"],
};

describe("pullRows", () => {
  test("a closed pull request is one row, an opened one its facts and files, the ended ones after", () => {
    const open = pull();
    const draft = pull({ number: 125, draft: true, author: null as unknown as string });
    const ended = pull({ number: 120, state: "merged" as GitHubPullRequest["state"] });
    const rows = pullRows({
      pulls: [open, draft],
      ended: [ended],
      open: new Set([124]),
      loaded: new Map([[versionKey(open), readyOrMissing(files)]]),
      collapsed: new Set(),
    });
    expect(rows.map(row => row.key)).toEqual([
      "pull:124",
      "pull:124:info:0",
      "pull:124:info:1",
      "pull:124:dir:src/",
      "pull:124:file:src/a.ts",
      "pull:124:file:src/b.ts",
      "pull:125",
      "ended:120",
    ]);
    expect(pullKeys(rows, true)).toEqual([
      RELOAD,
      "pull:124",
      "pull:124:dir:src/",
      "pull:124:file:src/a.ts",
      "pull:124:file:src/b.ts",
      "pull:125",
    ]);
    expect(pullKeys(rows, false)[0]).toBe("pull:124");
  });

  test("an opened one says why its files aren't there, and a collapsed folder hides its files", () => {
    const pr = pull();
    const notes = (loaded?: Loaded) =>
      pullRows({
        pulls: [pr],
        ended: [],
        open: new Set([124]),
        loaded: new Map(loaded ? [[versionKey(pr), loaded]] : []),
        collapsed: new Set(),
      }).flatMap(row => (row.kind === "note" ? [row.text] : []));
    expect(notes().at(-1)).toContain("reading");
    expect(notes({ state: "fetching" }).at(-1)).toContain("fetching");
    expect(notes({ state: "missing" }).at(-1)).toBe("Its commits couldn't be fetched. Reload commit tries again.");

    const rows = pullRows({
      pulls: [pr],
      ended: [],
      open: new Set([124]),
      loaded: new Map([[versionKey(pr), readyOrMissing(files)]]),
      collapsed: new Set([folderKey(pr, "src/")]),
    });
    expect(rows.filter(row => row.kind === "file").map(row => row.key)).toEqual(["pull:124:dir:src/"]);
    expect(pullAction(rows.at(-1), { reload: true, diff: true })).toBe("expand");
  });

  test("Enter's action on each row", () => {
    const pr = pull();
    const rows = pullRows({
      pulls: [pr],
      ended: [],
      open: new Set([124]),
      loaded: new Map([[versionKey(pr), readyOrMissing(files)]]),
      collapsed: new Set(),
    });
    const byKey = (key: string) => rows.find(row => row.key === key);
    expect(pullAction(RELOAD, { reload: true, diff: true })).toBe("reload");
    expect(pullAction(RELOAD, { reload: false, diff: true })).toBeNull();
    expect(pullAction(byKey("pull:124"), { reload: true, diff: true })).toBe("collapse");
    expect(pullAction(byKey("pull:124:dir:src/"), { reload: true, diff: true })).toBe("collapse");
    expect(pullAction(byKey("pull:124:file:src/a.ts"), { reload: true, diff: true })).toBe("view diff");
    expect(pullAction(byKey("pull:124:file:src/a.ts"), { reload: true, diff: false })).toBeNull();
    expect(pullAction(undefined, { reload: true, diff: true })).toBeNull();
  });
});

describe("createPullFilesReader", () => {
  const setup = () => {
    const held = new Map<string, Loaded>();
    const reader = createPullFilesReader({ get: version => held.get(version), set: (v, l) => held.set(v, l) });
    return { held, reader };
  };

  test("reads a version once, and one not found again when asked again", async () => {
    const { held, reader } = setup();
    const pr = pull();
    let calls = 0;
    let answer: PullFiles | null = null;
    const load = async () => {
      calls++;
      return answer;
    };
    reader.want(pr, load);
    expect(held.get(versionKey(pr))).toEqual({ state: "loading" });
    await settle();
    expect(held.get(versionKey(pr))).toEqual({ state: "missing" });
    answer = files;
    reader.want(pr, load);
    await settle();
    expect(held.get(versionKey(pr))?.state).toBe("ready");
    reader.want(pr, load);
    await settle();
    expect(calls).toBe(2);
  });

  test("asked again while it reads, a read that finds nothing reads once more", async () => {
    const { held, reader } = setup();
    const pr = pull();
    const answers: (PullFiles | null)[] = [null, files];
    let calls = 0;
    const load = async (_: GitHubPullRequest, onFetch: () => void) => {
      onFetch();
      return answers[calls++] ?? null;
    };
    reader.want(pr, load);
    reader.want(pr, load);
    await settle();
    expect(calls).toBe(2);
    expect(held.get(versionKey(pr))?.state).toBe("ready");
  });
});

describe("pullBases", () => {
  // A stale `origin/main` at an older commit; GitHub's base is newer, not fetched yet.
  const rows = makeGraphChain(["e".repeat(40)], [{ name: "origin/main", type: "remote", isCurrent: false }]);

  test("GitHub's base alone when it names one: the branch's older commit would list what the target had since", () => {
    expect(pullBases(rows, pull())).toEqual(["c".repeat(40)]);
  });

  test("without it, the commit the branch points at in the graph, then the branch", () => {
    expect(pullBases(rows, pull({ baseSha: "" }))).toEqual(["e".repeat(40), "main"]);
  });
});
