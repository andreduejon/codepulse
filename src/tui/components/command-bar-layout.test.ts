import { describe, expect, test } from "bun:test";
import { type CommandBarLayoutInput, commandBarLayout } from "./command-bar-layout";

const input = (over: Partial<CommandBarLayoutInput> = {}): CommandBarLayoutInput => ({
  width: 160,
  dashboard: false,
  providers: ["Git", "GitHub", "Jenkins"],
  sources: ["GitHub", "Jenkins"],
  searchQuery: null,
  pathFilter: null,
  count: "200 commits",
  since: "",
  filter: "",
  checkedOutBranch: "main",
  viewingBranch: null,
  projects: ["shop-web", "shop-api", "billing"],
  current: 0,
  manualStart: null,
  ...over,
});

describe("the command bar's layout", () => {
  test("wide from 120 columns: the modes and the providers on one row, the count on the project row", () => {
    const wide = commandBarLayout(input());
    expect(wide.wide).toBe(true);
    expect(wide.countBesideModes).toBe(false);
    expect(commandBarLayout(input({ width: 119 })).wide).toBe(false);
  });

  test("narrow: the count goes up beside the modes when it fits there", () => {
    expect(commandBarLayout(input({ width: 80 })).countBesideModes).toBe(true);
    expect(commandBarLayout(input({ width: 40 })).countBesideModes).toBe(false);
  });

  test("a long branch name shortens so the count stays whole, never below 8 characters", () => {
    expect(commandBarLayout(input({ width: 160 })).branchMaxLength).toBe(Math.floor(160 * 0.45) - 13 - 3);
    expect(commandBarLayout(input({ width: 160, viewingBranch: "feature/pay" })).branchMaxLength).toBe(
      Math.floor((Math.floor(160 * 0.45) - 13 - 6) / 2),
    );
    expect(commandBarLayout(input({ width: 20 })).branchMaxLength).toBe(8);
  });

  test("every project that fits shows, around the open one or where the arrows moved the window", () => {
    expect(commandBarLayout(input()).window).toEqual({ start: 0, size: 3 });
    const narrow = commandBarLayout(input({ width: 40, current: 2 }));
    expect(narrow.window.start + narrow.window.size).toBe(3);
    expect(narrow.window.size).toBeLessThan(3);
    expect(commandBarLayout(input({ width: 40, current: 2, manualStart: 0 })).window.start).toBe(0);
  });

  test("on the Dashboard, the filter's term gives way first where it would take the projects' room", () => {
    const dashboard = { dashboard: true, count: "23 events", width: 70, current: 0 };
    const short = commandBarLayout(input({ ...dashboard, filter: "github fail on the release branch" }));
    expect(short.filterShort).toBe(true);
    expect(short.filterLabel).toBe("filter");
    const whole = commandBarLayout(input({ ...dashboard, width: 200, filter: "fail" }));
    expect(whole.filterShort).toBe(false);
    expect(whole.filterLabel).toBe("filter · fail");
  });

  test("on the Dashboard, the count's total gives way to the filter: hiding events moves nothing at 80 columns", () => {
    const dashboard = {
      dashboard: true,
      providers: ["Git", "GitHub", "Jenkins", "OpenShift", "Snyk", "Sonar"],
      sources: ["Git", "GitHub", "Jenkins", "OpenShift", "Snyk", "Sonar"],
      projects: ["customer-notification-service", "shop", "shop-web"],
      current: 1,
      width: 70,
    };
    const shown = commandBarLayout(input({ ...dashboard, count: "58 events", countWithoutTotal: "58 events" }));
    expect(shown.filterBesideModes).toBe(true);
    expect(shown.totalGivesWay).toBe(false);
    const hidden = commandBarLayout(input({ ...dashboard, count: "53 / 58 events", countWithoutTotal: "53 events" }));
    expect(hidden).toEqual({ ...shown, totalGivesWay: true });
    // Where it fits, the total stays.
    const wider = commandBarLayout(
      input({ ...dashboard, width: 80, count: "53 / 58 events", countWithoutTotal: "53 events" }),
    );
    expect(wider.filterBesideModes).toBe(true);
    expect(wider.totalGivesWay).toBe(false);
  });

  test("on the Dashboard, what came in since gives way only to the open project's name: where it would hide or cut it", () => {
    const dashboard = {
      dashboard: true,
      providers: ["Git", "GitHub", "Jenkins", "OpenShift", "Snyk", "Sonar"],
      sources: ["GitHub", "Jenkins", "OpenShift", "Snyk", "Sonar"],
      count: "19 / 61 events",
      since: " · 2 new, 1 failed",
      projects: ["customer-notification-service", "shop", "shop-web"],
      current: 1,
    };
    expect(commandBarLayout(input({ ...dashboard, width: 160 })).sinceShown).toBe(true);
    // 200 columns with the side panel open (136 inside the bar): it takes another project's room, and stays.
    const panel = commandBarLayout(input({ ...dashboard, width: 136 }));
    expect(panel.sinceShown).toBe(true);
    expect(panel.window).toEqual({ start: 1, size: 2 });
    // A 90-column screen (80 inside the bar): with it the count leaves the modes' row and the open project goes.
    const short = commandBarLayout(input({ ...dashboard, width: 80 }));
    expect(short.sinceShown).toBe(false);
    expect(short).toEqual({ ...commandBarLayout(input({ ...dashboard, width: 80, since: "" })), sinceShown: false });
    expect(commandBarLayout(input({ ...dashboard, width: 160, since: "" })).sinceShown).toBe(false);
  });
});
