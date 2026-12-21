import { expect, mock, test } from "bun:test";
import { createLookupCache } from "./lookup";
import type { LookupResult } from "./suggestions";

const lookup = (load: () => Promise<LookupResult>) => ({ key: "k", source: "Jenkins", empty: "None.", load });

test("an answer is kept by its key until cleared; a failure, or a load that throws, is asked again", async () => {
  const cache = createLookupCache();
  const answered = mock(async (): Promise<LookupResult> => ({ suggestions: [{ value: "a" }] }));
  await cache.load(lookup(answered));
  await cache.load(lookup(answered));
  expect(answered).toHaveBeenCalledTimes(1);
  cache.clear();
  await cache.load(lookup(answered));
  expect(answered).toHaveBeenCalledTimes(2);

  const throwing = mock(async (): Promise<LookupResult> => {
    throw new Error("Socket closed. Try again.");
  });
  expect(await cache.load({ ...lookup(throwing), key: "t" })).toEqual({ suggestions: [], failed: "Socket closed." });
  await cache.load({ ...lookup(throwing), key: "t" });
  expect(throwing).toHaveBeenCalledTimes(2);
});

test("a load whose field was left before it came is asked again, and so is what it kept", async () => {
  const cache = createLookupCache();
  const answered = mock(async (): Promise<LookupResult> => ({ suggestions: [{ value: "a" }] }));
  const left = new AbortController();
  const asked = cache.load(lookup(answered), left.signal);
  left.abort();
  await asked;
  await cache.load(lookup(answered));
  expect(answered).toHaveBeenCalledTimes(2);

  const jobs = mock(async () => ["shop"]);
  const leftAgain = new AbortController();
  leftAgain.abort();
  await cache.keep("jobs", jobs, leftAgain.signal);
  await cache.keep("jobs", jobs);
  await cache.keep("jobs", jobs);
  expect(jobs).toHaveBeenCalledTimes(2);
  // A rejection is not kept either.
  const failing = mock(async () => {
    throw new Error("Timed out.");
  });
  await expect(cache.keep("failing", failing)).rejects.toThrow();
  await expect(cache.keep("failing", failing)).rejects.toThrow();
  expect(failing).toHaveBeenCalledTimes(2);
});

test("an answer that came before the field was left is kept", async () => {
  const cache = createLookupCache();
  const answered = mock(async (): Promise<LookupResult> => ({ suggestions: [{ value: "a" }] }));
  const left = new AbortController();
  await cache.load(lookup(answered), left.signal);
  left.abort();
  await cache.load(lookup(answered));
  expect(answered).toHaveBeenCalledTimes(1);

  const jobs = mock(async () => ["shop"]);
  const leftAgain = new AbortController();
  await cache.keep("jobs", jobs, leftAgain.signal);
  leftAgain.abort();
  await cache.keep("jobs", jobs);
  expect(jobs).toHaveBeenCalledTimes(1);
});
