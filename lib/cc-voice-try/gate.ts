// The gates both routes share, their answers and their keys. SERVER-ONLY, pure.
import { createHash, createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

import { CC_TRY_SECRET_MIN, ccVoiceTryEnabled, type CcTryScope } from "@/lib/cc-voice-try/policy";
import type { RateLimitResult } from "@/lib/rate-limit-db-core";

export type CcTryEnv = Record<string, string | undefined>;

export type CcTryUnavailableReason = "config" | "limiter" | "mint" | "room" | "send" | "close";
export type CcTryReport =
  | { event: "cc_voice_try_off_requested"; metadata: Record<string, never> }
  | { event: "cc_voice_try_cap_hit"; metadata: { scope: CcTryScope } }
  | { event: "cc_voice_try_unavailable"; metadata: { reason: CcTryUnavailableReason } };

export interface CcTryConsumeArgs {
  bucket: string;
  accountId: string;
  windowMs: number;
  perAccount: number;
  global: number;
  withCount?: boolean;
  withAt?: boolean;
}

/** What both steps need. The route wires the real ones (deps.ts); tests inject fakes. */
export interface CcTryDeps {
  env: CcTryEnv;
  now(): number;
  /** consumeRateLimit (lib/rate-limit-db.ts). */
  consume(args: CcTryConsumeArgs): Promise<RateLimitResult>;
  /** refundRateLimit (lib/rate-limit-db.ts): removes exactly that one recorded attempt. */
  refund(args: { bucket: string; accountId: string; at: number }): Promise<unknown>;
  /** The voice server's settings are present. */
  configured(): boolean;
  /** An admin event, at most once a day per name and scope. */
  report(e: CcTryReport): Promise<void>;
}

const NO_STORE = { "cache-control": "no-store" };
export const empty = (status: number) => new Response(null, { status, headers: NO_STORE });
export type CcTryError = "invalid_body" | "voice_not_available" | "not_joined" | "expired" | "unavailable";
export const fail = (error: CcTryError, status: number) => Response.json({ error }, { status, headers: NO_STORE });
export const limited = (scope: CcTryScope, retryAfterSec: number) =>
  Response.json({ error: "try_rate_limited", scope }, { status: 429, headers: { ...NO_STORE, "Retry-After": String(Math.max(1, retryAfterSec)) } });
export const ok = (body: unknown) => Response.json(body, { headers: NO_STORE });

/** Fire and forget: a report never changes the answer. */
export const report = (deps: Pick<CcTryDeps, "report">, e: CcTryReport) => {
  void Promise.resolve()
    .then(() => deps.report(e))
    .catch(() => undefined);
};
export const unavailable = (deps: Pick<CcTryDeps, "report">, reason: CcTryUnavailableReason) => {
  report(deps, { event: "cc_voice_try_unavailable", metadata: { reason } });
  return fail("unavailable", 503);
};

/** Constant-time equality, whatever the lengths. */
function sameSecret(a: string, b: string): boolean {
  const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();
  return timingSafeEqual(digest(a), digest(b));
}

/** The caller holds CC_VOICE_TRY_SECRET (unset or too short = nobody does). */
function secretMatches(req: Request, env: CcTryEnv): boolean {
  const expected = env.CC_VOICE_TRY_SECRET ?? "";
  return expected.length >= CC_TRY_SECRET_MIN && sameSecret(req.headers.get("x-cc-voice-try-secret") ?? "", expected);
}

/** The switch, the secret, the visitor's address: that address, or the empty 404. */
export function ccTryGate(req: Request, deps: Pick<CcTryDeps, "env" | "report">): { ok: true; ip: string } | { ok: false; response: Response } {
  const no = { ok: false, response: empty(404) } as const;
  if (!ccVoiceTryEnabled(deps.env)) {
    if (secretMatches(req, deps.env)) report(deps, { event: "cc_voice_try_off_requested", metadata: {} });
    return no;
  }
  if (!secretMatches(req, deps.env)) return no;
  const ip = req.headers.get("x-cc-visitor-ip") ?? "";
  return isIP(ip) ? { ok: true, ip } : no;
}

const MAX_BODY_BYTES = 1024;

/** The body when it is a JSON object of exactly these text fields (at most 1 KB), else null. */
export async function readFields<K extends string>(req: Request, keys: readonly K[]): Promise<Record<K, string> | null> {
  if (Number(req.headers.get("content-length") ?? "0") > MAX_BODY_BYTES) return null;
  try {
    const text = await req.text();
    if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) return null;
    const v: unknown = JSON.parse(text);
    if (!v || typeof v !== "object" || Array.isArray(v)) return null;
    const fields = v as Record<string, unknown>;
    if (Object.keys(fields).length !== keys.length || !keys.every((k) => Object.hasOwn(fields, k) && typeof fields[k] === "string")) return null;
    return fields as Record<K, string>;
  } catch {
    return null;
  }
}

const derive = (env: CcTryEnv, info: string): Buffer | null =>
  env.AUTH_SECRET ? Buffer.from(hkdfSync("sha256", env.AUTH_SECRET, Buffer.alloc(0), info, 32)) : null;

/** The two keys, HKDF-SHA256 of AUTH_SECRET; null when it is unset. */
export function ccTryKeys(env: CcTryEnv): { visitor: Buffer; start: Buffer } | null {
  const visitor = derive(env, "tamara-cc-voice-try-visitor-v1");
  const start = derive(env, "tamara-cc-voice-try-start-v1");
  return visitor && start ? { visitor, start } : null;
}

/** What counts as one visitor: an IPv4 address (also written as IPv6, ::ffff:a.b.c.d), else the IPv6 /64. */
export function visitorNetwork(ip: string): string {
  if (isIP(ip) !== 6) return ip;
  // The URL parser writes every IPv6 address one way: hex groups, "::" at most once.
  const [head, tail] = new URL(`http://[${ip.split("%")[0]}]`).hostname.slice(1, -1).split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
  if (groups.slice(0, 6).join(":") === "0:0:0:0:0:ffff") {
    return groups.slice(6).flatMap((g) => [parseInt(g, 16) >> 8, parseInt(g, 16) & 255]).join(".");
  }
  return `${groups.slice(0, 4).join(":")}::/64`;
}

/** The keyed hash kept in the ledgers instead of the address. */
export const visitorKey = (key: Buffer, ip: string): string => createHmac("sha256", key).update(`ip:${visitorNetwork(ip)}`, "utf8").digest("base64url");
