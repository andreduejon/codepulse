/**
 * The providers' requests, counted: each provider's real service and fetch lifecycle against the demo's fake servers
 * (preloaded with clock.ts and fake-fetch.ts, as `bun run demo` runs the app), on a cold start, a refresh, a warm
 * restart from the cache it wrote, and a refresh after that. It prints the count per stage and provider as JSON:
 * network-budget.test.ts keeps them to a budget, so a change that asks a server more often shows.
 */
import { join } from "node:path";
import { getCommits } from "../../src/adapters/git/repo";
import { githubAdapters } from "../../src/adapters/github/adapters";
import { jenkinsAdapters } from "../../src/adapters/jenkins/adapters";
import { openShiftAdapters } from "../../src/adapters/openshift/adapters";
import { sonarAdapters } from "../../src/adapters/sonar/adapters";
import { FetchLifecycle } from "../../src/core/fetch-lifecycle";
import { createGitHubService } from "../../src/core/github/service";
import { DEFAULT_GITHUB_CONFIG } from "../../src/core/github/types";
import { createJenkinsService } from "../../src/core/jenkins/service";
import { DEFAULT_JENKINS_CONFIG } from "../../src/core/jenkins/types";
import { createOpenShiftService } from "../../src/core/openshift/service";
import { DEFAULT_OPENSHIFT_CONFIG } from "../../src/core/openshift/types";
import { createSonarService } from "../../src/core/sonar/service";
import { DEFAULT_SONAR_CONFIG } from "../../src/core/sonar/types";
import { fixedTokens } from "../../src/testing/tokens";
import { settle, waitFor } from "../../src/testing/wait";
import { COMMIT_KEY, JENKINS_ROOT, loadDemoState, NAMESPACES, OPENSHIFT_SERVER } from "./scenario";
import { SONAR_PROJECT, SONAR_SERVER } from "./sonar";

export const STAGES = ["cold", "refresh", "warm restart", "warm refresh"] as const;
export const PROVIDERS = ["github", "jenkins", "sonar", "openshift"] as const;
export type Stage = (typeof STAGES)[number];
export type Provider = (typeof PROVIDERS)[number];

const providerOf = (url: string): Provider | null =>
  url.includes("github")
    ? "github"
    : url.includes("jenkins")
      ? "jenkins"
      : url.includes("sonar")
        ? "sonar"
        : url.includes("api.demo")
          ? "openshift"
          : null;

async function main() {
  const state = loadDemoState();
  const counts: Record<string, Record<string, number>> = {};
  let stage: Stage = "cold";
  const fake = globalThis.fetch;
  globalThis.fetch = Object.assign(
    (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const url = input instanceof Request ? input.url : String(input);
      const provider = providerOf(url);
      if (provider) {
        const row = counts[stage] ?? {};
        row[provider] = (row[provider] ?? 0) + 1;
        counts[stage] = row;
      }
      return fake(input, init);
    },
    { preconnect: fake.preconnect },
  ) as typeof fetch;

  const cacheRoot = join(state.root, "network-budget-cache");
  const rows = (await getCommits(state.repoPath, { maxCount: 200, all: true })).map(commit => ({ commit }));
  const repo = { owner: "demo", repo: "shop", hostname: "github.com" };
  const configs = {
    github: { ...DEFAULT_GITHUB_CONFIG, enabled: true },
    jenkins: { ...DEFAULT_JENKINS_CONFIG, enabled: true, username: "demo", jobs: [{ url: JENKINS_ROOT }] },
    sonar: { ...DEFAULT_SONAR_CONFIG, enabled: true, url: SONAR_SERVER, projects: [{ key: SONAR_PROJECT.key }] },
    openshift: {
      ...DEFAULT_OPENSHIFT_CONFIG,
      enabled: true,
      serverUrl: OPENSHIFT_SERVER,
      namespaces: [...NAMESPACES],
      commitShaAnnotation: COMMIT_KEY,
    },
  };
  const adapters = {
    github: githubAdapters(cacheRoot),
    jenkins: jenkinsAdapters(cacheRoot),
    sonar: sonarAdapters(cacheRoot),
    openshift: openShiftAdapters(cacheRoot),
  };
  const creators = {
    github: createGitHubService,
    jenkins: createJenkinsService,
    sonar: createSonarService,
    openshift: createOpenShiftService,
  };

  // One provider as the app runs it: its service, its cache and its lifecycle, on its own view.
  function start(provider: Provider) {
    let badges = new Map();
    let status: unknown = { kind: "idle" };
    let lifecycle!: FetchLifecycle;
    const app = {
      repoPath: () => state.repoPath,
      graphRows: () => rows,
      badges: () => badges,
      status: () => status,
      setStatus: (next: unknown) => {
        status = next;
      },
      setBadges: (next: Map<string, unknown>) => {
        badges = next;
      },
      noteSuccess: () => {},
      suspended: () => false,
      view: () => provider,
    };
    const disk = adapters[provider].cache(200);
    const create = creators[provider] as unknown as (ports: Record<string, unknown>) => Record<string, unknown>;
    const service = create({
      app,
      api: adapters[provider].api,
      cache: () => disk,
      config: () => configs[provider],
      token: fixedTokens("demo"),
      lifecycle: () => lifecycle,
      onDataChange: () => {},
      repo: () => repo,
      parsedRepo: () => repo,
      onLiveState: () => {},
      restartLive: () => {},
    });
    lifecycle = new FetchLifecycle(
      {
        view: () => provider,
        repoPath: app.repoPath,
        graphRows: app.graphRows,
        autoRefreshInterval: () => 0,
        suspended: app.suspended,
        untracked: fn => fn(),
        onReset: () => {},
        onActiveFetches: () => {},
      },
      { providerId: provider, isBackgroundReady: () => true, ...service } as unknown as ConstructorParameters<
        typeof FetchLifecycle
      >[1],
    );
    return { service, lifecycle };
  }

  const running = new Map<Provider, ReturnType<typeof start>>();
  for (stage of STAGES) {
    for (const provider of PROVIDERS) {
      if (stage === "cold" || stage === "warm restart") {
        running.get(provider)?.lifecycle.dispose();
        running.set(provider, start(provider));
      }
      const { service, lifecycle } = running.get(provider) as ReturnType<typeof start>;
      if (stage === "cold" || stage === "warm restart") await lifecycle.fetchInitial();
      else await lifecycle.fetchRefresh();
      // GitHub reads its pull requests beside the runs.
      if (provider === "github") {
        const pulls = service.heldPullRequests as () => unknown[];
        await waitFor(() => pulls().length > 0);
      }
      await settle();
    }
  }
  for (const { lifecycle } of running.values()) lifecycle.dispose();
  process.stdout.write(`${JSON.stringify(counts)}\n`);
  process.exit(0);
}

if (import.meta.main) await main();
