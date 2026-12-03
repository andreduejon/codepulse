/** Sonar's section of Help → Providers and of `codepulse --help`: its Menu rows explained. */
import type { HelpRow } from "../../keybinds";

export const SONAR_HELP: readonly HelpRow[] = [
  { kind: "section", label: "Sonar" },
  {
    kind: "binding",
    key: "Enabled",
    desc: "Allow switching to the Sonar view in the graph. Data loads once the server, token and a project are set.",
    indent: 1,
  },
  { kind: "binding", key: "Last refresh", desc: "When Sonar data last loaded successfully.", indent: 1 },
  { kind: "binding", key: "Server", desc: "The SonarQube Server's HTTPS address.", indent: 1 },
  {
    kind: "binding",
    key: "Token",
    desc: "Environment variable holding a Sonar user token. Default is SONAR_TOKEN.",
    indent: 1,
  },
  {
    kind: "binding",
    key: "Cache count",
    desc: "Maximum cached commit analyses per repository. Options: 10, 20, 50, 100, 200, 500. Default 20.",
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
