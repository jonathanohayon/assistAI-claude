// The in-app half of the sliding session (the other half: proxy.ts →
// lib/auth/session-renewal.ts, on full page loads). components/IdleWatcher.tsx
// calls the Auth.js session endpoint on USER ACTIVITY (mouse, keyboard,
// scroll, touch, tab focus), at most once per SESSION_PING_EVERY_MS: a user
// moving through the dashboard by client navigations (RSC fetches, which the
// proxy does not renew) or working inside one page (fetches to /api only)
// keeps a live cookie. Never on a timer: an idle tab sends
// nothing, its cookie expires 1 h after the last activity, and IdleWatcher
// signs it out.
//
// The endpoint is Auth.js's own GET <basePath>/session (auth.ts basePath,
// auth-handlers.ts withSiteAuthOrigin): it runs callbacks.jwt (the pwfp +
// site check) before re-issuing the cookie, and clears it when refused.

export const SESSION_PING_PATH = "/api/admin/auth/session";
/** Well under the 1 h maxAge, so a renewal always lands before expiry. */
export const SESSION_PING_EVERY_MS = 10 * 60 * 1000;

/** Whether an activity event at `now` should ping (the last ping was at `lastPingAt`). */
export function shouldPingSession(now: number, lastPingAt: number): boolean {
  return now - lastPingAt >= SESSION_PING_EVERY_MS;
}

/** The user-activity events that may renew the session (IdleWatcher's list). */
export const SESSION_ACTIVITY_EVENTS = ["mousedown", "keydown", "scroll", "touchstart", "visibilitychange"] as const;

type ActivityTarget = {
  addEventListener(type: string, listener: () => void, options?: { passive?: boolean }): void;
  removeEventListener(type: string, listener: () => void): void;
};

/**
 * The headless keep-alive (V4 moved it here so the vox site, which may not
 * import components/IdleWatcher.tsx, mounts the same thing): listens to
 * SESSION_ACTIVITY_EVENTS on `target` and calls `ping` at most once per
 * SESSION_PING_EVERY_MS of activity. The page load that mounted it renewed
 * the session already (proxy.ts), so the clock starts at attach. Never on a
 * timer. Returns the detach function.
 */
export function attachSessionKeepAlive(target: ActivityTarget, deps: { now(): number; ping(): void; onActivity?(now: number): void }): () => void {
  let lastPingAt = deps.now();
  const onEvent = () => {
    const now = deps.now();
    if (shouldPingSession(now, lastPingAt)) {
      lastPingAt = now;
      deps.ping();
    }
    deps.onActivity?.(now);
  };
  for (const ev of SESSION_ACTIVITY_EVENTS) target.addEventListener(ev, onEvent, { passive: true });
  return () => {
    for (const ev of SESSION_ACTIVITY_EVENTS) target.removeEventListener(ev, onEvent);
  };
}

/** The ping itself: same origin, never cached, fire and forget. */
export function pingSession(fetchImpl: (u: string, i?: RequestInit) => Promise<unknown> = (u, i) => fetch(u, i)): void {
  fetchImpl(SESSION_PING_PATH, { cache: "no-store", credentials: "same-origin" }).catch(() => {});
}
