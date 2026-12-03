// A request that CLAIMS to come through the vox relay but carries a wrong or
// missing secret (lib/site-resolve.ts relayClaimInvalid) is REFUSED: never
// served as reception. Page routes: proxy.ts answers 421 Misdirected Request.
// API routes (outside the proxy matcher): the two places they resolve the
// site refuse too, lib/auth/site-auth.ts withSiteAuthOrigin (421 before any
// Auth.js handler) and lib/auth/account-lookup.ts currentSite (throws
// RelayClaimRefusedError, so no e-mail → account lookup, session read,
// sign-up or reset ever runs as reception).
//
// Each refusal raises ONE admin alert per day (key relay_secret_invalid,
// severity warning, the alert ledger's dedup). The alert names no header,
// no header value, no secret and no IP. An in-process throttle keeps a
// flood of forged requests from claiming the ledger on every request.

import type { AlertDeps } from "@/lib/alerts";

export const RELAY_REFUSED_STATUS = 421;
export const RELAY_REFUSED_ALERT_KEY = "relay_secret_invalid";
const DAY_MS = 24 * 60 * 60 * 1000;
// A dropped attempt (quiet hours) is retried after this, never sooner.
const THROTTLE_MS = 10 * 60 * 1000;

/** Thrown by currentSite() on a refused relay claim: the request has no site. */
export class RelayClaimRefusedError extends Error {
  constructor() {
    super("relay claim refused");
    this.name = "RelayClaimRefusedError";
  }
}

/** The 421 answer: empty body, never cached. Callers add their own headers. */
export function relayRefusedInit(): ResponseInit {
  return { status: RELAY_REFUSED_STATUS, headers: { "cache-control": "no-store" } };
}

/** The alert itself (real alertAdmins; deps injectable so tests never send). */
export async function sendRelayRefusedAlert(deps?: AlertDeps): Promise<boolean> {
  // Lazy import: the proxy loads the database and the senders only on a refusal.
  const { alertAdmins } = await import("@/lib/alerts");
  return alertAdmins({ ...RELAY_REFUSED_ALERT }, deps);
}

/** The alert: fixed text only, never anything taken from the request. */
export const RELAY_REFUSED_ALERT = {
  key: RELAY_REFUSED_ALERT_KEY,
  severity: "warning",
  dedupMs: DAY_MS,
  subject: "Relay requests refused: wrong or missing relay secret",
  body:
    "A request claimed to come through the vox relay but did not carry the expected relay secret. " +
    "It was refused (421) and served nothing. If the vox site is down, the relay's secret and " +
    "SITE_PROXY_SECRET on the web service no longer match: set the same value on both. " +
    "Otherwise someone is probing the relay headers. At most one alert per day.",
} as const;

let sender: () => Promise<unknown> = () => sendRelayRefusedAlert();
let lastAttempt = -Infinity;

/**
 * Records a refusal: fires the alert (at most one attempt per THROTTLE_MS in
 * this process; the ledger keeps it to one per day across instances). Never
 * throws; the returned promise is for tests, callers do not await it.
 */
export function noteRelayRefused(now: number = Date.now()): Promise<void> {
  if (now - lastAttempt < THROTTLE_MS) return Promise.resolve();
  lastAttempt = now;
  return Promise.resolve()
    .then(() => sender())
    .then(
      () => undefined,
      () => undefined,
    );
}

/** Test seam: replace the alert sender (null → the real one) and reset the throttle. */
export function setRelayRefusedAlertForTests(fn: (() => Promise<unknown>) | null): void {
  sender = fn ?? (() => sendRelayRefusedAlert());
  lastAttempt = -Infinity;
}
