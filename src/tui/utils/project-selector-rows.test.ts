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
