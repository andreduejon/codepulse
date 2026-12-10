/**
 * The cache cleanup's timing: due once some time after startup, run once, and never while something holds it (the cache
 * screen, which shows what the cache held when it opened): then as soon as it lets go.
 */
export function deferredCleanup(run: () => void, held: () => boolean) {
  let due = false;
  const check = () => {
    if (!due || held()) return;
    due = false;
    run();
  };
  return {
    due: () => {
      due = true;
      check();
    },
    check,
  };
}
