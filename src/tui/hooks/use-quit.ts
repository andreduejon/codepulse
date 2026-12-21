import { useRenderer } from "@opentui/solid";

/**
 * Quitting codepulse, as `q` and Ctrl+C do on every screen: the screen closes, and with it what the app runs, whose
 * cleanup stops a fetch in progress. The process ends once nothing is left running: a fast-forward finishes first.
 * Every quit goes through here, so what quitting does is decided in one place.
 */
export function useQuit(): () => void {
  const renderer = useRenderer();
  return () => renderer.destroy();
}
