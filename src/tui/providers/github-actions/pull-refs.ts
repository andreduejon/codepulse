/** GitHub's badges after a commit's refs in the graph: a pull request whose branch points at the commit. */
import type { GitHubPullRequest } from "../../../core/github/types";
import type { ProviderRef } from "../module";

/** Its branches, as the merge would join them, and how it stands when not open and ready (`· draft`, `· merged`). */
const branches = (pr: GitHubPullRequest) => {
  const into = pr.baseRef ? `${pr.headRef} → ${pr.baseRef}` : pr.headRef;
  const state = pr.state !== "open" ? pr.state : pr.draft ? "draft" : null;
  return state ? `${into} · ${state}` : into;
};

const pullRef = (pr: GitHubPullRequest, muted: boolean): ProviderRef => ({
  name: `PR #${pr.number}`,
  muted,
  whole: true,
  about: { title: pr.title, detail: branches(pr) },
  preview: { head: pr.headSha, base: pr.baseSha, baseRef: pr.baseRef },
});

/**
 * A chip per pull request: its number only, its title and branches under the mouse, where the graph previews its merge
 * as the Pull requests tab does. A draft's muted; one merged or closed recently too, so the tab's other rows are found
 * (the tab says which).
 */
export const pullRequestRefs = (open: readonly GitHubPullRequest[], ended: readonly GitHubPullRequest[]) => [
  ...open.map(pr => pullRef(pr, pr.draft)),
  ...ended.map(pr => pullRef(pr, true)),
];
