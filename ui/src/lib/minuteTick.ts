// A tick every minute that a hidden tab does not get (the line of now of the hour grid, the reads of an open entry of
// today): a tab in the background asks nothing of the hub, and ticks once when it is shown again, so what it shows is
// read anew then. For an `$effect`: the function it returns is the cleanup.

/** Calls `tick` every minute while the document is not hidden, and once when it becomes visible again. */
export function everyVisibleMinute(tick: () => void): () => void {
  const timer = setInterval(() => {
    if (document.visibilityState !== 'hidden') tick();
  }, 60_000);
  const back = (): void => {
    if (document.visibilityState === 'visible') tick();
  };
  document.addEventListener('visibilitychange', back);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', back);
  };
}
