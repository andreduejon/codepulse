import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { createSignal } from "solid-js";
import { testRender } from "../../testing/render";
import { settle } from "../../testing/wait";
import { cutTo, FitText } from "./fit-text";

const NAME = "gateway-client-with-a-very-long-file-name.test.ts";

/** A row `width` wide: a fixed mark, the text in what is left, a fixed tail. */
async function render(initial: number, cut: "end" | "middle") {
  const [width, setWidth] = createSignal(initial);
  const setup = await testRender(
    () => (
      <box flexDirection="row" width={width()}>
        <text flexShrink={0} wrapMode="none">
          {"├─ "}
        </text>
        <FitText>
          {room => (
            <span>
              <strong>{cutTo(NAME, room, cut)}</strong>
            </span>
          )}
        </FitText>
        <text flexShrink={0} wrapMode="none">
          {" A"}
        </text>
      </box>
    ),
    { width: 80, height: 3 },
  );
  await settle(setup);
  return { ...setup, setWidth };
}

test("a text with spans is cut with the app's one …, in its row's room, and its tail keeps its place", async () => {
  const setup = await render(30, "middle");
  try {
    const line = setup.captureCharFrame().split("\n")[0] ?? "";
    expect(line).toBe(`├─ ${cutTo(NAME, 25, "middle")} A`.padEnd(80));
    expect(line).toContain("gateway-clie…name.test.ts");
    expect(line).not.toContain("...");
  } finally {
    await setup.dispose();
  }
});

test("a cut text is whole again once its row is wide enough", async () => {
  const setup = await render(30, "end");
  try {
    expect(setup.captureCharFrame().split("\n")[0]).toContain(`├─ ${cutTo(NAME, 25)} A`);
    setup.setWidth(70);
    await settle(setup);
    expect(setup.captureCharFrame().split("\n")[0]).toContain(`├─ ${NAME}`);
  } finally {
    await setup.dispose();
  }
});

const src = resolve(import.meta.dir, "../..");

function screenFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return screenFiles(path);
    return entry.name.endsWith(".tsx") && !entry.name.endsWith(".test.tsx") ? [path] : [];
  });
}

test("the app cuts text with FitText, ScrollingLabel or a known width, never with OpenTUI's `truncate`", () => {
  // OpenTUI's cut writes `...` in the middle of the text: the app writes one `…`.
  const attribute = /(?:^|\s)truncate(?:=\{|\s|>|$)/;
  const found = screenFiles(src).flatMap(path =>
    readFileSync(path, "utf8")
      .split("\n")
      .flatMap((line, index) =>
        attribute.test(line) && !/^\s*(?:\/\/|\*|\{\/\*)/.test(line)
          ? [`${relative(src, path).replaceAll("\\", "/")}:${index + 1}`]
          : [],
      ),
  );
  expect(found).toEqual([]);
});
