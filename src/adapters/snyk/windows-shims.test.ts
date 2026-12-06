import { afterEach, expect, spyOn, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runSnykCommand } from "./scanner";

const platform = process.platform;
const roots: string[] = [];
const spies: { mockRestore: () => void }[] = [];
afterEach(async () => {
  for (const spy of spies.splice(0)) spy.mockRestore();
  Object.defineProperty(process, "platform", { value: platform });
  await Promise.all(
    roots.splice(0).map(path => rm(path, { recursive: true, force: true, maxRetries: 50, retryDelay: 100 })),
  );
});

/** A Windows folder on PATH with `files` in it, each one runnable, and the command Bun was asked to start. */
async function windowsBin(files: Record<string, string>) {
  const bin = await mkdtemp(join(tmpdir(), "codepulse-shims-"));
  roots.push(bin);
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(bin, path, ".."), { recursive: true });
    await writeFile(join(bin, path), text);
    await chmod(join(bin, path), 0o755);
  }
  const started: string[][] = [];
  const spawn = spyOn(Bun, "spawn").mockImplementation(((command: string[]) => {
    started.push(command);
    return {
      pid: 1,
      stdout: new Response("11.4.2\n").body,
      stderr: new Response("").body,
      exited: Promise.resolve(0),
      exitCode: 0,
    } as unknown as ReturnType<typeof Bun.spawn>;
  }) as typeof Bun.spawn);
  spies.push(spawn);
  Object.defineProperty(process, "platform", { value: "win32" });
  const run = (command: string[]) => runSnykCommand(command, { cwd: bin, env: { PATH: bin } });
  return { bin, started, run };
}

test("on Windows, Node's npm.cmd starts through its Node, never through cmd.exe", async () => {
  const { bin, started, run } = await windowsBin({
    "npm.cmd": "@echo off\r\n",
    "node.exe": "",
    "node_modules/npm/package.json": JSON.stringify({ bin: { npm: "bin/npm-cli.js", npx: "bin/npx-cli.js" } }),
  });
  expect((await run(["npm", "--version"])).stdout).toBe("11.4.2\n");
  expect(started[0]).toEqual([
    join(bin, "node.exe"),
    join(bin, "node_modules", "npm", "bin", "npm-cli.js"),
    "--version",
  ]);
});

test("on Windows, pnpm from corepack starts through its Node", async () => {
  const { bin, started, run } = await windowsBin({
    "pnpm.cmd": "@echo off\r\n",
    "node.exe": "",
    "node_modules/corepack/package.json": JSON.stringify({
      bin: { corepack: "dist/corepack.js", pnpm: "dist/pnpm.js" },
    }),
  });
  await run(["pnpm", "view", "left-pad", "versions", "--json"]);
  expect(started[0]).toEqual([
    join(bin, "node.exe"),
    join(bin, "node_modules", "corepack", "dist", "pnpm.js"),
    "view",
    "left-pad",
    "versions",
    "--json",
  ]);
});

test("on Windows, pnpm.exe starts as it is, and a shim it can't resolve isn't started", async () => {
  const { bin, started, run } = await windowsBin({ "pnpm.exe": "", "npm.cmd": "@echo off\r\n" });
  await run(["pnpm", "--version"]);
  expect(started[0]).toEqual([join(bin, "pnpm.exe"), "--version"]);
  const unresolved = await windowsBin({ "npm.cmd": "@echo off\r\n" });
  await expect(unresolved.run(["npm", "--version"])).rejects.toThrow(
    "Unable to resolve the npm entrypoint for npm.cmd.",
  );
  expect(unresolved.started).toEqual([]);
});
