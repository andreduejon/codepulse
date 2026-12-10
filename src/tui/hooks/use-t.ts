import type { Accessor } from "solid-js";
import type { Theme } from "../context/theme";
import { useTheme } from "../context/theme";

export function useT(): Accessor<Theme> {
  const { theme } = useTheme();
  return theme;
}
