import { expect, mock, test } from "bun:test";
import type { OpenShiftSettings } from "../../../core/openshift/definition";
import { DEFAULT_OPENSHIFT_CONFIG } from "../../../core/openshift/types";
import { buildOpenShiftProviderItems } from "./menu-items";

const settings: OpenShiftSettings = {
  ...DEFAULT_OPENSHIFT_CONFIG,
  enabled: true,
  serverUrl: "https://api.cluster.example.com:6443",
};

test("Server can be cleared, as Console can: an empty draft saves", () => {
  const save = mock((_next: OpenShiftSettings) => {});
  const server = buildOpenShiftProviderItems(settings, save).find(item => "label" in item && item.label === "Server");
  if (server?.kind !== "editable") throw new Error("no Server row");
  expect(server.isDraftValid?.("")).toBe(true);
  expect(server.isDraftValid?.("  ")).toBe(true);
  expect(server.isDraftValid?.("not a url")).toBe(false);
  server.set("  ");
  expect(save.mock.calls.at(-1)?.[0].serverUrl).toBe("");
});
