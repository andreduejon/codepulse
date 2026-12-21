import { describe, expect, test } from "bun:test";
import type { TokenPort } from "../token";
import type { JenkinsSettings } from "./definition";
import {
  jenkinsJobLookup,
  jenkinsJobPath,
  jenkinsJobSuggestions,
  jenkinsServerOf,
  type ListedJenkinsJob,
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
  test("those building this repository first, then the group's (the name's first), each by path, not the rest", () => {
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
    expect(listed.map(s => [s.group, s.value.replace("https://ci.example.com/", "")])).toEqual([
      ["Built from e-ant-backend", "job/e-ant/job/backend-nightly"],
      ["Named after e-ant", "job/e-ant/job/e-ant-backend-release"],
      ["Named after e-ant", "job/e-ant/job/frontend"],
    ]);
    expect(listed[0]).toMatchObject({
      label: "e-ant/backend-nightly",
      about: "Last built from https://github.com/lht/e-ant-backend.",
    });
  });
  test("a group or name matches a path however its words are joined: e/ant is e-ant, e ant and e_ant", () => {
    const jobs = [job("e-ant/jobs/prepare-release"), job("E_ANT_tools"), job("e ant/docs"), job("eant/other")];
    expect(jenkinsJobSuggestions(jobs, { ...repo, remoteUrl: "", group: "e/ant" }).map(s => s.label)).toEqual([
      "e ant/docs",
      "E_ANT_tools",
      "e-ant/jobs/prepare-release",
    ]);
  });
  test("none matching: every job, under Other jobs", () => {
    expect(jenkinsJobSuggestions([job("platform/gateway"), job("arcos/backend")], repo).map(s => s.group)).toEqual([
      OTHER_JOBS,
      OTHER_JOBS,
    ]);
  });
  test("without a group, the name's jobs are under the name", () => {
    const [first] = jenkinsJobSuggestions([job("e-ant/e-ant-backend")], { ...repo, group: "", remoteUrl: "" });
    expect(first?.group).toBe("Named after e-ant-backend");
  });
});

describe("jenkinsJobLookup", () => {
  const tokens = (token: string | null): TokenPort =>
    ({ isSet: () => true, get: async () => token, refused: () => {} }) as unknown as TokenPort;
  const settings = (changes: Partial<JenkinsSettings> = {}) =>
    ({ enabled: true, username: "me", tokenEnvVar: "JENKINS_TOKEN", jobs: [], ...changes }) as JenkinsSettings;
  const asked: string[] = [];
  const api = {
    listJobs: async (server: string) => {
      asked.push(server);
      return [job("e-ant/backend", [repo.remoteUrl])];
    },
  } as unknown as Parameters<typeof jenkinsJobLookup>[0]["api"];

  test("asks the server of this repository's jobs, else of the other repositories'", async () => {
    const own = jenkinsJobLookup(
      { api, token: tokens("t") },
      settings({ jobs: [{ url: "https://own.example.com/job/x" }] }),
      repo,
      ["https://other.example.com/job/y"],
    );
    const others = jenkinsJobLookup({ api, token: tokens("t") }, settings(), repo, ["https://other.example.com/job/y"]);
    await own?.load();
    await others?.load();
    expect(asked).toEqual(["https://own.example.com", "https://other.example.com"]);
    expect(own?.key).not.toBe(others?.key);
  });
  test("none without a server or a username", () => {
    expect(jenkinsJobLookup({ api, token: tokens("t") }, settings(), repo, [])).toBeUndefined();
    expect(
      jenkinsJobLookup({ api, token: tokens("t") }, settings({ username: "" }), repo, ["https://ci.example.com/job/y"]),
    ).toBeUndefined();
  });
  test("a failure is the list's line, its first sentence, never thrown", async () => {
    const failing = {
      listJobs: async () => {
        throw new Error("Jenkins refused the token. Live data unavailable. Reload to retry.");
      },
    } as unknown as typeof api;
    const known = ["https://ci.example.com/job/y"];
    expect(await jenkinsJobLookup({ api: failing, token: tokens("t") }, settings(), repo, known)?.load()).toEqual({
      suggestions: [],
      failed: "Jenkins refused the token.",
    });
    expect(await jenkinsJobLookup({ api, token: tokens(null) }, settings(), repo, known)?.load()).toEqual({
      suggestions: [],
      failed: "No token from JENKINS_TOKEN.",
    });
  });
});
