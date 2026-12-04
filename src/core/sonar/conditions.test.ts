import { expect, test } from "bun:test";
import { sonarConditionName, sonarConditionRule, sonarConditionValue } from "./conditions";

test("a condition's measure in words, on new code or overall", () => {
  expect(sonarConditionName("new_coverage")).toBe("Coverage on new code");
  expect(sonarConditionName("new_duplicated_lines_density")).toBe("Duplication on new code");
  expect(sonarConditionName("new_violations")).toBe("Issues on new code");
  expect(sonarConditionName("software_quality_reliability_rating")).toBe("Reliability");
  expect(sonarConditionName("new_software_quality_security_rating")).toBe("Security on new code");
  expect(sonarConditionName("new_lines_to_cover")).toBe("lines to cover on new code");
});

test("what the analysis measured: a percent with its sign, a rating as its letter", () => {
  expect(sonarConditionValue("new_coverage", "84.6")).toBe("84.6%");
  expect(sonarConditionValue("new_duplicated_lines_density", "2.9969")).toBe("3.0%");
  expect(sonarConditionValue("new_violations", "2")).toBe("2");
  expect(sonarConditionValue("new_software_quality_reliability_rating", "3")).toBe("C");
  expect(sonarConditionValue("new_coverage", null)).toBe("-");
});

test("a technical debt ratio is a percent, by its name", () => {
  expect(sonarConditionName("new_sqale_debt_ratio")).toBe("Technical debt ratio on new code");
  expect(sonarConditionValue("new_sqale_debt_ratio", "5.24")).toBe("5.2%");
});

test("what the gate asks: at least for a lower bound, at most for an upper one, a rating or better", () => {
  expect(sonarConditionRule({ metric: "new_coverage", comparator: "LT", threshold: "80" })).toBe("at least 80%");
  expect(sonarConditionRule({ metric: "new_violations", comparator: "GT", threshold: "0" })).toBe("at most 0");
  expect(sonarConditionRule({ metric: "new_software_quality_security_rating", comparator: "GT", threshold: "1" })).toBe(
    "A",
  );
  expect(sonarConditionRule({ metric: "software_quality_reliability_rating", comparator: "GT", threshold: "2" })).toBe(
    "B or better",
  );
});
