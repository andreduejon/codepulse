/**
 * The tooltip settings (Menu → Repository → Preferences): whether tooltips open, and how long the mouse rests before
 * one does. The app provides the open repository's, so a change applies at once; a component rendered on its own (a
 * test) gets tooltips that open at once.
 */
import { type Accessor, createContext, useContext } from "solid-js";

export interface TooltipSettings {
  enabled: Accessor<boolean>;
  /** How long (ms) the mouse rests on a badge before its tooltip opens; 0 opens it at once. */
  delay: Accessor<number>;
}

const AT_ONCE: TooltipSettings = { enabled: () => true, delay: () => 0 };

export const TooltipSettingsContext = createContext<TooltipSettings | undefined>(undefined);

export const useTooltipSettings = (): TooltipSettings => useContext(TooltipSettingsContext) ?? AT_ONCE;
