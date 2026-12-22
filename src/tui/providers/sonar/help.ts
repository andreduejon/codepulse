/** Sonar's section of Help → Providers and of `codepulse --help`: its Menu rows explained. */
import { cacheCountHelpRow, providerHelpSection, tokenHelpRows } from "../../keybinds";
import { providerExplanation } from "../../setting-explanations";
import { SONAR_SETUP } from "./menu-items";

export const SONAR_HELP = providerHelpSection("Sonar", [
  [
    "Enabled",
    `${providerExplanation("Sonar", SONAR_SETUP.shows)} Data loads once the server, token and a project are set.`,
  ],
  ["Last refresh", "When Sonar data last loaded successfully."],
  ["Server", "The SonarQube Server's HTTPS address."],
  ...tokenHelpRows("a Sonar user token", "SONAR_TOKEN"),
  cacheCountHelpRow("analyses"),
  ["Fetch size", "How many analyses are read per branch. Options: 10, 20, 50. Default 20."],
  [
    "Auto refresh",
    "Look for new analyses and queued scans while the Sonar view or the Dashboard is shown. Options: off, 2m, 5m, 10m. Default 2m.",
  ],
  [
    "New project",
    "Add a project by its exact key, as Sonar shows it on the project's page (2598_shop:web). ↓ lists the keys in this repository's files and the server's projects named after it.",
  ],
]);
