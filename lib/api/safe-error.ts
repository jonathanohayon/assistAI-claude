// Safe errors on the wire (W1). SERVER-ONLY (it logs and writes events).
//
// A tenant-facing route that catches an exception or reads an upstream error
// body sends ONLY a fixed code (lib/safe-error-codes.ts) in `{ error: <code> }`:
// never the raw text, never a message built from it. The raw text goes, scrubbed,
// to the server log and to ONE admin-only event (SAFE_ERROR_DETAIL_EVENT, listed
// "admin" in lib/event-classes.ts, so a tenant's event read never
// returns it). The screen shows OUR localized sentence for the code.
//
// Behavioural proof: scripts/tests/wire-words.test.ts drives the real route
// handlers through their error paths and checks the bytes on the wire.

import { NextResponse } from "next/server";

import { logEvent, type LogSource } from "@/lib/logger";
import { maskPii } from "@/lib/pii-mask";
import { scrubbedExcerpt } from "@/lib/security/scrub-secrets";
import type { WireErrorCode } from "@/lib/safe-error-codes";

/** The admin-only event that carries the scrubbed detail. */
export const SAFE_ERROR_DETAIL_EVENT = "safe_error_detail";

/** Longest detail kept in the log / event (characters). */
export const DETAIL_MAX_CHARS = 500;

/**
 * The detail as it may be LOGGED (never sent on the wire): the codebase's one
 * secret scrub (lib/security/scrub-secrets.ts: keys, tokens, Bearer /
 * Authorization, JWTs, long runs) as a one-line excerpt capped at
 * DETAIL_MAX_CHARS, after the PII mask (lib/pii-mask.ts: e-mail addresses,
 * phone numbers), which scrubSecrets does not do and the console.error line
 * needs (the event row also gets logEvent's own PII scrub).
 */
export function detailForLog(text: string): string {
  return scrubbedExcerpt(maskPii(text), DETAIL_MAX_CHARS);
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
  code: WireErrorCode;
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
    detail = detailForLog(errorText(d.error));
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

/**
 * The worker's request: the internal secret, the SAME test as lib/google.ts
 * requireAgentCaller / resolveAgentCallerGoogle (a configured INTERNAL_SECRET,
 * equal to the x-internal-secret header).
 */
export function isInternalSecretCaller(req: { headers: Headers }): boolean {
  const expected = process.env.INTERNAL_SECRET;
  return Boolean(expected) && req.headers.get("x-internal-secret") === expected;
}

/**
 * A caught failure on an agent route that both the worker (internal secret)
 * and a tenant session reach (calendar/*, sheets/contact). The worker keeps
 * TODAY'S body byte-identical (`workerBody`, call-path behaviour: its tool
 * code reads these bodies; pinned by scripts/tests/agent-routes-worker-bytes.test.ts);
 * a tenant session gets the fixed code (safeErrorResponse).
 */
export async function agentRouteErrorResponse(
  req: { headers: Headers },
  workerBody: unknown,
  d: SafeErrorDetail & { status: number },
): Promise<NextResponse> {
  if (isInternalSecretCaller(req)) return NextResponse.json(workerBody, { status: d.status });
  return safeErrorResponse(d);
}
