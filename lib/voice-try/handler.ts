// POST /api/public/voice-try: the vox home's capped REAL-voice try (issue
// #669) for a signed-out visitor. SERVER-ONLY. Every I/O is injected: the
// route wires the real ones (lib/voice-try/deps.ts), tests inject fakes (no
// DB, no network; tokens signed with dummy keys).
//
// Ships INERT: VOICE_TRY unset / not "on" → 404 on every site.
//
// Request (JSON, at most 1 KB): { locale: "fr" | "en" } EXACTLY. Nothing else
// from the browser reaches the token: the account, the connector, the room,
// the identity and the session length are server constants
// (lib/voice-try/account.ts, lib/voice-try/policy.ts); the locale only picks
// the try's language (profile.language.preferred, see lib/live-test/mint.ts
// mintVoiceTryToken).
//
// Responses (no-store):
//   200 { url, token, roomName, identity, maxSeconds: 60, remaining, start }
//        start = the signed permit for the second step (lib/voice-try/start.ts):
//        the page joins the room, then asks for the agent there
//        remaining = the visitor's tries left in the 24-h window (0..2)
//   400 { error: "invalid_body" }          not { locale: "fr" | "en" } exactly ("he" included)
//   403 (empty body)                       the Origin header missing or not the vox site's own
//   404 (empty body)                       the switch off; not via the relay; not the vox site;
//                                          no hash key (AUTH_SECRET) or no relayed client IP
//   429 { error: "try_rate_limited", scope: "visitor", remaining: 0 } + Retry-After
//   429 { error: "try_rate_limited", scope: "active" } + Retry-After   a try of this visitor is running
//   429 { error: "try_rate_limited", scope: "global" } + Retry-After   the daily cap of all tries, or every place taken
//   503 { error: "unavailable" }           FAIL CLOSED: the limiter or the database failed, the
//                                          try account drifted, the signer is not configured or
//                                          the mint failed. No token.
// The FE maps 403 / 404 / 503 alike to its "unavailable" state (the written demo).
//
// Order of the gates (each refusal happens before anything is counted):
//   1. the switch (VOICE_TRY=on)                                       → 404
//   2. RELAY ONLY, vox only (lib/site-resolve.ts isRelayed + resolveSite) → 404
//   3. Origin === siteOrigin("vox") exactly                            → 403
//   4. the hash key (HKDF-SHA256 of AUTH_SECRET) and the RELAYED client IP
//      (relayedClientIp only, never a visitor header)                  → 404
//   5. the body                                                        → 400
//   6. the signer configured (LIVEKIT_*)                               → 503
//   7. the caps, in this order, ALL FAIL CLOSED (a throw → 503):
//      a. global: VOICE_TRY_DAILY_CAP (default 30) per rolling 24 h,
//         bucket voice_try_global (one account id, "all")          → 429 global
//      b. "active": one running try per visitor. Bucket voice_try_active, 1
//         per (maxSeconds + 15 s) window per keyed IP hash: the entry IS the
//         "active until" (it leaves the window at now + 75 s)      → 429 active
//      c. per visitor: 2 per rolling 24 h, bucket voice_try_ip      → 429 visitor
//      d. places: VOICE_TRY_PLACES tries at once, all visitors together,
//         bucket voice_try_places. A place frees itself after
//         VOICE_TRY_PLACE_SECONDS, an early end included            → 429 global
//      A TRY IS SPENT ONLY WHEN A SESSION IS MINTED. Each step is an atomic
//      consume (no check-then-write race: the caps can't be overshot) that
//      records its timestamp; a refusal at a later step, a limiter error, an
//      ensure / drift / mint failure gives back EXACTLY the earlier counts
//      (refundRateLimit: that one entry, under the same row lock). A refund
//      that itself fails leaves that one count spent (fail closed).
//   8. ensureTryAccount(): created on first use; a drift → 503 (fail closed);
//      rows still in the OLD shape (the connector in « voice » mode) → 503
//      too, reported as the drift kind "try_rows_old_mode" (never migrated)
//   9. the mint (lib/live-test/mint.ts mintVoiceTryToken)               → 200
//
// The visitor key: HMAC-SHA256(HKDF-SHA256(AUTH_SECRET, info
// "tamara-voice-try-v1"), "ip:" + relayed IP), base64url: the same
// construction as lib/public-agent-test/handler.ts publicAgentTestKey /
// limiterKey, its own HKDF info. The raw IP is never stored nor logged.
//
// HOW LONG A VISITOR'S HASH IS KEPT. The ledgers are app_settings rows
// "rate_limit:<bucket>" = { "<hash>": [epoch ms, ...] } (lib/rate-limit-db-core.ts).
// decideRateLimit drops every entry older than the bucket's window from the
// WHOLE ledger, and consumeRateLimit writes that pruned ledger back on every
// attempt on the bucket (accepted or refused), whoever makes it. So a hash
// leaves voice_try_ip at the first attempt by ANYONE after its 24 h, and
// voice_try_active at the first attempt after its 75 s. With no later attempt
// it would stay; the daily purge step in the trial-cleanup cron
// (lib/voice-try/purge.ts) prunes these buckets to their windows, so a hash is
// kept at most VOICE_TRY_IP_HASH_MAX_HOURS (48 h) as long as that cron runs
// at least once a day.
//
// Admin events (admin class, lib/event-classes.ts), at most once per day per
// name (+ scope), no user id, NO IP, hash, user agent or body:
//   voice_try_off_requested  {}                         a relayed vox request while the switch is off
//   voice_try_cap_hit        { scope }                  a cap refused a try
//   voice_try_unavailable    { reason }                 reason: "limiter" | "account" | "signer" | "mint" | "send"
//   voice_try_account_drift  { tables }                 table names only ("users" | "agent_configs" | "connectors"),
//                                                       or ["try_rows_old_mode"]: the rows are the OLD seed's (« voice » mode)

import { createHmac, hkdfSync } from "node:crypto";

import type { LiveTestTokenResponse } from "@/lib/live-test/handler";
import type { RateLimitResult } from "@/lib/rate-limit-db-core";
import { isRelayed, relayedClientIp, resolveSite, siteHostMap, type SiteEnv } from "@/lib/site-resolve";
import { siteOrigin } from "@/lib/sites";
import type { EnsureTryAccountResult } from "@/lib/voice-try/account";
import {
  VOICE_TRY_ACTIVE_MARGIN_SECONDS,
  VOICE_TRY_BUCKETS,
  VOICE_TRY_DAILY_CAP_DEFAULT,
  VOICE_TRY_DAILY_CAP_MAX,
  VOICE_TRY_LOCALES,
  VOICE_TRY_MAX_SECONDS,
  VOICE_TRY_PLACE_SECONDS,
  VOICE_TRY_PLACES,
  VOICE_TRY_VISITOR_LIMIT,
  VOICE_TRY_VISITOR_WINDOW_HOURS,
  type VoiceTryError,
  type VoiceTryLocale,
  type VoiceTryScope,
} from "@/lib/voice-try/policy";
import { signStartPermit } from "@/lib/voice-try/start-permit";

/** The switch: ONE reader. "on" (any case) turns the route on; anything else = off. */
export function voiceTryEnabled(env: SiteEnv = process.env): boolean {
  return (env.VOICE_TRY ?? "").trim().toLowerCase() === "on";
}

/** VOICE_TRY_DAILY_CAP: a positive integer up to the max; anything else = the default. */
export function voiceTryDailyCap(env: SiteEnv = process.env): number {
  const raw = (env.VOICE_TRY_DAILY_CAP ?? "").trim();
  if (!/^[0-9]{1,6}$/.test(raw)) return VOICE_TRY_DAILY_CAP_DEFAULT;
  const n = Number(raw);
  return n >= 1 && n <= VOICE_TRY_DAILY_CAP_MAX ? n : VOICE_TRY_DAILY_CAP_DEFAULT;
}

export const VOICE_TRY_MAX_BODY_BYTES = 1024;
const HOUR_MS = 60 * 60 * 1000;
/** Bounds a per-visitor ledger's size only (entries of the window); the money ceiling is the global bucket. */
const LEDGER_BOUND = 10_000;
/** The global and places buckets' one account id. */
export const VOICE_TRY_GLOBAL_KEY = "all";

/** The limits, in the order they are consumed. The global one reads the env (VOICE_TRY_DAILY_CAP). */
export function voiceTryLimits(env: SiteEnv) {
  const cap = voiceTryDailyCap(env);
  const day = VOICE_TRY_VISITOR_WINDOW_HOURS * HOUR_MS;
  return {
    active: { bucket: VOICE_TRY_BUCKETS.active, windowMs: (VOICE_TRY_MAX_SECONDS + VOICE_TRY_ACTIVE_MARGIN_SECONDS) * 1000, perAccount: 1, global: LEDGER_BOUND },
    visitor: { bucket: VOICE_TRY_BUCKETS.visitor, windowMs: day, perAccount: VOICE_TRY_VISITOR_LIMIT, global: LEDGER_BOUND },
    places: { bucket: VOICE_TRY_BUCKETS.places, windowMs: VOICE_TRY_PLACE_SECONDS * 1000, perAccount: VOICE_TRY_PLACES, global: VOICE_TRY_PLACES },
    global: { bucket: VOICE_TRY_BUCKETS.global, windowMs: day, perAccount: cap, global: cap },
  } as const;
}

export interface VoiceTryConsumeArgs {
  bucket: string;
  accountId: string;
  windowMs: number;
  perAccount: number;
  global: number;
  withCount?: boolean;
  withAt?: boolean;
}

/** One accepted count to give back (refundRateLimit, lib/rate-limit-db.ts). */
export interface VoiceTryRefundArgs {
  bucket: string;
  accountId: string;
  at: number;
}

export type VoiceTryEvent =
  | { event: "voice_try_off_requested"; metadata: Record<string, never> }
  | { event: "voice_try_cap_hit"; metadata: { scope: VoiceTryScope | "places" } }
  | { event: "voice_try_unavailable"; metadata: { reason: "limiter" | "account" | "signer" | "mint" | "send" } }
  | { event: "voice_try_account_drift"; metadata: { tables: string[] } };

export interface VoiceTryDeps {
  env: SiteEnv;
  /** consumeRateLimit (lib/rate-limit-db.ts). */
  consume(args: VoiceTryConsumeArgs): Promise<RateLimitResult>;
  /** refundRateLimit (lib/rate-limit-db.ts): removes exactly that one recorded attempt. */
  refund(args: VoiceTryRefundArgs): Promise<unknown>;
  /** ensureTryAccount (lib/voice-try/account.ts). */
  ensureAccount(): Promise<EnsureTryAccountResult>;
  /** The LiveKit signer is configured. */
  configured(): boolean;
  /** mintVoiceTryToken (lib/live-test/mint.ts). */
  mint(input: { locale: VoiceTryLocale }): Promise<LiveTestTokenResponse>;
  /** An admin event, at most once a day per name (+ scope). Must never throw into the response. */
  report(e: VoiceTryEvent): Promise<void>;
}

const HASH_INFO = "tamara-voice-try-v1";
let keyCache: { secret: string; key: Buffer } | null = null;

/** The visitor hash's key: HKDF-SHA256(AUTH_SECRET), null when AUTH_SECRET is unset. */
export function voiceTryKey(env: SiteEnv): Buffer | null {
  const secret = env.AUTH_SECRET;
  if (!secret) return null;
  if (keyCache?.secret !== secret) {
    keyCache = { secret, key: Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), HASH_INFO, 32)) };
  }
  return keyCache.key;
}

/** The keyed hash stored in the ledgers instead of the IP. */
export function voiceTryVisitorKey(key: Buffer, ip: string): string {
  return createHmac("sha256", key).update(`ip:${ip}`, "utf8").digest("base64url");
}

const NO_STORE = { "cache-control": "no-store" };
export const empty = (status: number) => new Response(null, { status, headers: NO_STORE });
export const fail = (error: VoiceTryError, status: number, extra: Record<string, unknown> = {}, retryAfterSec?: number) =>
  Response.json(
    { error, ...extra },
    { status, headers: { ...NO_STORE, ...(retryAfterSec !== undefined ? { "Retry-After": String(Math.max(1, retryAfterSec)) } : {}) } },
  );

/** The body when it is a JSON object with exactly `key`, read by `parse`; else null. */
export async function readTryBody<T>(req: Request, key: string, parse: (v: Record<string, unknown>) => T | null): Promise<T | null> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > VOICE_TRY_MAX_BODY_BYTES) return null;
  let text: string;
  try {
    text = await req.text();
  } catch {
    return null;
  }
  if (Buffer.byteLength(text, "utf8") > VOICE_TRY_MAX_BODY_BYTES) return null;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const keys = Object.keys(v);
  if (keys.length !== 1 || keys[0] !== key) return null;
  return parse(v as Record<string, unknown>);
}

const readLocale = ({ locale }: Record<string, unknown>) =>
  typeof locale === "string" && (VOICE_TRY_LOCALES as readonly string[]).includes(locale) ? { locale: locale as VoiceTryLocale } : null;

/** Fire and forget: a report never changes the response. */
export const report = (deps: Pick<VoiceTryDeps, "report">, e: VoiceTryEvent) => {
  void Promise.resolve()
    .then(() => deps.report(e))
    .catch(() => undefined);
};

/** Gates 1 to 4, shared by both steps: the hash key and the visitor's relayed IP, or the refusal. */
export function voxTryGate(req: Request, env: SiteEnv): { ok: true; key: Buffer; ip: string } | { ok: false; response: Response } {
  const no = (status: number) => ({ ok: false, response: empty(status) }) as const;
  // The switch, then RELAY ONLY, vox only.
  if (!voiceTryEnabled(env) || !isRelayed(req.headers, env) || resolveSite(req.headers, env).site !== "vox") return no(404);
  // Same origin: the vox site's own, exactly.
  const voxOrigin = siteOrigin("vox", siteHostMap(env));
  const origin = req.headers.get("origin");
  if (!voxOrigin || !origin || origin !== voxOrigin) return no(403);
  // A keyed hash of the RELAYED client IP; never a visitor header.
  const key = voiceTryKey(env);
  const ip = relayedClientIp(req.headers, env);
  return key && ip ? { ok: true, key, ip } : no(404);
}

export async function handleVoiceTry(req: Request, deps: VoiceTryDeps): Promise<Response> {
  const { env } = deps;
  if (!voiceTryEnabled(env)) {
    // Counted only for a real vox page (the relay pair), never for a stray request.
    if (isRelayed(req.headers, env) && resolveSite(req.headers, env).site === "vox") report(deps, { event: "voice_try_off_requested", metadata: {} });
    return empty(404);
  }

  const gate = voxTryGate(req, env);
  if (!gate.ok) return gate.response;
  const { key, ip } = gate;

  const body = await readTryBody(req, "locale", readLocale);
  if (!body) return fail("invalid_body", 400);

  if (!deps.configured()) {
    report(deps, { event: "voice_try_unavailable", metadata: { reason: "signer" } });
    return fail("unavailable", 503);
  }

  const visitor = voiceTryVisitorKey(key, ip);
  const limits = voiceTryLimits(env);
  // Every accepted count so far: given back EXACTLY (refund) unless a session is minted.
  const spent: VoiceTryRefundArgs[] = [];
  const refundAll = async () => {
    for (const r of spent.splice(0).reverse()) {
      // Best effort: a refund that fails leaves that one count spent (never more).
      await deps.refund(r).catch(() => undefined);
    }
  };
  const take = async (limit: Omit<VoiceTryConsumeArgs, "accountId">, accountId: string, withCount = false) => {
    const r = await deps.consume({ ...limit, accountId, withAt: true, ...(withCount ? { withCount: true } : {}) });
    if (r.ok) {
      // `at` is asked for (withAt): its absence would be a limiter bug → fail closed.
      if (typeof r.at !== "number") throw new Error("voice-try: no recorded attempt");
      spent.push({ bucket: limit.bucket, accountId, at: r.at });
    }
    return r;
  };
  let remaining: number;
  try {
    // 1. global: refused → nothing else is written.
    const global = await take(limits.global, VOICE_TRY_GLOBAL_KEY);
    if (!global.ok) {
      report(deps, { event: "voice_try_cap_hit", metadata: { scope: "global" } });
      return fail("try_rate_limited", 429, { scope: "global" }, global.retryAfterSec);
    }
    // 2. active: refused → the global count given back, no visitor entry.
    const active = await take(limits.active, visitor);
    if (!active.ok) {
      await refundAll();
      const scope: VoiceTryScope = active.scope === "account" ? "active" : "global";
      report(deps, { event: "voice_try_cap_hit", metadata: { scope } });
      return fail("try_rate_limited", 429, { scope }, active.retryAfterSec);
    }
    // 3. per visitor: refused → the global and active counts given back.
    const perVisitor = await take(limits.visitor, visitor, true);
    if (!perVisitor.ok) {
      await refundAll();
      report(deps, { event: "voice_try_cap_hit", metadata: { scope: perVisitor.scope === "account" ? "visitor" : "global" } });
      return perVisitor.scope === "account"
        ? fail("try_rate_limited", 429, { scope: "visitor", remaining: 0 }, perVisitor.retryAfterSec)
        : fail("try_rate_limited", 429, { scope: "global" }, perVisitor.retryAfterSec);
    }
    // `used` is asked for (withCount): its absence would be a limiter bug → fail closed.
    if (typeof perVisitor.used !== "number") throw new Error("voice-try: no visitor count");
    remaining = Math.max(0, VOICE_TRY_VISITOR_LIMIT - perVisitor.used);
    // 4. places: all taken → every count given back; "global" is the page's « full for now ».
    const place = await take(limits.places, VOICE_TRY_GLOBAL_KEY);
    if (!place.ok) {
      await refundAll();
      report(deps, { event: "voice_try_cap_hit", metadata: { scope: "places" } });
      return fail("try_rate_limited", 429, { scope: "global" }, place.retryAfterSec);
    }
  } catch {
    await refundAll();
    report(deps, { event: "voice_try_unavailable", metadata: { reason: "limiter" } });
    return fail("unavailable", 503);
  }

  let ensured: EnsureTryAccountResult;
  try {
    ensured = await deps.ensureAccount();
  } catch {
    await refundAll();
    report(deps, { event: "voice_try_unavailable", metadata: { reason: "account" } });
    return fail("unavailable", 503);
  }
  if (!ensured.ok) {
    await refundAll();
    report(deps, { event: "voice_try_account_drift", metadata: { tables: [...ensured.drift] } });
    return fail("unavailable", 503);
  }

  let minted: LiveTestTokenResponse;
  try {
    minted = await deps.mint({ locale: body.locale });
  } catch {
    await refundAll();
    report(deps, { event: "voice_try_unavailable", metadata: { reason: "mint" } });
    return fail("unavailable", 503);
  }
  // Rebuilt field by field: nothing else reaches the response.
  return Response.json(
    { url: minted.url, token: minted.token, roomName: minted.roomName, identity: minted.identity, maxSeconds: VOICE_TRY_MAX_SECONDS, remaining, start: signStartPermit(key, minted.roomName, Date.now()) },
    { headers: NO_STORE },
  );
}
