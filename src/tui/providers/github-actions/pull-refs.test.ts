import { expect, test } from "bun:test";
import { GITHUB_PULLS_TAB } from "../../../core/github/id";
import type { GitHubPullRequest } from "../../../core/github/types";
import { pullRequestRefs } from "./pull-refs";

const pull = (fields: Partial<GitHubPullRequest>): GitHubPullRequest => ({
  number: 118,
  state: "open",
  title: "Retry failed payments",
  url: "https://github.example.com/shop/pull/118",
  draft: false,
  author: "demo",
  headSha: "a".repeat(40),
  headRef: "feature/payments-retry",
  baseRef: "main",
  baseSha: "b".repeat(40),
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  closedAt: null,
  ...fields,
});

test("a pull request's badge carries its title, its branches and its merge to preview, the tab a click opens; a draft or ended one is muted", () => {
  const refs = pullRequestRefs(
    [pull({}), pull({ number: 119, draft: true, title: "Draft one" })],
    [pull({ number: 117, state: "merged", title: "Merged one" }), pull({ number: 116, state: "closed" })],
  );
  expect(refs).toEqual([
    {
      name: "PR #118",
      muted: false,
      whole: true,
      about: { state: "open", title: "Retry failed payments", from: "feature/payments-retry", into: "main" },
      preview: { head: "a".repeat(40), base: "b".repeat(40), baseRef: "main" },
      open: { tab: GITHUB_PULLS_TAB, entry: "118" },
    },
    expect.objectContaining({
      name: "PR #119",
      muted: true,
      about: expect.not.objectContaining({ note: expect.anything() }),
    }),
    expect.objectContaining({
      name: "PR #117",
      muted: true,
      about: expect.not.objectContaining({ note: expect.anything() }),
    }),
    expect.objectContaining({
      name: "PR #116",
      muted: true,
      about: expect.not.objectContaining({ note: expect.anything() }),
    }),
  ]);
});

test("each says its state as the Pull requests tab's legend does: open, draft, merged or closed", () => {
  const refs = pullRequestRefs(
    [pull({}), pull({ number: 119, draft: true })],
    [pull({ number: 117, state: "merged" }), pull({ number: 116, state: "closed" })],
  );
  expect(refs.map(ref => ref.about?.state)).toEqual(["open", "draft", "merged", "closed"]);
});

test("only an open one previews its merge: an ended one's merge is history, and drawing it would draw one that never happened", () => {
  const refs = pullRequestRefs(
    [pull({}), pull({ number: 119, draft: true })],
    [pull({ number: 117, state: "merged" }), pull({ number: 116, state: "closed" })],
  );
  expect(refs.map(ref => !!ref.preview)).toEqual([true, true, false, false]);
});
