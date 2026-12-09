/** Sonar's section of Help → Providers and of `codepulse --help`: its Menu rows explained. */
import type { HelpRow } from "../../keybinds";
import { providerExplanation } from "../../setting-explanations";
import { SONAR_SETUP } from "./menu-items";

export const SONAR_HELP: readonly HelpRow[] = [
  { kind: "section", label: "Sonar" },
  {
    kind: "binding",
    key: "Enabled",
    desc: `${providerExplanation("Sonar", SONAR_SETUP.shows)} Data loads once the server, token and a project are set.`,
    indent: 1,
  },
  { kind: "binding", key: "Last refresh", desc: "When Sonar data last loaded successfully.", indent: 1 },
  { kind: "binding", key: "Server", desc: "The SonarQube Server's HTTPS address.", indent: 1 },
  {
    kind: "binding",
    key: "Token from",
    desc: "Where the token comes from: variable (an environment variable) or command (where personal tokens aren't allowed).",
    indent: 1,
  },
  {
    kind: "binding",
    key: "Token variable",
    desc: "Environment variable holding a Sonar user token. Default is SONAR_TOKEN.",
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
    desc: "Maximum cached commit analyses per repository. Options: 50, 100, 200, 500, 1000. Default 200.",
    indent: 1,
  },
  {
    kind: "binding",
    key: "Fetch size",
    desc: "How many analyses are read per branch. Options: 10, 20, 50. Default 20.",
    indent: 1,
  },
  {
    kind: "binding",
    key: "Auto refresh",
    desc: "Look for new analyses and queued scans while the Sonar view or the Dashboard is shown. Options: off, 2m, 5m, 10m. Default 2m.",
    indent: 1,
  },
  {
    kind: "binding",
    key: "New project",
    desc: "Add a project by its exact key, as Sonar shows it on the project's page (2598_shop:web).",
    indent: 1,
  },
  { kind: "spacer" },
];
