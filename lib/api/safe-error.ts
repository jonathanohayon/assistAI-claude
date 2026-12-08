// Safe errors on the wire (W1). SERVER-ONLY (it logs and writes events).
//
// A tenant-facing route that catches an exception or reads an upstream error
// body sends ONLY a fixed code (lib/safe-error-codes.ts) in `{ error: <code> }`:
// never the raw text, never a message built from it. The raw text goes, scrubbed,
// to the server log and to ONE admin-only event (SAFE_ERROR_DETAIL_EVENT, listed
// in lib/engine-visibility.ts ADMIN_ONLY_EVENTS, so a tenant's event read never
// returns it). The screen shows OUR localized sentence for the code.
//
// Behavioural proof: scripts/tests/wire-words.test.ts drives the real route
// handlers through their error paths and checks the bytes on the wire.

import { NextResponse } from "next/server";

import { logEvent, type LogSource } from "@/lib/logger";
import type { SafeErrorCode } from "@/lib/safe-error-codes";

/** The admin-only event that carries the scrubbed detail. */
export const SAFE_ERROR_DETAIL_EVENT = "safe_error_detail";

/** Longest detail kept in the log / event (characters). */
export const SCRUB_MAX_CHARS = 500;

/**
 * Conservative scrub for the LOG and the admin event (never for the wire:
 * the wire gets the code only). Removes bearer tokens, sk-… keys, long
 * hex / base64 tokens, e-mail addresses and phone numbers, then caps the length.
 *
 * ONE local function on purpose: when the shared scrub helper lands on main
 * (tamaraHenry's scan-hints PR), this body becomes a call to it.
 */
export function scrubForLog(text: string): string {
  let s = String(text);
  s = s.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 [redacted]");
  s = s.replace(/\b(?:sk|pk|rk|xai|AC|SK)[-_][A-Za-z0-9_-]{8,}/g, "[key]");
  s = s.replace(/\bsk-[A-Za-z0-9_-]{8,}/g, "[key]");
  s = s.replace(/\b[a-f0-9]{24,}\b/gi, "[hex]");
  s = s.replace(/[A-Za-z0-9+/_-]{32,}={0,2}/g, "[token]");
  s = s.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[email]");
  s = s.replace(/\+?\d[\d\s().-]{6,}\d/g, "[phone]");
  if (s.length > SCRUB_MAX_CHARS) s = `${s.slice(0, SCRUB_MAX_CHARS)}…`;
  return s;
}

/** The text of whatever was thrown (or an upstream body passed as a string). */
export function errorText(error: unknown): string {
  if (error instanceof Error) {
    const cause = (error as { cause?: unknown }).cause;
    const causeText = cause instanceof Error ? ` (cause: ${cause.message})` : "";
    return `${error.message}${causeText}`;
  }
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error) ?? String(error);
  } catch {
    return String(error);
  }
}

export type SafeErrorDetail = {
  /** The fixed code the route sends. */
  code: SafeErrorCode;
  /** Where it happened, e.g. "onboarding/search" (no user data). */
  route: string;
  /** What was caught, or the upstream body. Only its scrubbed text is kept. */
  error: unknown;
  /** The account the failure belongs to (its admin view shows the event). */
  userId?: string | null;
  source?: LogSource;
};

/**
 * Records the detail: scrubbed server log + the admin-only event. Never
 * throws (a logging failure must not change the response).
 */
export async function recordSafeErrorDetail(d: SafeErrorDetail): Promise<void> {
  let detail = "";
  try {
    detail = scrubForLog(errorText(d.error));
    console.error(`[safe-error] ${d.route} → ${d.code}: ${detail}`);
  } catch {
    /* never fail the request */
  }
  try {
    await logEvent({
      source: d.source ?? "web",
      event: SAFE_ERROR_DETAIL_EVENT,
      message: `${d.route}: ${d.code} — ${detail}`,
      level: "error",
      userId: d.userId ?? null,
      metadata: { code: d.code, route: d.route, detail },
    });
  } catch {
    /* logEvent is best-effort already; belt and braces */
  }
}

/**
 * The wire response for a caught failure: `{ error: <code> }` with `status`,
 * after recording the detail (recordSafeErrorDetail).
 */
export async function safeErrorResponse(d: SafeErrorDetail & { status?: number }): Promise<NextResponse> {
  await recordSafeErrorDetail(d);
  return NextResponse.json({ error: d.code }, { status: d.status ?? 500 });
}
