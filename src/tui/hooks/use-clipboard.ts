import { useRenderer } from "@opentui/solid";
import type { Accessor } from "solid-js";
import { createSignal, onCleanup } from "solid-js";
import { useSystem } from "../context/ports";

export function useClipboard<T extends string = string>(): {
  copiedId: Accessor<T | null>;
  copyToClipboard: (text: string, id: T) => void;
} {
  const [copiedId, setCopiedId] = createSignal<T | null>(null);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;

  const system = useSystem();
  const renderer = useRenderer();
  const copy = (text: string) =>
    renderer.capabilities?.remote
      ? renderer.copyToClipboardOSC52(text)
      : system.copyToClipboard(text) || renderer.copyToClipboardOSC52(text);
  const copyToClipboard = (text: string, id: T) => {
    if (!copy(text)) return;
    setCopiedId(() => id);
    if (copiedTimer) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => setCopiedId(null), 1500);
  };

  onCleanup(() => {
    if (copiedTimer) clearTimeout(copiedTimer);
  });

  return { copiedId, copyToClipboard };
}
