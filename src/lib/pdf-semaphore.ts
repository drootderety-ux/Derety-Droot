/**
 * Global Chromium render semaphore (owner review item 4): unbounded
 * concurrent PDF renders are the cheapest way to kill the server — each
 * render launches a full browser. At most MAX_CONCURRENT_RENDERS run at
 * once; others wait up to QUEUE_TIMEOUT_MS and then fail with 503 (the
 * route maps this to 503 + Retry-After).
 *
 * The semaphore is per process, which is correct for the recommended
 * single-container deployment (Docker, README "Deployment"); horizontal
 * scaling must shard PDF traffic or move rendering to a dedicated worker.
 */

const MAX_CONCURRENT_RENDERS = 2;
const QUEUE_TIMEOUT_MS = 30_000;

let active = 0;
const waiters: (() => void)[] = [];

function release(): void {
  active -= 1;
  const next = waiters.shift();
  if (next) next();
}

export type SemaphoreAcquire =
  | { ok: true; release: () => void }
  | { ok: false };

/**
 * Acquire a render slot or give up after QUEUE_TIMEOUT_MS. The waiter is
 * always either granted a slot or removed from the queue — never both.
 */
export async function acquireRenderSlot(now: number = Date.now()): Promise<SemaphoreAcquire> {
  if (active < MAX_CONCURRENT_RENDERS) {
    active += 1;
    return { ok: true, release };
  }
  const granted = await new Promise<((release: () => void) => void) | null>((resolve) => {
    const waiter = () => resolve(release);
    waiters.push(waiter);
    setTimeout(() => {
      const index = waiters.indexOf(waiter);
      if (index >= 0) {
        waiters.splice(index, 1);
        resolve(null);
      }
    }, QUEUE_TIMEOUT_MS);
  });
  if (granted) {
    granted(release);
    return { ok: true, release };
  }
  return { ok: false };
}

export const PDF_QUEUE_TIMEOUT_MS = QUEUE_TIMEOUT_MS;
export const PDF_MAX_CONCURRENT_RENDERS = MAX_CONCURRENT_RENDERS;

/** Test hook: reset the semaphore between tests. */
export function resetRenderSemaphoreForTests(): void {
  active = 0;
  waiters.length = 0;
}
