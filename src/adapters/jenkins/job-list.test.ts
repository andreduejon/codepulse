import { describe, expect, test } from "bun:test";
import { JENKINS_BANNER } from "../../core/jenkins/banner";
import { listJenkinsJobs } from "./job-list";

describe("listJenkinsJobs", () => {
  test("one request: folders opened, a multibranch job listed once with its branches' remotes, each on the server's origin", async () => {
    const originalFetch = globalThis.fetch;
    const asked: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      asked.push(String(input));
      return Response.json({
        jobs: [
          {
            _class: "com.cloudbees.hudson.plugins.folder.Folder",
            name: "e-ant",
            url: "http://internal:8080/ci/job/e-ant/",
            jobs: [
              {
                _class: "org.jenkinsci.plugins.workflow.multibranch.WorkflowMultiBranchProject",
                name: "backend",
                url: "http://internal:8080/ci/job/e-ant/job/backend/",
                jobs: [
                  {
                    name: "main",
                    url: "x",
                    lastBuild: { actions: [{}, { remoteUrls: ["https://github.com/lht/e-ant-backend.git"] }] },
                  },
                  { name: "dev", url: "y", lastBuild: null },
                ],
              },
              { _class: "com.cloudbees.hudson.plugins.folder.Folder", name: "empty", url: "z", jobs: [] },
            ],
          },
          {
            _class: "hudson.model.FreeStyleProject",
            name: "nightly%20build",
            url: "https://ci.example.com/ci/job/nightly%20build/",
          },
          // Deeper than the request reads: a folder without its jobs is no job.
          {
            _class: "com.cloudbees.hudson.plugins.folder.Folder",
            name: "deep",
            url: "https://ci.example.com/ci/job/deep/",
          },
          // Not an address: left out, the rest still listed.
          { _class: "hudson.model.FreeStyleProject", name: "odd", url: "::not a url" },
        ],
      });
    }) as typeof fetch;
    try {
      expect(await listJenkinsJobs("https://ci.example.com/ci/", "user", "token")).toEqual([
        {
          url: "https://ci.example.com/ci/job/e-ant/job/backend",
          path: "e-ant/backend",
          remotes: ["https://github.com/lht/e-ant-backend.git"],
        },
        { url: "https://ci.example.com/ci/job/nightly%20build", path: "nightly build", remotes: [] },
      ]);
      expect(asked).toHaveLength(1);
      // Four folders, a multibranch job and its branches: six levels of jobs.
      expect(decodeURIComponent(asked[0] ?? "").split("jobs[").length - 1).toBe(6);
      expect(decodeURIComponent(asked[0] ?? "")).toStartWith(
        "https://ci.example.com/ci/api/json?tree=jobs[_class,name,url,",
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
  test("a server too large to read its builds in time is asked again for its jobs' names alone", async () => {
    const originalFetch = globalThis.fetch;
    const asked: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = decodeURIComponent(String(input));
      asked.push(url);
      if (url.includes("lastBuild")) throw new Error(JENKINS_BANNER.timeout);
      return Response.json({
        jobs: [{ _class: "hudson.model.FreeStyleProject", name: "shop", url: "https://ci.example.com/job/shop/" }],
      });
    }) as typeof fetch;
    try {
      expect(await listJenkinsJobs("https://ci.example.com", "user", "token")).toEqual([
        { url: "https://ci.example.com/job/shop", path: "shop", remotes: [] },
      ]);
      // The whole tree once, not again: then the names.
      expect(asked.map(url => url.includes("lastBuild"))).toEqual([true, false]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
  test("another failure is not asked again by name", async () => {
    const originalFetch = globalThis.fetch;
    let asked = 0;
    globalThis.fetch = (async () => {
      asked++;
      return new Response("no", { status: 403 });
    }) as unknown as typeof fetch;
    try {
      await expect(listJenkinsJobs("https://ci.example.com", "user", "token")).rejects.toThrow();
      expect(asked).toBe(1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
