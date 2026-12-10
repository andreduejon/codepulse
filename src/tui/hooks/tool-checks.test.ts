import { expect, test } from "bun:test";
import { createRoot } from "solid-js";
import type { Requirement, ToolCheck } from "../../core/requirements";
import { settle } from "../../testing/wait";
import { createToolChecks } from "./tool-checks";

/** A tool whose checks stay pending until the test ends them, in the order they started. */
function pendingTool() {
  const ends: ((check: ToolCheck) => void)[] = [];
  const need: Requirement = {
    id: "java",
    label: "Java",
    neededFor: "",
    missing: "",
    check: () => new Promise<ToolCheck>(resolve => ends.push(resolve)),
  };
  return { need, ends };
}

test("joined: a tool being checked isn't checked again until that check ends", async () => {
  const { need, ends } = pendingTool();
  await createRoot(async dispose => {
    const tools = createToolChecks(n => n.check(), { join: true });
    tools.once(need);
    tools.run(need);
    expect(ends.length).toBe(1);
    ends[0]?.({ found: true, version: "21" });
    await settle();
    expect(tools.checks().get("java")?.version).toBe("21");
    tools.run(need);
    expect(ends.length).toBe(2);
    dispose();
  });
});

test("not joined: a new check starts, and the older one that ends after it is dropped", async () => {
  const { need, ends } = pendingTool();
  await createRoot(async dispose => {
    const tools = createToolChecks(n => n.check());
    tools.run(need);
    tools.run(need);
    expect(ends.length).toBe(2);
    ends[1]?.({ found: true, version: "21" });
    ends[0]?.({ found: true, version: "17" });
    await settle();
    expect(tools.checks().get("java")?.version).toBe("21");
    expect(tools.checking().has("java")).toBe(false);
    dispose();
  });
});
