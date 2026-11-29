/** GitHub's badges after a commit's refs in the graph: a pull request whose branch points at the commit. */
import { GITHUB_PULLS_TAB } from "../../../core/github/id";
import type { GitHubPullRequest } from "../../../core/github/types";
import type { ProviderRef } from "../module";
import { pullWord } from "./legend";

const pullRef = (pr: GitHubPullRequest, muted: boolean): ProviderRef => ({
  name: `PR #${pr.number}`,
  muted,
  whole: true,
  about: {
    state: pullWord(pr.state, pr.draft),
    title: pr.title,
    from: pr.headRef,
    ...(pr.baseRef ? { into: pr.baseRef } : {}),
  },
  // Only an open one's merge is ahead to preview; an ended one's is history (where it went isn't known here), and
  // drawing it to its target's tip would draw a merge that never happened.
  ...(pr.state === "open" ? { preview: { head: pr.headSha, base: pr.baseSha, baseRef: pr.baseRef } } : {}),
  // A click: the Pull requests tab on it, as its Dashboard event opens it.
  open: { tab: GITHUB_PULLS_TAB, entry: String(pr.number) },
});

/**
 * A chip per pull request: its number only, its branches and title under the mouse, where the graph previews an open
 * one's merge as the Pull requests tab does. A draft's muted; one merged or closed recently too, so the tab's other rows are found
 * (the tab says which).
 */
export const pullRequestRefs = (open: readonly GitHubPullRequest[], ended: readonly GitHubPullRequest[]) => [
  ...open.map(pr => pullRef(pr, pr.draft)),
  ...ended.map(pr => pullRef(pr, true)),
];
