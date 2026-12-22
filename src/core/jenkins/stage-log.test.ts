import { expect, test } from "bun:test";
import { sameNamedBefore, sliceStageLog } from "./stage-log";

const consoleLog = [
  "Started by user admin",
  "[Pipeline] Start of Pipeline",
  "[Pipeline] node",
  "[Pipeline] {",
  "[Pipeline] stage",
  "[Pipeline] { (Checkout)",
  "[Pipeline] checkout",
  "Cloning repository",
  "[Pipeline] }",
  "[Pipeline] // stage",
  "[Pipeline] stage",
  "[Pipeline] { (Test)",
  "[Pipeline] sh",
  "+ ./gradlew test",
  "[Pipeline] {",
  "inner block",
  "[Pipeline] }",
  "PaymentServiceTest > refundsTwice() FAILED",
  "[Pipeline] }",
  "[Pipeline] // stage",
  "[Pipeline] }",
  "[Pipeline] End of Pipeline",
  "Finished: UNSTABLE",
].join("\n");

test("a stage's log is its block in the console, nested blocks included", () => {
  expect(sliceStageLog(consoleLog, "Test")?.log).toBe(
    [
      "[Pipeline] { (Test)",
      "[Pipeline] sh",
      "+ ./gradlew test",
      "[Pipeline] {",
      "inner block",
      "[Pipeline] }",
      "PaymentServiceTest > refundsTwice() FAILED",
      "[Pipeline] }",
    ].join("\n"),
  );
  expect(sliceStageLog(consoleLog, "Checkout")?.log).toBe(
    ["[Pipeline] { (Checkout)", "[Pipeline] checkout", "Cloning repository", "[Pipeline] }"].join("\n"),
  );
});

test("a stage still running has its block so far; an unknown stage has none", () => {
  const running = consoleLog.split("\n").slice(0, 14).join("\n");
  expect(sliceStageLog(running, "Test")?.log).toBe(
    ["[Pipeline] { (Test)", "[Pipeline] sh", "+ ./gradlew test"].join("\n"),
  );
  expect(sliceStageLog(consoleLog, "Deploy")).toEqual({ missing: "absent" });
});

test("a stage in a parallel branch has no slice: its lines mix with the other branches' in the console", () => {
  const parallel = [
    "[Pipeline] stage",
    "[Pipeline] { (Tests)",
    "[Pipeline] parallel",
    "[Pipeline] { (Branch: Unit)",
    "[Pipeline] { (Branch: Lint)",
    "[Pipeline] stage",
    "[Pipeline] { (Unit)",
    "[Pipeline] stage",
    "[Pipeline] { (Lint)",
    "+ npm test",
    "+ npm run lint",
    "[Pipeline] }",
    "[Pipeline] }",
    "[Pipeline] }",
    "[Pipeline] }",
    "[Pipeline] // parallel",
    "[Pipeline] }",
    "[Pipeline] stage",
    "[Pipeline] { (Deploy)",
    "+ ./deploy.sh",
    "[Pipeline] }",
  ].join("\n");
  expect(sliceStageLog(parallel, "Unit")).toEqual({ missing: "parallel" });
  expect(sliceStageLog(parallel, "Lint")).toEqual({ missing: "parallel" });
  // The stage around the parallel block and the stages after it still have their part.
  expect(sliceStageLog(parallel, "Deploy")).toEqual({ log: "[Pipeline] { (Deploy)\n+ ./deploy.sh\n[Pipeline] }" });
  expect(sliceStageLog(parallel, "Tests")).toHaveProperty("log");
});

test("a log written with the Timestamper plugin still has its stages, each line kept with its time", () => {
  const stamped = consoleLog
    .split("\n")
    .map((line, index) => `[2026-03-02T09:00:${String(index).padStart(2, "0")}.001Z] ${line}`)
    .join("\r\n");
  const slice = sliceStageLog(stamped, "Checkout");
  expect(slice.log?.split("\n")).toEqual([
    "[2026-03-02T09:00:05.001Z] [Pipeline] { (Checkout)",
    "[2026-03-02T09:00:06.001Z] [Pipeline] checkout",
    "[2026-03-02T09:00:07.001Z] Cloning repository",
    "[2026-03-02T09:00:08.001Z] [Pipeline] }",
  ]);
});

test("a stage named as one before it has its own block: the console's next one of that name", () => {
  const twice = [
    "[Pipeline] { (Test)",
    "first passes",
    "[Pipeline] }",
    "[Pipeline] { (Test)",
    "second fails",
    "[Pipeline] }",
  ];
  expect(sliceStageLog(twice.join("\r\n"), "Test", 1).log).toBe(twice.slice(3).join("\n"));
  expect(sliceStageLog(twice.join("\n"), "Test", 0).log).toBe(twice.slice(0, 3).join("\n"));
  expect(sliceStageLog(twice.join("\n"), "Test", 2)).toEqual({ missing: "absent" });
  expect(
    sameNamedBefore(
      [
        { id: "7", name: "Test" },
        { id: "8", name: "Lint" },
        { id: "10", name: "Test" },
      ],
      "10",
    ),
  ).toBe(1);
});
