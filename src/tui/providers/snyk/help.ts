/** Snyk's section of Help → Providers and of `codepulse --help`: its Menu rows explained. */
import type { HelpRow } from "../../keybinds";
import { providerExplanation } from "../../setting-explanations";
import { SNYK_SETUP } from "./menu-items";

export const SNYK_HELP: readonly HelpRow[] = [
  { kind: "section", label: "Snyk" },
  {
    kind: "binding",
    key: "Enabled",
    desc: `${providerExplanation("Snyk", SNYK_SETUP.shows)} Scans need the token.`,
    indent: 1,
  },
  {
    kind: "binding",
    key: "Last scan",
    desc: "When a Snyk scan last finished.",
    indent: 1,
  },
  {
    kind: "binding",
    key: "Token from",
    desc: "Where the token comes from: variable (an environment variable) or command (where personal tokens aren't allowed).",
    indent: 1,
  },
  {
    kind: "binding",
    key: "Token variable",
    desc: "Environment variable holding a Snyk API token. Default is SNYK_TOKEN.",
    indent: 1,
  },
  {
    kind: "binding",
    key: "Command",
    desc: "With Token from command: what prints the token, like a password manager's command. It runs without a shell, once, and again after the server refused the token. The token stays in memory only.",
    indent: 1,
  },
  {
    kind: "binding",
    key: "Cache count",
    desc: "Maximum cached commit scans per repository. Options: 50, 100, 200, 500, 1000. Default 200.",
    indent: 1,
  },
  {
    kind: "binding",
    key: "Stale after",
    desc: "A scan older than this shows its age in yellow, in the Snyk view and on the Dashboard: new vulnerabilities may have been published since. Options: 1d, 3d, 5d, 7d, 10d, 14d. Default 7d.",
    indent: 1,
  },
  {
    kind: "binding",
    key: "New branch",
    desc: "Add a concrete local branch. Its tip auto-scans once, from when the repository loads, when it has no cached scan.",
    indent: 1,
  },
  {
    kind: "binding",
    key: "Scan / Rescan commit",
    desc: "Open commit details, select Scan commit or Rescan commit, and press Enter. Existing results remain historical snapshots until rescanned.",
    indent: 1,
  },
  {
    kind: "binding",
    key: "Scan working tree",
    desc: "On the uncommitted node: scans the files as they are now, new ones too, and marks what is new against HEAD. Only when asked. Never cached, it goes once a dependency file or HEAD changes.",
    indent: 1,
  },
  { kind: "spacer" },
];
