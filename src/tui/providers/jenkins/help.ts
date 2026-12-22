/** Jenkins's section of Help → Providers and of `codepulse --help`: its Menu rows explained. */
import { cacheCountHelpRow, providerHelpSection, tokenHelpRows } from "../../keybinds";
import { providerExplanation } from "../../setting-explanations";
import { JENKINS_SETUP } from "./menu-items";

export const JENKINS_HELP = providerHelpSection("Jenkins", [
  [
    "Enabled",
    `${providerExplanation("Jenkins", JENKINS_SETUP.shows)} Data loads once username, token and a job are set.`,
  ],
  ["Last refresh", "When Jenkins data last loaded successfully."],
  ["Username", "Jenkins username for Basic authentication."],
  ...tokenHelpRows("a Jenkins API token", "JENKINS_TOKEN"),
  cacheCountHelpRow("build snapshots"),
  [
    "Fetch size",
    "How many graph commits are queried, and how many recent builds to inspect per job. Options: 10, 20, 50. Default 20.",
  ],
  [
    "Auto refresh",
    "Re-query running builds and look for new ones while the Jenkins view or the Dashboard is shown. Options: off, 2m, 5m, 10m. Default 2m. Git Auto refresh stays git-only.",
  ],
  [
    "New job",
    "Add a job or multibranch pipeline URL (not one already listed). ↓ lists the jobs on Jenkins, those built from this repository first. Type is detected automatically. Up to 25 enabled branches load across all parents.",
  ],
]);
