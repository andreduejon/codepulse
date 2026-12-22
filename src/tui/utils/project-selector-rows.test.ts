import { expect, test } from "bun:test";
import { buildProjectSelectorRows, isRepoRow } from "./project-selector-rows";

test("on Windows the open repository, named by Git as C:/…, is the current one", () => {
  const rows = buildProjectSelectorRows(
    [
      { path: "C:\\code\\shop", appName: "shop" },
      { path: "C:\\code\\web", appName: "web" },
    ],
    "C:/code/shop",
    "",
    "win32",
  );
  expect(rows.filter(isRepoRow).map(row => [row.label, row.current])).toEqual([
    ["shop", true],
    ["web", false],
  ]);
});

test("same-named repositories on Windows show the folders that tell them apart, not the whole path", () => {
  const rows = buildProjectSelectorRows(
    [
      { path: "C:\\Users\\alice\\work\\team-a\\api", appName: "api" },
      { path: "C:\\Users\\alice\\work\\team-b\\api", appName: "api" },
    ],
    undefined,
    "C:\\Users\\alice",
  );
  expect(rows.filter(isRepoRow).map(row => row.detail)).toEqual(["team-a\\api", "team-b\\api"]);
});

test("a folder beside the home folder, its name starting with home's, keeps its whole path: only home is ~", () => {
  const rows = buildProjectSelectorRows(
    [{ path: "/Users/alice-work/api" }, { path: "/Users/alice/api" }, { path: "/srv/Users/alice/x/api" }],
    undefined,
    "/Users/alice",
  );
  expect(rows.filter(isRepoRow).map(row => row.detail)).toEqual([
    "/Users/alice-work/api",
    "~/api",
    "/srv/Users/alice/x/api",
  ]);
});
