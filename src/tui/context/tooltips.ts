import { type Accessor, createContext, useContext } from "solid-js";

export interface TooltipSettings {
  enabled: Accessor<boolean>;
  delay: Accessor<number>;
}

const AT_ONCE: TooltipSettings = { enabled: () => true, delay: () => 0 };

export const TooltipSettingsContext = createContext<TooltipSettings | undefined>(undefined);

export const useTooltipSettings = (): TooltipSettings => useContext(TooltipSettingsContext) ?? AT_ONCE;
