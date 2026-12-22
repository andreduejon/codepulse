import { describe, expect, test } from "bun:test";
import { createLookupCache } from "../settings/lookup";
import type { TokenPort } from "../token";
import type { JenkinsSettings } from "./definition";
import {
  jenkinsJobLookup,
  jenkinsJobPath,
  jenkinsJobSuggestions,
  jenkinsServerOf,
  type ListedJenkinsJob,
  NO_JENKINS_SERVER,
  OTHER_JOBS,
  remoteKey,
} from "./job-list";

const repo = {
  path: "/code/e-ant-backend",
  remoteUrl: "git@github.com:lht/e-ant-backend.git",
  group: "e-ant",
  name: "e-ant-backend",
};
const job = (path: string, remotes: string[] = []): ListedJenkinsJob => ({
  url: `https://ci.example.com/${path
    .split("/")
    .map(name => `job/${name}`)
    .join("/")}`,
  path,
  remotes,
});

describe("remoteKey", () => {
  test("one repository's addresses are the same however it is reached", () => {
    const keys = [
      "git@github.com:lht/e-ant-backend.git",
      "ssh://git@github.com:22/lht/e-ant-backend",
      "https://user:secret@github.com/lht/e-ant-backend.git",
      "HTTPS://github.com/lht/e-ant-backend/",
    ].map(remoteKey);
    expect(new Set(keys)).toEqual(new Set(["github.com/lht/e-ant-backend"]));
  });
  test("another repository, or another host, differs", () => {
    expect(remoteKey("git@github.com:lht/e-ant-frontend.git")).not.toBe(remoteKey(repo.remoteUrl));
    expect(remoteKey("git@gitlab.com:lht/e-ant-backend.git")).not.toBe(remoteKey(repo.remoteUrl));
  });
  test("a number after an scp address's colon is its group, not a port: only an address with a scheme has one", () => {
    expect(remoteKey("git@code.example:2598/shop.git")).toBe("code.example/2598/shop");
    expect(remoteKey("https://code.example/2598/shop.git")).toBe("code.example/2598/shop");
    expect(remoteKey("git@code.example:3127/shop.git")).not.toBe(remoteKey("git@code.example:2598/shop.git"));
    expect(remoteKey("https://code.example:8443/2598/shop")).toBe("code.example/2598/shop");
  });
  test("Bitbucket's /scm/ over https is the same repository as over ssh", () => {
    expect(remoteKey("https://bitbucket.example/scm/proj/shop.git")).toBe(
      remoteKey("ssh://git@bitbucket.example:7999/proj/shop.git"),
    );
  });
});

test("Jenkins' address is what comes before a job's first /job/, its context path kept", () => {
  expect(jenkinsServerOf("https://ci.example.com/jenkins/job/a/job/b/")).toBe("https://ci.example.com/jenkins");
  expect(jenkinsServerOf("https://ci.example.com/view/all")).toBeNull();
});

test("a job's path is its folders and name from its address, decoded: no job in it, the address", () => {
  expect(jenkinsJobPath("https://ci.example.com/ci/job/e-ant/job/backend%20api/")).toBe("e-ant/backend api");
  expect(jenkinsJobPath("https://ci.example.com/job/bad%zz")).toBe("bad%zz");
  expect(jenkinsJobPath("https://ci.example.com/view/all")).toBe("https://ci.example.com/view/all");
});

describe("jenkinsJobSuggestions", () => {
  test("those building this repository first, then the name's, then the group's, each by path, the rest to typing", () => {
    const listed = jenkinsJobSuggestions(
      [
        job("platform/gateway", ["https://github.com/lht/gateway.git"]),
        job("e-ant/frontend", ["https://github.com/lht/e-ant-frontend.git"]),
        job("e-ant/backend-nightly", ["https://github.com/lht/e-ant-backend"]),
        job("e-ant/e-ant-backend-release"),
        job("arcos/backend"),
      ],
      repo,
    );
    expect(listed.map(s => [s.group, s.value.replace("https://ci.example.com/", ""), !!s.typedOnly])).toEqual([
      ["Built from e-ant-backend", "job/e-ant/job/backend-nightly", false],
      ["Named after e-ant-backend", "job/e-ant/job/e-ant-backend-release", false],
      ["Named after e-ant", "job/e-ant/job/frontend", false],
      [OTHER_JOBS, "job/arcos/job/backend", true],
      [OTHER_JOBS, "job/platform/job/gateway", true],
    ]);
    expect(listed[0]).toMatchObject({
      label: "e-ant/backend-nightly",
      about: "Last built from github.com/lht/e-ant-backend.",
    });
  });
  test("a group or name matches a path however its words are joined: e/ant is e-ant, e ant and e_ant", () => {
    const jobs = [job("e-ant/jobs/prepare-release"), job("E_ANT_tools"), job("e ant/docs"), job("eant/other")];
    expect(
      jenkinsJobSuggestions(jobs, { ...repo, remoteUrl: "", group: "e/ant" })
        .filter(s => !s.typedOnly)
        .map(s => s.label),
    ).toEqual(["e ant/docs", "E_ANT_tools", "e-ant/jobs/prepare-release"]);
  });
  test("a name matches whole words only: api is not rapid, shop is not workshop", () => {
    const jobs = [job("team/rapid"), job("workshop-tools"), job("team/api-deploy"), job("shop")];
    const shown = (name: string) =>
      jenkinsJobSuggestions(jobs, { ...repo, remoteUrl: "", group: "", name })
        .filter(s => !s.typedOnly)
        .map(s => s.label);
    expect(shown("api")).toEqual(["team/api-deploy"]);
    expect(shown("shop")).toEqual(["shop"]);
  });
  test("none matching: every job, under Other jobs, shown before typing", () => {
    expect(
      jenkinsJobSuggestions([job("platform/gateway"), job("arcos/backend")], repo).map(s => [s.group, !!s.typedOnly]),
    ).toEqual([
      [OTHER_JOBS, false],
      [OTHER_JOBS, false],
    ]);
  });
  test("without a group, the name's jobs are under the name", () => {
    const [first] = jenkinsJobSuggestions([job("e-ant/e-ant-backend")], { ...repo, group: "", remoteUrl: "" });
    expect(first?.group).toBe("Named after e-ant-backend");
  });
  test("a job last built from another repository is not named after this one's: shop-web is not shop's", () => {
    const shop = { path: "/code/shop", remoteUrl: "git@github.com:demo/shop.git", group: "demo", name: "shop" };
    const listed = jenkinsJobSuggestions(
      [job("demo/shop-web", ["https://github.com/demo/shop-web.git"]), job("team/shop-deploy"), job("other/shop-web")],
      shop,
    );
    expect(listed.map(s => [s.label, s.group])).toEqual([
      // Never built: their names are all there is to go by.
      ["other/shop-web", "Named after shop"],
      ["team/shop-deploy", "Named after shop"],
      // Built from shop-web: its group's, not its name's.
      ["demo/shop-web", "Named after demo"],
    ]);
  });
  test("a group named as the repository doesn't name a job built from another one after it either", () => {
    const shop = { path: "/code/shop", remoteUrl: "git@github.com:shop/shop.git", group: "shop", name: "shop" };
    const listed = jenkinsJobSuggestions(
      [job("shop-web", ["https://github.com/shop/shop-web.git"]), job("shop-deploy"), job("billing")],
      shop,
    );
    expect(listed.map(s => [s.label, s.group])).toEqual([
      ["shop-deploy", "Named after shop"],
      ["billing", OTHER_JOBS],
      ["shop-web", OTHER_JOBS],
    ]);
  });
});

describe("jenkinsJobLookup", () => {
  const tokens = (token: string | null): TokenPort =>
    ({
      isSet: () => true,
      get: async () => token,
      failure: () => null,
      retry: () => {},
      refused: () => {},
    }) as unknown as TokenPort;
  const settings = (changes: Partial<JenkinsSettings> = {}) =>
    ({ enabled: true, username: "me", tokenEnvVar: "JENKINS_TOKEN", jobs: [], ...changes }) as JenkinsSettings;
  const asked: string[] = [];
  const api = {
    listJobs: async (server: string) => {
      asked.push(server);
      return [job("e-ant/backend", [repo.remoteUrl])];
    },
  } as unknown as Parameters<typeof jenkinsJobLookup>[0]["api"];

  const other =
    (url: string, changes: Partial<JenkinsSettings> = {}) =>
    () => [settings({ jobs: [{ url }], ...changes })];

  test("asks the server of this repository's jobs, else of another repository's signing in alike", async () => {
    asked.length = 0;
    const own = jenkinsJobLookup(
      { api, token: tokens("t") },
      settings({ jobs: [{ url: "https://own.example.com/job/x" }] }),
      repo,
      other("https://other.example.com/job/y"),
    );
    const others = jenkinsJobLookup(
      { api, token: tokens("t") },
      settings(),
      repo,
      other("https://other.example.com/job/y"),
    );
    await own?.load();
    await others?.load();
    expect(asked).toEqual(["https://own.example.com", "https://other.example.com"]);
    expect(own?.key).not.toBe(others?.key);
  });
  test("never sends the token to the Jenkins of a repository signing in as someone else or with another token", async () => {
    asked.length = 0;
    for (const changes of [{ username: "partner" }, { tokenEnvVar: "PARTNER_TOKEN" }]) {
      const lookup = jenkinsJobLookup(
        { api, token: tokens("t") },
        settings(),
        repo,
        other("https://partner.example.org/job/x", changes),
      );
      expect(await lookup?.load()).toEqual({ suggestions: [], failed: NO_JENKINS_SERVER });
    }
    expect(asked).toEqual([]);
  });
  test("the server's jobs are asked once for every repository and group, each ranking them its own way", async () => {
    asked.length = 0;
    const cache = createLookupCache();
    const ranked = async (group: string) => {
      const lookup = jenkinsJobLookup(
        { api, token: tokens("t") },
        settings({ jobs: [{ url: "https://own.example.com/job/x" }] }),
        { ...repo, remoteUrl: "", name: "x", group },
        () => [],
        cache.keep,
      );
      return (await (lookup && cache.load(lookup)))?.suggestions.map(s => s.group);
    };
    expect(await ranked("e-ant")).toEqual(["Named after e-ant"]);
    expect(await ranked("platform")).toEqual(["Other jobs"]);
    expect(asked).toEqual(["https://own.example.com"]);
  });
  test("none without a username; without a server, the list says to add a job first", async () => {
    expect(
      jenkinsJobLookup(
        { api, token: tokens("t") },
        settings({ username: "" }),
        repo,
        other("https://ci.example.com/job/y"),
      ),
    ).toBeUndefined();
    const none = jenkinsJobLookup({ api, token: tokens("t") }, settings(), repo, () => []);
    expect(await none?.load()).toEqual({ suggestions: [], failed: NO_JENKINS_SERVER });
  });
  test("a failure is the list's line, its first sentence, never thrown", async () => {
    const failing = {
      listJobs: async () => {
        throw new Error("Jenkins refused the token. Live data unavailable. Reload to retry.");
      },
    } as unknown as typeof api;
    const known = other("https://ci.example.com/job/y");
    expect(await jenkinsJobLookup({ api: failing, token: tokens("t") }, settings(), repo, known)?.load()).toEqual({
      suggestions: [],
      failed: "Jenkins refused the token.",
    });
    expect(await jenkinsJobLookup({ api, token: tokens(null) }, settings(), repo, known)?.load()).toEqual({
      suggestions: [],
      failed: "No token from JENKINS_TOKEN.",
    });
    // A command that gave none runs again as the list opens again (signed in since), and says why it gave none.
    const retried: string[] = [];
    const command = {
      ...tokens(null),
      retry: () => retried.push("retry"),
      failure: () => "not logged in",
    } as unknown as TokenPort;
    const fromCommand = settings({
      tokenFrom: "command",
      tokenCommand: "gh auth token",
      jobs: [{ url: "https://ci.example.com/job/y" }],
    });
    expect(await jenkinsJobLookup({ api, token: command }, fromCommand, repo, known)?.load()).toEqual({
      suggestions: [],
      failed: "No token from gh auth token: not logged in.",
    });
    expect(retried).toEqual(["retry"]);
  });
});
