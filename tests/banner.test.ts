import { afterEach, describe, expect, test } from "bun:test";
import {
  BANNER,
  bannerOrFallback,
  bannerParts,
  classifyGitFailure,
  debugError,
  displayBanner,
  isBanner,
} from "../src/core/banner";
import { clearDebugEvents, getDebugEvents } from "../src/core/debug-events";
import { GITHUB_BANNER } from "../src/core/github/banner";
import { JENKINS_BANNER } from "../src/core/jenkins/banner";
import { OPENSHIFT_BANNER } from "../src/core/openshift/banner";
import { SNYK_BANNER } from "../src/core/snyk/banner";
import { SONAR_BANNER } from "../src/core/sonar/banner";

afterEach(clearDebugEvents);

describe("banner catalog", () => {
  test("recognizes static/auth banners, formats branch limit, redacts debug errors, and classifies git failures", () => {
    for (const msg of [
      BANNER.git.fetchFailed,
      GITHUB_BANNER.jobsFailed,
      OPENSHIFT_BANNER.tokenExpired,
      GITHUB_BANNER.tokenExpired,
      JENKINS_BANNER.authFailed,
    ])
      expect(isBanner(msg)).toBe(true);
    expect(isBanner("raw stderr dump")).toBe(false);

    expect(OPENSHIFT_BANNER.tokenExpired).toBe("OpenShift refused the token. Live data unavailable. Reload to retry.");
    expect(GITHUB_BANNER.tokenExpired).toBe("GitHub refused the token. Live data unavailable. Reload to retry.");
    expect(JENKINS_BANNER.authFailed).toBe("Jenkins refused the token. Live data unavailable. Reload to retry.");
    expect(SONAR_BANNER.authFailed).toBe("Sonar refused the token. Live data unavailable. Reload to retry.");
    expect(SNYK_BANNER.authFailed).toBe("Snyk refused the token. Scans unavailable. Rescan to retry.");
    expect(JENKINS_BANNER.branchLimit(25, 61)).toBe(
      "Jenkins branch jobs · 25 of 61 read. Branches in the graph come first. Builds on the other 36 do not show.",
    );

    expect(bannerOrFallback(new Error(JENKINS_BANNER.timeout), JENKINS_BANNER.fetchFailed, "Jenkins")).toBe(
      JENKINS_BANNER.timeout,
    );
    expect(getDebugEvents()).toHaveLength(0);
    expect(bannerOrFallback(new Error("ECONNRESET boom"), GITHUB_BANNER.fetchFailed, "GitHub")).toBe(
      GITHUB_BANNER.fetchFailed,
    );
    expect(getDebugEvents()[0]).toMatchObject({ source: "GitHub", message: "ECONNRESET boom", status: "error" });

    clearDebugEvents();
    debugError("Git", "Authorization: secret-token");
    expect(getDebugEvents()[0].message).toBe("Authorization: ********");

    const dump =
      "fatal: unable to access 'https://github.com/lht-general/e-scraphandling-backend.git/': Failed to connect to github.com port 443 after 975630 ms: Timeout was reached";
    expect(classifyGitFailure(dump)).toBe(BANNER.git.fetchTimedOut);
    expect(displayBanner(dump, BANNER.git.fetchFailed)).toBe(BANNER.git.fetchTimedOut);
    expect(displayBanner(BANNER.git.fetchFailed, BANNER.git.logFailed)).toBe(BANNER.git.fetchFailed);
  });
});

describe("bannerParts", () => {
  test.each([
    ["Git", BANNER.git.fetchFailed, "Fetch failed", []],
    ["Git", "Git.", "Git", []],
    ["Git", "GitHub fetch failed.", "GitHub fetch failed", []],
    ["GitHub", GITHUB_BANNER.missingToken({ tokenEnvVar: "GITHUB_TOKEN" }), "Unavailable", ["Missing GITHUB_TOKEN."]],
    [
      "GitHub",
      GITHUB_BANNER.missingToken(
        { tokenEnvVar: "GITHUB_TOKEN", tokenFrom: "command", tokenCommand: "gh auth token" },
        "not logged in",
      ),
      "Unavailable",
      ["No token from gh: not logged in. Sign in, then Reload."],
    ],
    ["GitHub", GITHUB_BANNER.disabled, "Disabled", []],
    [
      "Jenkins",
      JENKINS_BANNER.branchLimit(25, 30),
      "Branch jobs · 25 of 30 read",
      ["Branches in the graph come first. Builds on the other 5 do not show."],
    ],
    ["OpenShift", OPENSHIFT_BANNER.watchDenied, "Watch denied", ["Resource data might be stale. Reload to refresh."]],
    ["Snyk", "Partial scan. Kept last complete snapshot.", "Partial scan", ["Kept last complete snapshot."]],
    [
      "Snyk",
      SNYK_BANNER.noDependencyProject,
      "No supported dependency project",
      ["Dependency graphs support Bun, npm, pnpm, Yarn, and Maven projects."],
    ],
    ["Snyk", "Scan failed.\nsnyk exited 2", "Scan failed", ["snyk exited 2"]],
  ])("%s: %s", (source, message, title, detail) => expect(bannerParts(source, message)).toEqual({ title, detail }));
});
