import { expect, test } from "bun:test";
import { createMemo, createRoot } from "solid-js";
import { providerLoading } from "../../core/provider-status";
import { createAppState } from "./state";

test("a view without badges or a status isn't woken when another provider writes its own", () => {
  createRoot(dispose => {
    const { state, actions } = createAppState();
    let badgeReads = 0;
    let statusReads = 0;
    const badges = createMemo(() => {
      badgeReads++;
      return state.graphBadges();
    });
    const status = createMemo(() => {
      statusReads++;
      return state.providerStatus();
    });
    badges();
    status();
    const before = { badges: badges(), status: status() };

    actions.setGraphBadges("github-actions", new Map([["abc", { kind: "github-actions" } as never]]));
    actions.setProviderStatus("jenkins", providerLoading());

    expect(badges()).toBe(before.badges);
    expect(status()).toBe(before.status);
    expect(badgeReads).toBe(1);
    expect(statusReads).toBe(1);
    expect(state.graphBadgesFor("sonar")).toBe(state.graphBadgesFor("snyk"));
    dispose();
  });
});

test("the shown view's badges and status still change when its own provider writes them", () => {
  createRoot(dispose => {
    const { state, actions } = createAppState();
    actions.setActiveProviderView("github-actions");
    const written = new Map([["abc", { kind: "github-actions" } as never]]);
    actions.setGraphBadges("github-actions", written);
    actions.setProviderStatus("github-actions", providerLoading());
    expect(state.graphBadges()).toBe(written);
    expect(state.providerStatus().kind).toBe("loading");
    dispose();
  });
});
