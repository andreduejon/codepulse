import { expect, test } from "bun:test";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRoot } from "solid-js";
import { closeProviderCaches } from "../src/adapters/cache/sha-sqlite-cache";
import { githubAdapters } from "../src/adapters/github/adapters";
import { clearDebugEvents, getDebugEvents } from "../src/core/debug-events";
import { removeFolder } from "../src/testing/remove-folder";
import { createAppState } from "../src/tui/context/state";
import { useGitHubCI } from "../src/tui/providers/github-actions/use-github-ci";

test("runs are read without their jobs (github.com has none in GraphQL), and a run's jobs come from REST when it opens", async () => {
  const approvedTemp = join(tmpdir(), "opencode");
  const cacheRoot = mkdtempSync(join(existsSync(approvedTemp) ? approvedTemp : tmpdir(), "codepulse-github-hook-"));
  const tokenEnvVar = "CODEPULSE_GITHUB_HOOK_TEST_TOKEN";
  const originalToken = process.env[tokenEnvVar];
  const originalFetch = globalThis.fetch;
  const shas = ["a".repeat(40), "b".repeat(40)];
  const queries: string[] = [];
  const urls: string[] = [];
  const schemaError = "Field jobs does not exist on type WorkFloRun";
  let dispose: (() => void) | undefined;
  try {
    process.env[tokenEnvVar] = "test-token";
    clearDebugEvents();
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      urls.push(url);
      if (url === "https://api.github.com/graphql") {
        const { query } = JSON.parse(String(init?.body));
        queries.push(query);
        if (query.includes("jobs("))
          return Response.json({ errors: Array.from({ length: 10 }, () => ({ message: schemaError })) });
        const i = query.includes(shas[0]) ? 0 : 1;
        return Response.json({
          data: {
            repository: {
              c0: {
                oid: shas[i],
                checkSuites: {
                  nodes: [
                    {
                      status: "COMPLETED",
                      conclusion: "SUCCESS",
                      workflowRun: {
                        databaseId: i + 1,
                        runNumber: i + 1,
                        event: "push",
                        createdAt: "2026-01-01T00:00:00Z",
                        updatedAt: "2026-01-01T00:01:00Z",
                        workflow: { name: "CI" },
                      },
                    },
                  ],
                },
              },
            },
          },
        });
      }
      if (url === "https://api.github.com/repos/owner/repo/actions/runs/1/jobs?per_page=100&filter=all")
        return Response.json({
          jobs: [{ id: 10, name: "build", status: "completed", conclusion: "success", steps: [] }],
        });
      if (url.startsWith("https://api.github.com/repos/owner/repo/pulls?")) return Response.json([]);
      throw new Error(`Unexpected network request: ${url}`);
    }) as typeof fetch;
    const { ci, state } = createRoot(rootDispose => {
      dispose = rootDispose;
      const { state, actions } = createAppState(100, 0, 0);
      actions.setRepoPath(cacheRoot);
      actions.setRemoteUrl("https://github.com/owner/repo.git");
      const ci = useGitHubCI({
        state,
        actions,
        config: { enabled: true, tokenEnvVar, autoRefreshSeconds: 0 },
        adapters: githubAdapters(cacheRoot),
      });
      return { ci, state };
    });
    expect(ci.isAvailable()).toBe(true);
    for (const [i, sha] of shas.entries()) {
      await ci.fetchCommitDataForSHA(sha, true);
      expect(queries).toHaveLength(i + 1);
      expect(queries[i]).toContain(sha);
    }
    expect(queries.some(q => q.includes("jobs("))).toBe(false);
    for (const [i, sha] of shas.entries()) {
      expect(ci.getCommitData(sha)?.runs).toHaveLength(1);
      expect(ci.getCommitData(sha)?.runs[0]).toMatchObject({
        id: i + 1,
        headSha: sha,
        name: "CI",
        status: "completed",
        conclusion: "success",
      });
    }
    expect(state.providerStatusFor("github-actions")).toEqual({ kind: "idle" });
    const run = ci.getCommitData(shas[0])?.runs[0];
    if (!run) throw new Error("Expected workflow run for REST job expansion");
    expect(await ci.fetchJobsForRun(run)).toEqual({
      jobs: [expect.objectContaining({ id: 10, name: "build", status: "completed", conclusion: "success" })],
      error: null,
    });
    expect(urls.filter(u => !u.includes("/pulls?"))).toEqual([
      "https://api.github.com/graphql",
      "https://api.github.com/graphql",
      "https://api.github.com/repos/owner/repo/actions/runs/1/jobs?per_page=100&filter=all",
    ]);
    const events = getDebugEvents();
    expect(events.filter(e => e.status === "info")).toEqual([]);
    expect(events.filter(e => e.source === "error" || e.status === "error")).toEqual([]);
    expect(events.some(e => e.message.includes(schemaError))).toBe(false);
  } finally {
    dispose?.();
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env[tokenEnvVar];
    else process.env[tokenEnvVar] = originalToken;
    clearDebugEvents();
    await removeFolder(cacheRoot, () => closeProviderCaches(cacheRoot));
  }
});
