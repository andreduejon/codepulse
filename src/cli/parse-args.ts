import { resolve } from "node:path";
import packageJson from "../../package.json";
import type { AnyProviderModule } from "../tui/providers/module";
import { printHelp } from "./help";

/**
 * Parsed CLI options returned by {@link parseArgs}.
 *
 * Only positional repo path is supported. All other startup config lives
 * in the per-repo config file or is changed in-app.
 */
export interface CliOptions {
  repoPath: string;
}

/**
 * Parse process.argv into a typed {@link CliOptions} object.
 *
 * Handles `--help` / `--version` internally (prints and exits).
 * Exits with code 1 on invalid input.
 */
export function parseArgs(argv: string[], providerModules: readonly AnyProviderModule[] = []): CliOptions {
  const args = argv.slice(2);

  let repoPath = process.cwd();

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    switch (arg) {
      case "--help":
      case "-h":
        printHelp(providerModules);
        process.exit(0);
        break;
      case "--version":
      case "-v":
        console.log(`codepulse v${packageJson.version}`);
        process.exit(0);
        break;
      default:
        if (arg.startsWith("-")) {
          console.error(`Unknown option: ${arg}`);
          printHelp(providerModules);
          process.exit(1);
        } else {
          repoPath = resolve(arg);
        }
    }
  }

  return { repoPath };
}

/** `codepulse scan`'s arguments: what to scan, its help, or why they can't be read. */
export type ScanArgs =
  | { kind: "scan"; repoPaths: string[]; all: boolean; branches: string[]; fetch: boolean }
  | { kind: "help" }
  | { kind: "error"; message: string };

/** The arguments after `codepulse scan`: `[path]… --snyk [--all] [--branch <name>]… [--fetch]`. No path is this folder. */
export function parseScanArgs(args: readonly string[]): ScanArgs {
  const repoPaths: string[] = [];
  let all = false;
  const branches: string[] = [];
  let fetch = false;
  let snyk = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (arg === "--help" || arg === "-h") return { kind: "help" };
    if (arg === "--fetch") fetch = true;
    else if (arg === "--all") all = true;
    else if (arg === "--snyk") snyk = true;
    else if (arg === "--branch" || arg.startsWith("--branch=")) {
      const name = arg === "--branch" ? args[++i] : arg.slice("--branch=".length);
      if (!name || name.startsWith("-")) return { kind: "error", message: "--branch needs a branch name." };
      branches.push(name);
    } else if (arg.startsWith("-")) return { kind: "error", message: `Unknown option: ${arg}` };
    else if (!repoPaths.includes(resolve(arg))) repoPaths.push(resolve(arg));
  }
  // A provider is always named, so a scheduled line keeps its meaning when `scan` learns other providers.
  if (!snyk) return { kind: "error", message: "Name what to scan: --snyk." };
  if (all && repoPaths.length > 0)
    return { kind: "error", message: "--all scans every repository codepulse knows. Leave the paths out." };
  return { kind: "scan", repoPaths: all || repoPaths.length > 0 ? repoPaths : [process.cwd()], all, branches, fetch };
}
