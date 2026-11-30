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
