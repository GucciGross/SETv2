type Tasks = {
  recover: () => Promise<void>;
  run: (signal: AbortSignal) => Promise<boolean>;
  check: () => Promise<object | null>;
};

// The installation and watch leases live in Postgres. These limits bound
// work in one process even when several replicas are polling the queue.
export function createPickupPoll({ recover, run, check }: Tasks) {
  const shutdown = new AbortController();
  const { signal } = shutdown;
  const running = new Set<Promise<void>>();
  let recoveryDue = 0;
  let checks: Promise<void> | undefined;

  async function assignments() {
    if (Date.now() >= recoveryDue) {
      recoveryDue = Date.now() + 30_000;
      await recover();
    }
    while (!signal.aborted && await run(signal)) { /* drain this lane */ }
  }

  async function watches() {
    // One serial reader, a bounded burst per two-second tick. Stop at the
    // first empty queue. A slow search may finish beyond the time budget.
    const deadline = performance.now() + 1000;
    for (let i = 0; i < 20 && !signal.aborted && performance.now() < deadline; i++) {
      if (!await check()) break;
    }
  }

  function tick() {
    if (signal.aborted) return;
    // Neither a slow model nor a long watch list can take the other's slots.
    if (!checks) checks = watches().catch(() => {
      console.warn('[SET] Could not refresh a watched result. Retrying later.');
    }).finally(() => { checks = undefined; });
    if (running.size >= 2) return;
    const job = assignments().catch(() => {
      console.warn('[SET] Could not check background assignments. Retrying.');
    }).finally(() => running.delete(job));
    running.add(job);
  }

  async function stop() {
    shutdown.abort();
    await Promise.all([...running, checks]);
  }
  return { tick, stop };
}
