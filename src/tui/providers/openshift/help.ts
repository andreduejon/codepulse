/** OpenShift's section of Help → Providers and of `codepulse --help`: its Menu rows explained. */
import { cacheCountHelpRow, providerHelpSection, tokenHelpRows } from "../../keybinds";
import { providerExplanation } from "../../setting-explanations";
import { OPENSHIFT_SETUP } from "./menu-items";

export const OPENSHIFT_HELP = providerHelpSection("OpenShift", [
  [
    "Enabled",
    `${providerExplanation("OpenShift", OPENSHIFT_SETUP.shows)} Data loads once server, token and a namespace are set.`,
  ],
  ["Last refresh", "When OpenShift data last loaded successfully."],
  ["Server", "OpenShift API server URL."],
  ["Console", "Optional web console URL, so o opens namespaces and resources in the browser."],
  ...tokenHelpRows("an OpenShift API token", "OPENSHIFT_TOKEN", "oc whoami --show-token"),
  cacheCountHelpRow("build snapshots"),
  ["Fetch size", "How many graph commits are eligible for background build matching. Options: 10, 20, 50. Default 20."],
  [
    "Auto refresh",
    "Poll Builds and ImageStreamTags while the OpenShift view or the Dashboard is shown. Options: off, 2m, 5m, 10m. Default 2m. Live Deployments, DeploymentConfigs and Pods use watch, not this timer. Git Auto refresh stays git-only.",
  ],
  [
    "Annotation",
    "Commit SHA key. Labels first, then annotations, on Builds, Deployments, and ImageStreamTags. Default is dev/commit-sha.",
  ],
  ["New namespace", "Add a namespace to inventory (not one already listed). ↓ lists those the token can see."],
]);
