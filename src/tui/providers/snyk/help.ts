/** Snyk's section of Help → Providers and of `codepulse --help`: its Menu rows explained. */
import { cacheCountHelpRow, providerHelpSection, tokenHelpRows } from "../../keybinds";
import { providerExplanation } from "../../setting-explanations";
import { SNYK_SETUP } from "./menu-items";

export const SNYK_HELP = providerHelpSection("Snyk", [
  ["Enabled", `${providerExplanation("Snyk", SNYK_SETUP.shows)} Scans need the token.`],
  ["Last scan", "When a Snyk scan last finished."],
  ...tokenHelpRows("a Snyk API token", "SNYK_TOKEN"),
  cacheCountHelpRow("scans"),
  [
    "Stale after",
    "A scan older than this shows its age in the warning colour, in the Snyk view and on the Dashboard: new vulnerabilities may have been published since. Options: 1d, 3d, 5d, 7d, 10d, 14d. Default 7d.",
  ],
  [
    "Rescan stale",
    "When codepulse opens, and on :reload, each branch below whose newest commit's scan is older than Stale after is scanned again, at most once a session. The old scan shows until the new one is in. A scan runs `snyk test --all-projects` for its findings, and may run it again for the dependency graph. Each `snyk test` run can count towards your Snyk test allowance. Default on.",
  ],
  [
    "Latest tag",
    "The newest tag on each branch below is scanned as the branch's newest commit is, stale scans included. Often it is what runs in production. It is looked for on the remote branch where the local one is behind. A tag on a commit that has a scan costs no test. Default off.",
  ],
  [
    "New branch",
    "Add a concrete local branch. Its tip auto-scans once, from when the repository loads, when it has no cached scan.",
  ],
  [
    "Scan / Rescan commit",
    "Open commit details, select Scan commit or Rescan commit, and press Enter. Existing results remain historical snapshots until rescanned.",
  ],
  [
    "Scan working tree",
    "On the uncommitted node: scans the files as they are now, new ones too, and marks what is new against HEAD. Only when asked. Never cached, it goes once a dependency file or HEAD changes.",
  ],
]);
