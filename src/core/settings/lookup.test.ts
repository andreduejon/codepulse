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
