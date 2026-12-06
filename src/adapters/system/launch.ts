/**
 * Starting a tool on Windows without handing its arguments to cmd.exe to read: a Node tool's `.cmd` shim (npm, pnpm,
 * the Snyk CLI) through its Node, and for a version check a `.cmd` or `.bat` launcher (Maven's `mvn.cmd`, Gradle's
 * `gradle.bat`) through cmd.exe with only its path and fixed arguments.
 */
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

/** Finds a command on PATH, as `Bun.which` does. */
export type Which = (name: string) => string | null;

/**
 * Where npm and Yarn put a tool's package beside its shim: the package's own folder (a global npm install, Node's own
 * npm), corepack's (pnpm), and for the Snyk CLI Yarn's global folders.
 */
function packageFiles(binDirectory: string, name: string): string[] {
  const own = join(binDirectory, "node_modules", name, "package.json");
  if (name === "snyk")
    return [
      own,
      join(binDirectory, "..", "snyk", "package.json"),
      join(binDirectory, "..", "Data", "global", "node_modules", "snyk", "package.json"),
    ];
  return [own, join(binDirectory, "node_modules", "corepack", "package.json")];
}

/**
 * A Node tool's `.cmd` shim as its Node and the script the package's `bin` names, from the first package beside it
 * that has it; null when none does.
 */
export async function nodeShimEntry(shim: string, name: string, which: Which): Promise<string[] | null> {
  for (const packagePath of packageFiles(dirname(shim), name)) {
    let metadata: { bin?: string | Record<string, string> };
    try {
      metadata = JSON.parse(await readFile(packagePath, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    const script = typeof metadata.bin === "string" ? metadata.bin : metadata.bin?.[name];
    if (!script) continue;
    const node = which(join(dirname(shim), "node.exe")) ?? which("node.exe");
    if (!node) throw new Error(`Unable to resolve the Node.js runtime for ${name}.`);
    return [node, resolve(dirname(packagePath), script)];
  }
  return null;
}

/** The Node tools started by name whose Windows `.cmd` shims go through their Node. */
export const NODE_TOOLS = new Set(["snyk", "npm", "pnpm"]);

/**
 * On Windows, a Node tool started by name (`["npm", "view", …]`) as it can run: its `.exe`, or its `.cmd` shim through
 * its Node. The command as it is when it isn't on PATH (spawning it then says so).
 */
export async function nodeToolCommand(command: string[], which: Which): Promise<string[]> {
  const name = command[0] ?? "";
  const executable = which(`${name}.exe`) ?? which(`${name}.cmd`) ?? which(name);
  if (!executable) return command;
  if (!/\.cmd$/i.test(executable)) return [executable, ...command.slice(1)];
  const entry = await nodeShimEntry(executable, name, which);
  if (!entry) throw new Error(`Unable to resolve the ${name} entrypoint for ${name}.cmd.`);
  return [...entry, ...command.slice(1)];
}

/** Whether a path is a Windows batch launcher, which only cmd.exe runs. */
export const isBatch = (path: string) => /\.(cmd|bat)$/i.test(path);

/**
 * A `.cmd` or `.bat` launcher with fixed arguments of our own (`--version`), as cmd.exe runs it: spawn it with
 * `windowsVerbatimArguments`. A path cmd.exe would read into (`%`, `"`) is refused.
 */
export function batchCommand(path: string, args: readonly string[], comspec = "cmd.exe"): string[] {
  if (/["%]/.test(path) || args.some(arg => !/^[\w.-]+$/.test(arg)))
    throw new Error(`Unable to start ${path} safely through cmd.exe.`);
  // /s: cmd.exe takes off the outer quotes and runs the rest as it is.
  return [comspec, "/d", "/s", "/c", `""${path}" ${args.join(" ")}"`];
}
