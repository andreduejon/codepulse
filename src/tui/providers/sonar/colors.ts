/** Sonar's values in the theme's colors: a rating from A (success) to E (critical), an issue by its severity. */
import type { SonarRating, SonarSeverity } from "../../../core/sonar/types";
import type { Theme } from "../../context/theme";
import { mixLab } from "../../utils/color-mix";

/**
 * Rating B, which no theme names: 60% of the way from A's color (success) to C's (medium), then 10 lighter-scale points
 * darker, in CIELAB. Measured on every predefined theme, the halfway shade is too close to A or C where those two are
 * near (Nord, Gruvbox): this one stays at least 10 (CIEDE2000) from A, C and D in each, and at least 5.3:1 on the
 * background, readable as a letter and as a badge's background. Derived, so a custom theme has one too.
 */
const ratingB = new WeakMap<Theme, string>();
function ratingBColor(theme: Theme): string {
  let color = ratingB.get(theme);
  if (!color) {
    color = mixLab(theme.success, theme.severityMedium, 0.6, -10);
    ratingB.set(theme, color);
  }
  return color;
}

export function ratingColor(theme: Theme, rating: SonarRating): string {
  switch (rating) {
    case "A":
      return theme.success;
    case "B":
      return ratingBColor(theme);
    case "C":
      return theme.severityMedium;
    case "D":
      return theme.severityHigh;
    case "E":
      return theme.severityCritical;
  }
}

/** An issue's severity, as Snyk colors a finding's: a blocker is its critical. */
export function sonarSeverityColor(theme: Theme, severity: SonarSeverity): string {
  switch (severity) {
    case "blocker":
      return theme.severityCritical;
    case "high":
      return theme.severityHigh;
    case "medium":
      return theme.severityMedium;
    case "low":
      return theme.severityLow;
    case "info":
      return theme.foregroundMuted;
  }
}
