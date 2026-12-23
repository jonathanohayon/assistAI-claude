// What the site answers from, read by every visitor's request: the published version, kept 30 s in memory.
//   - a read that fails (database down, too slow, an invalid row) → the last good copy, tried again 5 s later;
//   - no good copy yet → null: the coffee shop;
//   - nothing published → null: the coffee shop.
// Never throws. SERVER-ONLY.
import type { DemoPublished } from "@/lib/demo-agent/contract";
import { readPublished } from "@/lib/demo-agent/store";

export const PUBLISHED_TTL_MS = 30_000;
export const PUBLISHED_RETRY_MS = 5_000;
/** A call is waiting: a slow database counts as a failed read. */
export const PUBLISHED_READ_TIMEOUT_MS = 800;

export interface PublishedCache {
  get(): Promise<DemoPublished | null>;
  /** After a publish in this process: the next get() reads again. */
  invalidate(): void;
}

export function createPublishedCache(deps: { read: () => Promise<DemoPublished | null>; now?: () => number; onFailure?: () => void; timeoutMs?: number }): PublishedCache {
  const now = deps.now ?? Date.now;
  let good: DemoPublished | null = null;
  let until = -Infinity;
  let generation = 0;
  let inFlight: Promise<DemoPublished | null> | null = null;

  const load = (): Promise<DemoPublished | null> => {
    const g = generation;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const slow = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("slow read")), deps.timeoutMs ?? PUBLISHED_READ_TIMEOUT_MS);
    });
    // Through a then: a read that throws at once (no database set) is a failed read too.
    const p: Promise<DemoPublished | null> = Promise.race([Promise.resolve().then(deps.read), slow])
      .then(
        (v) => {
          // A read started before a publish must not hide it.
          if (g === generation) {
            good = v;
            until = now() + PUBLISHED_TTL_MS;
          }
          return v;
        },
        () => {
          if (g === generation) until = now() + PUBLISHED_RETRY_MS;
          deps.onFailure?.();
          return good;
        },
      )
      .finally(() => {
        clearTimeout(timer);
        if (inFlight === p) inFlight = null;
      });
    inFlight = p;
    return p;
  };
  return {
    get: async () => (now() < until ? good : (inFlight ?? load())),
    invalidate: () => {
      generation++;
      until = -Infinity;
      inFlight = null;
    },
  };
}

export const publishedDemo = createPublishedCache({
  read: () => readPublished(),
  onFailure: () => console.warn("[demo-agent] the published version can't be read; the last good copy is served"),
});
