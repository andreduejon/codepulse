import { main } from "./main";

process.title = "codepulse";
main().catch((err: unknown) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
