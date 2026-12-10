import type { KeyEvent } from "@opentui/core";
import { useRenderer } from "@opentui/solid";
import { onCleanup, onMount } from "solid-js";

export type KeyHandler = (event: KeyEvent) => void;

interface Registration {
  handler: KeyHandler;
  modal: boolean;
}

interface KeyDispatcher {
  registrations: Registration[];
  watches: KeyHandler[];
}

const dispatchers = new WeakMap<object, KeyDispatcher>();

function dispatcherFor(renderer: ReturnType<typeof useRenderer>): KeyDispatcher {
  const existing = dispatchers.get(renderer);
  if (existing) return existing;
  const dispatcher: KeyDispatcher = { registrations: [], watches: [] };
  renderer.keyInput.on("keypress", (event: KeyEvent) => {
    for (const watch of [...dispatcher.watches]) {
      try {
        watch(event);
      } catch (error) {
        console.error("[keys] Error in a key watch:", error);
      }
    }
    for (const registration of [...dispatcher.registrations].reverse()) {
      if (!dispatcher.registrations.includes(registration)) continue;
      try {
        registration.handler(event);
      } catch (error) {
        console.error("[keys] Error in a key handler:", error);
      }
      if (registration.modal || event.propagationStopped) return;
    }
  });
  dispatchers.set(renderer, dispatcher);
  return dispatcher;
}

export function useKeys(handler: KeyHandler, options: { modal?: boolean } = {}): void {
  const renderer = useRenderer();
  const registration: Registration = { handler, modal: options.modal ?? false };
  onMount(() => dispatcherFor(renderer).registrations.push(registration));
  onCleanup(() => {
    const registrations = dispatcherFor(renderer).registrations;
    const index = registrations.indexOf(registration);
    if (index >= 0) registrations.splice(index, 1);
  });
}

export function useModalKeys(handler: KeyHandler): void {
  useKeys(handler, { modal: true });
}

export function useKeyWatch(watch: KeyHandler): void {
  const renderer = useRenderer();
  onMount(() => dispatcherFor(renderer).watches.push(watch));
  onCleanup(() => {
    const watches = dispatcherFor(renderer).watches;
    const index = watches.indexOf(watch);
    if (index >= 0) watches.splice(index, 1);
  });
}
