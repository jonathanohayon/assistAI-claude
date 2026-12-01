"use client";

// V4 (#507): the sliding-session keep-alive on the vox site. The proxy renews
// the session on FULL page loads only; a vox customer moving through the
// customer space by client navigations (agents, the wizard, calls) would
// otherwise be signed out 1 h after the last full load. Same logic as
// reception's IdleWatcher (lib/auth/session-keepalive.ts): user activity
// pings Auth.js's own GET /api/admin/auth/session (same origin, the vox CSP's
// connect-src 'self'), at most once per SESSION_PING_EVERY_MS. No timer, no
// UI, no new route. The vox layout mounts it only for a signed-in visitor.
import { useEffect } from "react";

import { attachSessionKeepAlive, pingSession } from "@/lib/auth/session-keepalive";

export function SessionKeepAlive() {
  useEffect(() => attachSessionKeepAlive(window, { now: () => Date.now(), ping: () => pingSession() }), []);
  return null;
}
