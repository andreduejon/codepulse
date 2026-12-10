import { useRenderer } from "@opentui/solid";

/**
 * Quitting codepulse, as `q` and Ctrl+C do on every screen: the screen closes, and the entry that drew it ends the
 * process once it has. Every quit goes through here, so what quitting does is decided in one place.
 */
export function useQuit(): () => void {
  const renderer = useRenderer();
  return () => renderer.destroy();
}
