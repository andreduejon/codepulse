#!/usr/bin/env bun
export {};

process.title = "codepulse";

// `codepulse scan` runs without the terminal front end: OpenTUI's Solid preload loads only for the app.
if (process.argv[2] === "scan") {
  const { scanCommand } = await import("./cli/scan");
  process.exit(await scanCommand(process.argv.slice(3)));
}

// @ts-expect-error: a module run for its effect (registering the transform), without types
await import("@opentui/solid/preload");
const { main } = await import("./main");
main().catch((err: unknown) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
