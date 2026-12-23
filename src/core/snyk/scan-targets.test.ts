import { describe, expect, test } from "bun:test";
import { latestTags, type ScanBranch, scanTargets, withTags } from "./scan-targets";

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);

const BRANCHES: ScanBranch[] = [
  { name: "main", isRemote: false, lastCommitHash: A, upstream: "origin/main" },
  { name: "develop", isRemote: false, lastCommitHash: B },
  { name: "origin/main", isRemote: true, lastCommitHash: A },
  { name: "origin/release", isRemote: true, lastCommitHash: C },
];

/** `main` at A and its upstream at C, this far from each other. */
const moved = (track: Pick<ScanBranch, "ahead" | "behind">): ScanBranch[] => [
  { name: "main", isRemote: false, lastCommitHash: A, upstream: "origin/main", ...track },
  { name: "origin/main", isRemote: true, lastCommitHash: C },
];

describe("scanTargets", () => {
  test("a local branch first, else a remote one, and a missing one without a tip, each once", () => {
    expect(scanTargets(BRANCHES, ["develop", "origin/release", "gone", "develop", "gone"])).toEqual([
      { name: "develop", sha: B },
      { name: "origin/release", sha: C },
      { name: "gone", sha: null },
    ]);
    expect(scanTargets(BRANCHES, ["main"])).toEqual([{ name: "main", sha: A }]);
  });

  test("a branch that is only behind is scanned as the server has it: its own commit is an old one", () => {
    expect(scanTargets(moved({ behind: 3 }), ["main"])).toEqual([{ name: "origin/main", sha: C }]);
    expect(scanTargets(moved({ behind: 3 }), ["main", "origin/main"])).toEqual([{ name: "origin/main", sha: C }]);
  });

  test("a branch only ahead is scanned as it is here, and one with commits on both sides on both", () => {
    expect(scanTargets(moved({ ahead: 2 }), ["main"])).toEqual([{ name: "main", sha: A }]);
    const both = [
      { name: "main", sha: A },
      { name: "origin/main", sha: C },
    ];
    expect(scanTargets(moved({ ahead: 2, behind: 3 }), ["main", "main", "origin/main"])).toEqual(both);
    // Git didn't say how far apart they are: neither is left out.
    expect(scanTargets(moved({}), ["main"])).toEqual(both);
  });

  test("an upstream that is gone leaves the branch as it is", () => {
    expect(scanTargets(moved({}).slice(0, 1), ["main"])).toEqual([{ name: "main", sha: A }]);
  });
});

describe("latestTags", () => {
  const reader = (tags: Record<string, string>) => {
    const asked: string[] = [];
    const read = async (sha: string) => {
      asked.push(sha);
      const name = tags[sha];
      return name ? { name, sha: B.toUpperCase() } : null;
    };
    return { asked, read };
  };

  test("the newest tag on each branch, once when two share it, and none for a branch without one", async () => {
    const shared = reader({ [A]: "v2.0.0", [B]: "v2.0.0" });
    expect(await latestTags(BRANCHES, ["main", "develop", "origin/release", "gone"], shared.read)).toEqual([
      { name: "v2.0.0", sha: B },
    ]);
    expect(shared.asked).toEqual([A, B, C]);
    const each = reader({ [A]: "v2.0.0", [B]: "v1.9.0" });
    expect((await latestTags(BRANCHES, ["main", "develop"], each.read)).map(tag => tag.name)).toEqual([
      "v2.0.0",
      "v1.9.0",
    ]);
  });

  test("looks on the server's side of a branch that is behind, and here when it is ahead", async () => {
    for (const [track, sha] of [
      [{ behind: 3 }, C],
      [{ ahead: 1, behind: 3 }, C],
      [{ ahead: 1 }, A],
    ] as const) {
      const { asked, read } = reader({});
      await latestTags(moved(track), ["main"], read);
      expect(asked).toEqual([sha]);
    }
  });
});

test("a tag goes on the line of a branch at its commit, else on its own after them", () => {
  const targets = [
    { name: "main", sha: A },
    { name: "gone", sha: null },
  ];
  expect(
    withTags(targets, [
      { name: "v2.0.0", sha: A },
      { name: "v1.9.0", sha: B },
      { name: "stable", sha: B },
    ]),
  ).toEqual([
    { name: "main, v2.0.0", sha: A },
    { name: "gone", sha: null },
    { name: "v1.9.0, stable", sha: B },
  ]);
  expect(targets[0]?.name).toBe("main");
});
