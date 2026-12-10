import { resolve } from "node:path";
import packageJson from "../../package.json";
import { printHelp } from "./help";

export interface CliOptions {
  repoPath: string;
}

export function parseArgs(argv: string[]): CliOptions {
  const args = argv.slice(2);

  let repoPath = process.cwd();

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    switch (arg) {
      case "--help":
      case "-h":
        printHelp();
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
          printHelp();
          process.exit(1);
        } else {
          repoPath = resolve(arg);
        }
    }
  }

  return { repoPath };
}
