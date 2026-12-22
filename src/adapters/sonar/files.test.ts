import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeFolder } from "../../testing/remove-folder";
import { readSonarKeyFiles } from "./files";

test("the repository's files a Sonar key is written in, those it has", async () => {
  const root = mkdtempSync(join(tmpdir(), "codepulse-sonar-files-"));
  try {
    writeFileSync(join(root, "pom.xml"), "<sonar.projectKey>shop</sonar.projectKey>");
    writeFileSync(join(root, "README.md"), "sonar.projectKey=not-read");
    expect(readSonarKeyFiles(root)).toEqual([{ name: "pom.xml", text: "<sonar.projectKey>shop</sonar.projectKey>" }]);
    expect(readSonarKeyFiles(join(root, "missing"))).toEqual([]);
  } finally {
    await removeFolder(root);
  }
});
