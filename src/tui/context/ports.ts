/**
 * The ports a component uses when nothing above it gave any (a component rendered on its own, in a test): the ones the
 * test preload registered (tests/isolate-home.ts). The app itself gets its ports from startupProps and registers
 * none. The UI never builds an adapter itself.
 */
import { createContext, useContext } from "solid-js";
import type { AppPorts } from "../../core/app-ports";

let defaults: AppPorts | undefined;

/** A test's preload (or the bench's worker) registers the ports a component rendered on its own runs on. */
export function setDefaultPorts(ports: AppPorts): void {
  defaults = ports;
}

export function defaultPorts(): AppPorts {
  if (!defaults)
    throw new Error(
      "No ports: give the app the ones startupProps built, or register them with setDefaultPorts (tests).",
    );
  return defaults;
}

/** The ports given, the registered ones for the others (a test that gives only some). */
export function resolvePorts(given: Partial<AppPorts>): AppPorts {
  const fallback = () => defaultPorts();
  return {
    settings: given.settings ?? fallback().settings,
    git: given.git ?? fallback().git,
    cacheStore: given.cacheStore ?? fallback().cacheStore,
    providers: given.providers ?? fallback().providers,
    system: given.system ?? fallback().system,
    dashboard: given.dashboard ?? fallback().dashboard,
  };
}

export const PortsContext = createContext<AppPorts | undefined>(undefined);
const usePorts = (): AppPorts => useContext(PortsContext) ?? defaultPorts();

export const useGit = () => usePorts().git;
export const useSettings = () => usePorts().settings;
export const useSystem = () => usePorts().system;
export const useCacheStore = () => usePorts().cacheStore;
export const useProviderSet = () => usePorts().providers;
