import { expect, test } from "bun:test";
import { JENKINS_HELP } from "./help";

test("Help explains the username without abbreviating Basic authentication", () => {
  const username = JENKINS_HELP.find(row => row.kind === "binding" && row.key === "Username");
  expect(username).toMatchObject({ desc: "Jenkins username for Basic authentication." });
});
