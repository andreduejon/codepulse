import { expect, test } from "bun:test";
import { createSignal, type JSX, Show } from "solid-js";
import { testRender } from "../../testing/render";
import { withSetup } from "../../testing/ui-harness";
import { useKeys, useKeyWatch } from "./dispatcher";

function Keys(props: {
  name: string;
  seen: string[];
  modal?: boolean;
  onKey?: (name: string, stop: () => void) => void;
}) {
  useKeys(
    e => {
      props.seen.push(`${props.name}:${e.name}`);
      props.onKey?.(e.name, () => e.stopPropagation());
    },
    { modal: props.modal },
  );
  return null;
}
function Watch(props: { seen: string[] }) {
  useKeyWatch(e => props.seen.push(`watch:${e.name}`));
  return null;
}
const mount = (node: () => JSX.Element) => testRender(node, { width: 40, height: 10 });

test("LIFO order, modal isolation, dynamic removal, stopPropagation, and key watches", async () => {
  const s1: string[] = [];
  const [open, setOpen] = createSignal(true);
  await withSetup(
    await mount(() => (
      <>
        <Keys name="app" seen={s1} />
        <Show when={open()}>
          <Keys name="dialog" seen={s1} modal onKey={n => n === "q" && setOpen(false)} />
        </Show>
      </>
    )),
    async setup => {
      await setup.flush();
      setup.mockInput.pressKey("j");
      setup.mockInput.pressKey("q");
      await setup.flush();
      setup.mockInput.pressKey("k");
      expect(s1).toEqual(["dialog:j", "dialog:q", "app:k"]);
    },
  );

  const s2: string[] = [];
  const [panel, setPanel] = createSignal(true);
  await withSetup(
    await mount(() => (
      <>
        <Show when={panel()}>
          <Keys name="panel" seen={s2} />
        </Show>
        <Keys name="overlay" seen={s2} onKey={n => n === "x" && setPanel(false)} />
      </>
    )),
    async setup => {
      await setup.flush();
      setup.mockInput.pressKey("a");
      setup.mockInput.pressKey("x");
      expect(s2).toEqual(["overlay:a", "panel:a", "overlay:x"]);
    },
  );

  const s3: string[] = [];
  await withSetup(
    await mount(() => (
      <>
        <Keys name="first" seen={s3} />
        <Keys name="second" seen={s3} onKey={(n, stop) => n === "x" && stop()} />
        <Keys name="third" seen={s3} />
      </>
    )),
    async setup => {
      await setup.flush();
      setup.mockInput.pressKey("a");
      setup.mockInput.pressKey("x");
      expect(s3).toEqual(["third:a", "second:a", "first:a", "third:x", "second:x"]);
    },
  );

  const s4: string[] = [];
  await withSetup(
    await mount(() => (
      <>
        <Watch seen={s4} />
        <Keys name="app" seen={s4} />
        <Keys name="dialog" seen={s4} modal onKey={(n, stop) => n === "x" && stop()} />
      </>
    )),
    async setup => {
      await setup.flush();
      setup.mockInput.pressKey("j");
      setup.mockInput.pressKey("x");
      expect(s4).toEqual(["watch:j", "dialog:j", "watch:x", "dialog:x"]);
    },
  );
});
