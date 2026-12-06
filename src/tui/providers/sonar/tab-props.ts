/** What a Sonar tab hands the shared controls: read as they are now, each time (getters, not a copy). */
import type { DetailNavRef } from "../../components/detail-types";
import type { TabControlsProps } from "../shared/tab-controls";

export function controlsOf(
  props: Readonly<{
    mouseEnabled?: boolean;
    onMouseFocus?: () => void;
    navRef?: DetailNavRef;
    detailCursorIndex: () => number;
    detailFocused: () => boolean;
    setDetailCursorIndex: (idx: number) => void;
  }>,
  busy: () => boolean,
  unavailable: () => boolean,
): TabControlsProps {
  return {
    get mouseEnabled() {
      return props.mouseEnabled;
    },
    get onMouseFocus() {
      return props.onMouseFocus;
    },
    get loading() {
      return busy();
    },
    get unavailable() {
      return unavailable();
    },
    get navRef() {
      return props.navRef;
    },
    detailCursorIndex: () => props.detailCursorIndex(),
    detailFocused: () => props.detailFocused(),
    setDetailCursorIndex: index => props.setDetailCursorIndex(index),
  };
}
