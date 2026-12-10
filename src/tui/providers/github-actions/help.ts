/**
 * GitHub Actions's section of Help → Providers and of `codepulse --help`: its Menu rows explained, then its pull
 * requests in the graph, the details and the Dashboard.
 */
import { cacheCountHelpRow, providerHelpSection, tokenHelpRows } from "../../keybinds";
import { providerExplanation } from "../../setting-explanations";
import { GITHUB_SETUP } from "./menu-items";

export const GITHUB_HELP = providerHelpSection("GitHub", [
  [
    "Enabled",
    `${providerExplanation("GitHub", GITHUB_SETUP.shows)} Data loads once the token is set and the host is allowed.`,
  ],
  ["Last refresh", "When GitHub data last loaded successfully."],
  ...tokenHelpRows("a GitHub token", "GITHUB_TOKEN", "gh auth token"),
  ["Host", "Host of the repository's remote."],
  ["Allow host", "Trust a GitHub Enterprise host. github.com is always allowed."],
  cacheCountHelpRow("run snapshots"),
  ["Fetch size", "How many graph commits are queried for workflow runs. Options: 10, 20, 50. Default 20."],
  [
    "Auto refresh",
    "Re-query running workflows and the newest commits while the GitHub view or the Dashboard is shown. Options: off, 2m, 5m, 10m. Default 2m. Git Auto refresh stays git-only.",
  ],
  [
    "PR #123",
    "Chip on the commit an open pull request's branch points at. Muted for a draft and for one merged or closed recently. Never shortened: a tight row folds it into +N.",
  ],
  [
    "Pull requests",
    "Tab on such a commit: ◀ open, ◀ muted draft, ✓ merged, ○ closed. Enter opens an open one on its files (read by Git since its branch left the target, its commits fetched when missing), Enter on a file its diff, o opens it on GitHub.",
  ],
  [
    "◀──╮",
    "While the tab is open: where the pull request under the mouse or the cursor would merge, from its branch's commit to its target's.",
  ],
  [
    "Dashboard",
    "Pull requests opened, merged and closed, each at its time. Enter shows one in the GitHub view on its row.",
  ],
  [
    "Permissions",
    "Actions, Checks, Contents and Pull requests: read. Without Pull requests no chip, tab or event shows.",
  ],
]);
