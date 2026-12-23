/**
 * A fake Snyk CLI for tests: a `snyk` on a folder put first on PATH that runs `script` with Bun, installed as npm
 * installs Snyk (a package with its `bin`), or beside the folder (`local`). The environment returned runs it.
 */
import { chmod, copyFile, mkdir, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";

export async function fakeSnyk(
  binPath: string,
  script: string,
  local = false,
): Promise<Record<string, string | undefined>> {
  await mkdir(binPath, { recursive: true });
  const packagePath = local ? join(binPath, "..", "snyk") : join(binPath, "node_modules", "snyk");
  await mkdir(packagePath, { recursive: true });
  const entryPath = join(packagePath, "cli.js");
  await writeFile(join(packagePath, "package.json"), JSON.stringify({ bin: { snyk: "cli.js" } }));
  await writeFile(entryPath, script);
  if (process.platform === "win32") {
    await copyFile(process.execPath, join(binPath, "node.exe"));
    const relativeEntry = local ? "..\\snyk\\cli.js" : "node_modules\\snyk\\cli.js";
    await writeFile(join(binPath, "snyk.cmd"), `@echo off\r\n"%~dp0node.exe" "%~dp0${relativeEntry}" %*\r\n`);
  } else {
    const executable = join(binPath, "snyk");
    await writeFile(executable, '#!/bin/sh\nexec "$FAKE_SNYK_BUN" "$FAKE_SNYK_ENTRY" "$@"\n');
    await chmod(executable, 0o755);
  }
  // Windows' own `Path` goes: beside `PATH`, a child process may keep it instead and miss the fake.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== "PATH"));
  return {
    ...env,
    PATH: `${binPath}${delimiter}${process.env.PATH ?? ""}`,
    FAKE_SNYK_BUN: process.execPath,
    FAKE_SNYK_ENTRY: entryPath,
  };
}
