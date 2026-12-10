import { describe, expect, test } from "bun:test";
import { buildCommitLogArgs, RS } from "../src/core/git/log";
import { DEFAULT_MAX_COUNT } from "../src/core/settings/config";

const FMT = `--format=%H${RS}%h${RS}%P${RS}%D${RS}%s${RS}%an${RS}%ae${RS}%aI${RS}%cn${RS}%ce${RS}%cI`;
const BASE = ["log", "--topo-order", "--decorate=full", FMT];

describe("buildCommitLogArgs", () => {
  test.each([
    ["defaults", {}, [...BASE, `--max-count=${DEFAULT_MAX_COUNT}`]],
    ["custom maxCount", { maxCount: 50 }, [...BASE, "--max-count=50"]],
    ["maxCount=1", { maxCount: 1 }, [...BASE, "--max-count=1"]],
    ["skip > 0", { skip: 200 }, [...BASE, `--max-count=${DEFAULT_MAX_COUNT}`, "--skip=200"]],
    ["skip = 0 omitted", { skip: 0 }, [...BASE, `--max-count=${DEFAULT_MAX_COUNT}`]],
    ["negative skip omitted", { skip: -5 }, [...BASE, `--max-count=${DEFAULT_MAX_COUNT}`]],
    ["all=false adds no revisions", { all: false }, [...BASE, `--max-count=${DEFAULT_MAX_COUNT}`]],
    [
      "all=true lists branches/remotes/tags/HEAD",
      { all: true },
      [
        ...BASE,
        `--max-count=${DEFAULT_MAX_COUNT}`,
        "--branches",
        "--remotes",
        "--tags",
        "--ignore-missing",
        "HEAD",
        "--",
      ],
    ],
    [
      "branch disambiguated with --",
      { branch: "feature/foo" },
      [...BASE, `--max-count=${DEFAULT_MAX_COUNT}`, "feature/foo", "--"],
    ],
    [
      "all=true takes precedence over branch",
      { all: true, branch: "main" },
      [
        ...BASE,
        `--max-count=${DEFAULT_MAX_COUNT}`,
        "--branches",
        "--remotes",
        "--tags",
        "--ignore-missing",
        "HEAD",
        "--",
      ],
    ],
    [
      "skip + maxCount + all",
      { maxCount: 100, skip: 300, all: true },
      [...BASE, "--max-count=100", "--skip=300", "--branches", "--remotes", "--tags", "--ignore-missing", "HEAD", "--"],
    ],
    [
      "skip + maxCount + branch",
      { maxCount: 50, skip: 100, branch: "develop" },
      [...BASE, "--max-count=50", "--skip=100", "develop", "--"],
    ],
  ])("%s", (_l, opts, expected) => expect(buildCommitLogArgs(opts)).toEqual(expected));
});
