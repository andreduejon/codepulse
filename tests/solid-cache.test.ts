import { expect, test } from "bun:test";
import { createSolidTransformPlugin } from "@opentui/solid/bun-plugin";
import { matchesOpenTui } from "../scripts/solid-cache";

test("the cache stands in for exactly the handlers OpenTUI's Solid plugin registers", () => {
  const found = matchesOpenTui(createSolidTransformPlugin().setup as (build: never) => void);
  expect("handler" in found).toBe(true);
});

test("a plugin that registers more, or other filters, is told apart", () => {
  const more = matchesOpenTui(((build: {
    onLoad: (...args: unknown[]) => void;
    onResolve: (...args: unknown[]) => void;
  }) => {
    createSolidTransformPlugin().setup(build as never);
    build.onResolve({ filter: /^solid-js$/ }, () => undefined);
  }) as (build: never) => void);
  expect(more).toEqual({ differs: expect.stringContaining("onResolve ^solid-js$") });
  const other = matchesOpenTui(((build: { onLoad: (...args: unknown[]) => void }) => {
    build.onLoad({ filter: /\.tsx$/ }, () => undefined);
  }) as (build: never) => void);
  expect("differs" in other).toBe(true);
});
