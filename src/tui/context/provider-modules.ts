import { createContext, useContext } from "solid-js";
import type { AnyProviderModule } from "../providers/module";

let defaults: readonly AnyProviderModule[] | undefined;

export function setDefaultProviderModules(modules: readonly AnyProviderModule[]): void {
  defaults = modules;
}

export function defaultProviderModules(): readonly AnyProviderModule[] {
  if (!defaults) throw new Error("No provider modules: start the app through startupProps, or register them first.");
  return defaults;
}

export const ProviderModulesContext = createContext<readonly AnyProviderModule[] | undefined>(undefined);

export const useProviderModules = (): readonly AnyProviderModule[] =>
  useContext(ProviderModulesContext) ?? defaultProviderModules();

export const moduleOf = (modules: readonly AnyProviderModule[], view: string): AnyProviderModule | undefined =>
  modules.find(module => module.definition.id === view);
