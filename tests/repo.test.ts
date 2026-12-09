import { describe, expect, test } from "bun:test";
import { parseDiffTreeOutput, parseStatusPorcelain } from "../src/adapters/git/repo";
import {
  parseCommitLine,
  parseNumstatOutput,
  parseRefs,
  parseStashEntry,
  parseTagLine,
  parseTrackInfo,
  RS,
  resolveRenamePath,
} from "../src/core/git/log";
import { computeFileWidths } from "../src/tui/components/detail-types";

const commitLine = (
  hash: string,
  shortHash: string,
  parents: string,
  refs: string,
  subject: string,
  author = "Author",
  email = "a@b.com",
  date = "2024-01-01T00:00:00Z",
  committer = author,
  committerEmail = email,
  commitDate = date,
) => [hash, shortHash, parents, refs, subject, author, email, date, committer, committerEmail, commitDate].join(RS);

describe("parseRefs", () => {
  const remotes = new Set(["origin", "upstream"]);
  test.each<[string, string, Set<string>, ReturnType<typeof parseRefs>]>([
    ["empty", "", new Set<string>(), []],
    ["blank", "   ", new Set<string>(), []],
    ["HEAD -> branch", "HEAD -> main", remotes, [{ name: "main", type: "branch", isCurrent: true }]],
    ["bare HEAD", "HEAD", new Set<string>(), [{ name: "HEAD", type: "head", isCurrent: true }]],
    ["tag", "tag: v1.0.0", new Set<string>(), [{ name: "v1.0.0", type: "tag", isCurrent: false }]],
    ["origin remote", "origin/main", remotes, [{ name: "origin/main", type: "remote", isCurrent: false }]],
    ["upstream remote", "upstream/feature", remotes, [{ name: "upstream/feature", type: "remote", isCurrent: false }]],
    [
      "refs/remotes/ prefix",
      "refs/remotes/origin/main",
      new Set<string>(),
      [{ name: "origin/main", type: "remote", isCurrent: false }],
    ],
    [
      "local branch with slash",
      "feature/my-feature",
      remotes,
      [{ name: "feature/my-feature", type: "branch", isCurrent: false }],
    ],
    ["refs/stash", "refs/stash", remotes, [{ name: "refs/stash", type: "stash", isCurrent: false }]],
    ["stash@{0}", "stash@{0}", new Set<string>(), [{ name: "stash@{0}", type: "stash", isCurrent: false }]],
    ["stash@{2}", "stash@{2}", new Set<string>(), [{ name: "stash@{2}", type: "stash", isCurrent: false }]],
    [
      "comma inside branch name",
      "HEAD -> feature,one, origin/feature,one, tag: v1,2",
      new Set(["origin"]),
      [
        { name: "feature,one", type: "branch", isCurrent: true },
        { name: "origin/feature,one", type: "remote", isCurrent: false },
        { name: "v1,2", type: "tag", isCurrent: false },
      ],
    ],
    [
      "full decorations keep local origin/x distinct from remote",
      "HEAD -> refs/heads/origin/topic, tag: refs/tags/v1, refs/remotes/origin/main, refs/heads/main",
      new Set(["origin"]),
      [
        { name: "origin/topic", type: "branch", isCurrent: true },
        { name: "v1", type: "tag", isCurrent: false },
        { name: "origin/main", type: "remote", isCurrent: false },
        { name: "main", type: "branch", isCurrent: false },
      ],
    ],
    [
      "multiple refs on one commit",
      "HEAD -> develop, origin/develop, tag: v2.0",
      new Set(["origin"]),
      [
        { name: "develop", type: "branch", isCurrent: true },
        { name: "origin/develop", type: "remote", isCurrent: false },
        { name: "v2.0", type: "tag", isCurrent: false },
      ],
    ],
  ])("%s", (_l, raw, rem, expected) => expect(parseRefs(raw, rem)).toEqual(expected));
});

describe("parseCommitLine, RS & parseTagLine", () => {
  test("parses valid commit, root commit, special characters, malformed lines, and RS constant", () => {
    expect([RS, RS.length, RS.codePointAt(0)]).toEqual(["\x1e", 1, 0x1e]);

    const hash = "abc123def456abc123def456abc123def456abc1";
    expect(
      parseCommitLine(
        commitLine(
          hash,
          "abc123d",
          "parent1 parent2",
          "HEAD -> main, tag: v1.0",
          "fix: something important",
          "Test Author",
          "test@example.com",
          "2024-01-15T10:30:00+01:00",
          "Other Person",
          "other@example.com",
          "2024-01-15T11:00:00+01:00",
        ),
        new Set(["origin"]),
      ),
    ).toEqual({
      hash,
      shortHash: "abc123d",
      parents: ["parent1", "parent2"],
      refs: [
        { name: "main", type: "branch", isCurrent: true },
        { name: "v1.0", type: "tag", isCurrent: false },
      ],
      subject: "fix: something important",
      body: "",
      author: "Test Author",
      authorEmail: "test@example.com",
      authorDate: "2024-01-15T10:30:00+01:00",
      committer: "Other Person",
      committerEmail: "other@example.com",
      commitDate: "2024-01-15T11:00:00+01:00",
    });

    expect(parseCommitLine(commitLine("aaa111", "aaa111", "", "", "Initial commit"), new Set())).toMatchObject({
      parents: [],
      refs: [],
    });
    const special = "fix(scope): handle <angle> & \"quotes\" + 'apostrophes'";
    expect(parseCommitLine(commitLine("bbb222", "bbb222", "parent1", "", special), new Set())?.subject).toBe(special);
    expect(parseCommitLine(`abc${RS}def${RS}ghi`, new Set())).toBeNull();
    expect(parseCommitLine("", new Set())).toBeNull();
  });

  test.each<[string, string, ReturnType<typeof parseTagLine>]>([
    [
      "annotated with full info",
      ["refs/tags/v1.0.0", "tag", "Jane Doe", "2024-06-15T12:00:00+02:00", "Release v1.0.0"].join(RS),
      {
        name: "v1.0.0",
        type: "annotated",
        tagger: "Jane Doe",
        taggerDate: "2024-06-15T12:00:00+02:00",
        message: "Release v1.0.0",
      },
    ],
    ["lightweight", ["refs/tags/v0.1.0", "commit", "", "", ""].join(RS), { name: "v0.1.0", type: "lightweight" }],
    ["annotated empty", ["refs/tags/v2.0", "tag", "", "", ""].join(RS), { name: "v2.0", type: "annotated" }],
    [
      "strips refs/tags/",
      ["refs/tags/release/v3.0", "commit", "", "", ""].join(RS),
      { name: "release/v3.0", type: "lightweight" },
    ],
    ["empty line", "", null],
    ["truncated line", `refs/tags/v1${RS}tag`, null],
  ])("parseTagLine: %s", (_l, line, expected) => expect(parseTagLine(line)).toEqual(expected));
});

describe("parseTrackInfo & parseStashEntry", () => {
  test.each([
    ["ahead only", "ahead 3", 3, undefined],
    ["behind only", "behind 5", undefined, 5],
    ["ahead and behind", "ahead 3, behind 2", 3, 2],
    ["empty", "", undefined, undefined],
    ["whitespace", "   ", undefined, undefined],
    ["gone", "gone", undefined, undefined],
  ])("parseTrackInfo(%s)", (_l, track, ahead, behind) => {
    expect(parseTrackInfo(track)).toEqual({ ahead, behind });
  });

  test("parseStashEntry keeps only first parent, preserves stash ref, and rejects malformed/parentless lines", () => {
    const basic = parseStashEntry(
      commitLine(
        "abc123def456abc123def456abc123def456abc123",
        "abc123d",
        "parent1111 parent2222",
        "stash@{0}",
        "WIP on main: fix typo",
        "John Doe",
        "john@example.com",
        "2024-06-15T12:00:00+02:00",
      ),
    );
    expect(basic).toMatchObject({
      hash: "abc123def456abc123def456abc123def456abc123",
      shortHash: "abc123d",
      parents: ["parent1111"],
      subject: "WIP on main: fix typo",
      author: "John Doe",
      refs: [{ name: "stash@{0}", type: "stash", isCurrent: false }],
    });
    const three = parseStashEntry(commitLine("a".repeat(40), "aaaaaaa", "parent1 parent2 parent3", "stash@{2}", "WIP"));
    expect(three).toMatchObject({ parents: ["parent1"], refs: [{ name: "stash@{2}", type: "stash" }] });
    const five = parseStashEntry(commitLine("f".repeat(40), "fffffff", "parenthash123", "stash@{5}", "On develop"));
    expect(five?.refs).toEqual([{ name: "stash@{5}", type: "stash", isCurrent: false }]);
    expect(parseStashEntry("")).toBeNull();
    expect(parseStashEntry(`only${RS}two`)).toBeNull();
    expect(parseStashEntry(commitLine("a".repeat(40), "aaaaaaa", "", "stash@{0}", "WIP"))).toBeNull();
  });
});

describe("parseStatusPorcelain, parseDiffTreeOutput, computeFileWidths, resolveRenamePath & parseNumstatOutput", () => {
  test.each([
    ["empty", "", null],
    ["blank", "  \n  ", null],
    ["newlines", "\n\n\n", null],
    ["too short", "X", null],
    ["staged", "M  src/app.ts\nA  src/new.ts\nD  old.ts\n", { staged: 3, unstaged: 0, untracked: 0 }],
    ["unstaged", " M src/app.ts\n M src/other.ts\n", { staged: 0, unstaged: 2, untracked: 0 }],
    ["untracked", "?? newfile.ts\n?? another.ts\n", { staged: 0, unstaged: 0, untracked: 2 }],
    [
      "mixed",
      "M  staged-only.ts\n M unstaged-only.ts\nMM both.ts\n?? newfile.ts",
      { staged: 2, unstaged: 2, untracked: 1 },
    ],
  ])("parseStatusPorcelain: %s", (_l, out, expected) => expect(parseStatusPorcelain(out)).toEqual(expected));

  const z = (...entries: string[]) => entries.map(e => `${e}\0`).join("");
  test("parseDiffTreeOutput handles raw+numstat, renames, binary, empty, missing raw, and special chars", () => {
    expect(
      parseDiffTreeOutput(
        z(
          ":100644 100644 abc1234 def5678 M",
          "src/app.tsx",
          ":000000 100644 0000000 abc1234 A",
          "src/new-file.ts",
          ":100644 000000 abc1234 0000000 D",
          "old-file.ts",
          "12\t3\tsrc/app.tsx",
          "45\t0\tsrc/new-file.ts",
          "0\t10\told-file.ts",
        ),
      ),
    ).toEqual([
      { path: "src/app.tsx", additions: 12, deletions: 3, status: "M" },
      { path: "src/new-file.ts", additions: 45, deletions: 0, status: "A" },
      { path: "old-file.ts", additions: 0, deletions: 10, status: "D" },
    ]);
    expect(parseDiffTreeOutput(z(":100644 100644 a b R100", "old.ts", "new.ts", "0\t0\t", "old.ts", "new.ts"))).toEqual(
      [{ path: "new.ts", additions: 0, deletions: 0, status: "R" }],
    );
    expect(parseDiffTreeOutput(z(":100644 100644 a b M", "image.png", "-\t-\timage.png"))).toEqual([
      { path: "image.png", additions: 0, deletions: 0, status: "M" },
    ]);
    expect(parseDiffTreeOutput("")).toEqual([]);
    expect(parseDiffTreeOutput("\0")).toEqual([]);
    expect(parseDiffTreeOutput(z("5\t2\tsrc/file.ts"))[0].status).toBe("M");
    const names = ["path\twith\ttabs", "two\nlines", 'say "hi"'];
    expect(
      parseDiffTreeOutput(z(...names.flatMap(n => [":100644 100644 a b M", n]), ...names.map(n => `1\t2\t${n}`))).map(
        f => f.path,
      ),
    ).toEqual(names);
  });

  test.each([
    [
      "sums",
      [
        { additions: 10, deletions: 3 },
        { additions: 25, deletions: 7 },
        { additions: 100, deletions: 0 },
      ],
      { totalAdd: 135, totalDel: 10 },
    ],
    [
      "widths",
      [
        { additions: 999, deletions: 50 },
        { additions: 1, deletions: 1 },
      ],
      { totalAdd: 1000, totalDel: 51, addColWidth: 5, delColWidth: 3 },
    ],
    ["empty", [], { totalAdd: 0, totalDel: 0, addColWidth: 2, delColWidth: 2 }],
    ["zeroes", [{ additions: 0, deletions: 0 }], { totalAdd: 0, totalDel: 0, addColWidth: 2, delColWidth: 2 }],
  ])("computeFileWidths(%s)", (_l, files, expected) => expect(computeFileWidths(files)).toMatchObject(expected));

  test.each([
    ["plain", "src/git/repo.ts", "src/git/repo.ts"],
    ["top-level", "{old.txt => new.txt}", "new.txt"],
    [
      "in dir",
      "src/components/dialogs/{operations-dialog.tsx => menu-dialog.tsx}",
      "src/components/dialogs/menu-dialog.tsx",
    ],
    ["dir move", "{src/old => dst/new}/file.txt", "dst/new/file.txt"],
    [
      "shared prefix",
      "cicd/{api/openapi-generator-cli-7.9.0.jar => openapi-generator/openapi-generator-cli-7.10.0.jar}",
      "cicd/openapi-generator/openapi-generator-cli-7.10.0.jar",
    ],
    ["empty old", "{ => src}/file.ts", "src/file.ts"],
    ["empty new", "{src => }/file.ts", "file.ts"],
  ])("resolveRenamePath(%s)", (_l, path, expected) => expect(resolveRenamePath(path)).toBe(expected));

  test.each<[string, string, ReturnType<typeof parseNumstatOutput>]>([
    [
      "normal",
      "10\t5\tsrc/app.tsx\n3\t1\tsrc/utils.ts\n",
      [
        { path: "src/app.tsx", additions: 10, deletions: 5, status: "M" },
        { path: "src/utils.ts", additions: 3, deletions: 1, status: "M" },
      ],
    ],
    [
      "rename",
      "5\t5\tsrc/components/dialogs/{operations-dialog.tsx => menu-dialog.tsx}\n",
      [{ path: "src/components/dialogs/menu-dialog.tsx", additions: 5, deletions: 5, status: "M" }],
    ],
    ["binary", "-\t-\timage.png\n", [{ path: "image.png", additions: 0, deletions: 0, status: "M" }]],
    ["empty", "", []],
    ["newline", "\n", []],
  ])("parseNumstatOutput(%s)", (_l, out, expected) => expect(parseNumstatOutput(out)).toEqual(expected));
});
