/** Sonar's values in the theme's colors: a rating from A (success) to E (critical), an issue by its severity. */
import type { SonarRating, SonarSeverity } from "../../../core/sonar/types";
import type { Theme } from "../../context/theme";

export function ratingColor(theme: Theme, rating: SonarRating): string {
  switch (rating) {
    case "A":
    case "B":
      return theme.success;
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
