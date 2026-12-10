/**
 * The terminal's provider modules (providers/module.ts): each provider's colors, Menu rows, detail tabs and graph
 * columns. The root lists them once (src/providers.ts) and hands them to the app, which provides them to the
 * components below it. A component rendered on its own (a test) reads the ones the test preload registered.
 */
import { createContext, useContext } from "solid-js";
import type { AnyProviderModule } from "../providers/module";

let defaults: readonly AnyProviderModule[] | undefined;

/** A test's preload (or the bench's worker) registers the modules a component rendered on its own runs with. */
export function setDefaultProviderModules(modules: readonly AnyProviderModule[]): void {
  defaults = modules;
}

export function defaultProviderModules(): readonly AnyProviderModule[] {
  if (!defaults)
    throw new Error("No provider modules: give the app the ones startupProps built, or register them first (tests).");
  return defaults;
}

export const ProviderModulesContext = createContext<readonly AnyProviderModule[] | undefined>(undefined);

export const useProviderModules = (): readonly AnyProviderModule[] =>
  useContext(ProviderModulesContext) ?? defaultProviderModules();

/** A provider's module by its view or a tab it has. */
export const moduleOf = (modules: readonly AnyProviderModule[], view: string): AnyProviderModule | undefined =>
  modules.find(module => module.definition.id === view);
