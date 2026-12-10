import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeFolder } from "../../testing/remove-folder";
import { appendErrorLog } from "./error-log";

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "codepulse-error-log-"));
});
afterEach(() => removeFolder(folder));

const now = new Date("2026-12-10T12:00:00Z");

test("an unexpected error goes to the log with its time, the version and its stack, a token in it hidden", () => {
  const path = join(folder, "logs", "errors.log");
  const error = new Error("GET https://ci.example.test/api?token=secret-value failed");
  appendErrorLog(error, { version: "0.25.0", path, now });
  appendErrorLog("a rejected promise", { version: "0.25.0", path, now });
  const log = readFileSync(path, "utf8");
  expect(
    log.startsWith(`2026-12-10T12:00:00.000Z codepulse 0.25.0 ${process.platform}-${process.arch}\nError: GET`),
  ).toBe(true);
  expect(log).toContain("token=********");
  expect(log).not.toContain("secret-value");
  expect(log).toContain("\na rejected promise\n\n");
});

test("past its size the log keeps its newest entries whole, the oldest going first", () => {
  const path = join(folder, "errors.log");
  for (let at = 0; at < 20; at++) appendErrorLog(`error number ${at}`, { version: "0.25.0", path, now, maxBytes: 400 });
  const log = readFileSync(path, "utf8");
  expect(log.length).toBeLessThanOrEqual(400);
  expect(log).toContain("error number 19");
  expect(log).not.toContain("error number 0\n");
  expect(log.startsWith("2026-12-10T12:00:00.000Z codepulse")).toBe(true);
});

test("a log that can't be written fails nothing", () => {
  expect(() =>
    appendErrorLog("lost", { version: "0.25.0", path: join(folder, "\0", "errors.log"), now }),
  ).not.toThrow();
});
