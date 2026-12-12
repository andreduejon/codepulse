/** Jenkins's stored Dashboard events: what the cache holds, as the view shows it. */
import { expect, test } from "bun:test";
import { jenkinsProvider } from "./definition";
import type { JenkinsAdapters } from "./service";
import type { JenkinsRun } from "./types";

const build = (jobUrl: string, number: number): JenkinsRun => ({
  id: `${jobUrl}#${number}`,
  name: "main",
  status: "completed",
  conclusion: "failure",
  headSha: "a".repeat(40),
  runNumber: number,
  startedAt: "2026-12-02T10:00:00Z",
  updatedAt: "2026-12-02T10:05:00Z",
  url: `${jobUrl}/${number}/`,
  jobLabel: "shop",
  jobUrl,
});

test("stored events are only the configured jobs' and their branch jobs': a job removed takes its builds along", async () => {
  const held = [
    build("https://jenkins.example.com/job/shop", 1),
    build("https://jenkins.example.com/job/shop/job/main", 2),
    build("https://jenkins.example.com/job/old", 3),
  ];
  const adapters = {
    cache: () => ({ peekAll: async () => [{ sha: "a".repeat(40), runs: held }] }),
  } as unknown as JenkinsAdapters;
  const stored = jenkinsProvider.storedEvents;
  if (!stored) throw new Error("no stored events");
  const builds = async (settings?: Parameters<typeof stored>[2]) =>
    (await stored(adapters, "/repo", settings)).map(event => event.url).sort();
  expect(await builds({ jobs: [{ url: "https://jenkins.example.com/job/shop/" }] })).toEqual([
    "https://jenkins.example.com/job/shop/1/",
    "https://jenkins.example.com/job/shop/job/main/2/",
  ]);
  // Without the app's settings (a caller that has none), all of them.
  expect(await builds()).toHaveLength(3);
});
