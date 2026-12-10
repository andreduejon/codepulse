/**
 * The released binary's entry. `src/index.tsx` (source runs) loads OpenTUI's Solid preload, which transforms the app's
 * JSX at run time with Babel; the build has already done that with the same plugin (scripts/build.ts), so the binary
 * neither loads Babel nor waits for it. With the bytecode the build compiles it to, `codepulse --version` takes 19 ms
 * instead of 83.
 */
import { main } from "./main";

process.title = "codepulse";
main().catch((err: unknown) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
