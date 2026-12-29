// What every route of the internal call-centres API goes through
// (app/api/internal/call-centres/v1). Server to server only.
//
// callCentresRoute, in this order:
//   1. x-cc-secret matches CALL_CENTRES_API_SECRET, or
//      CALL_CENTRES_API_SECRET_NEXT while the secret is being changed. Any
//      failure is the same empty 404, and nothing has been read yet. A value
//      under MIN_SECRET_LENGTH counts as not set; without a current secret
//      the whole API is off, whatever the next one says;
//   2. the site is open, else 503;
//   3. the handler; anything it throws is a 503.
// Then, as a route needs them: visitorHeaders and readJsonObject here,
// requireAccount in ./account.ts.

import { isIP } from "node:net";

import type { NextRequest, NextResponse } from "next/server";

import { safeEqual } from "@/lib/api/auth-guards";
import { siteOpen } from "@/lib/sites-live";

import { invalidRequest, notFound, unavailable } from "./answers";
import { CALL_CENTRES_SITE } from "./site";

const MIN_SECRET_LENGTH = 32;
/** The largest request body read, in bytes. */
export const MAX_BODY_BYTES = 8 * 1024;

const secretFrom = (value: string | undefined) => (value && value.length >= MIN_SECRET_LENGTH ? value : null);

function callerKnown(sent: string | null): boolean {
  const current = secretFrom(process.env.CALL_CENTRES_API_SECRET);
  if (!current || !sent) return false;
  const next = secretFrom(process.env.CALL_CENTRES_API_SECRET_NEXT);
  const isCurrent = safeEqual(sent, current);
  const isNext = next !== null && safeEqual(sent, next);
  return isCurrent || isNext;
}

/** The kind of an error, never its text: a query error carries the query's values. */
function errorKind(e: unknown): string {
  const cause = e instanceof Error ? (e.cause ?? e) : e;
  const code = (cause as { code?: unknown } | null | undefined)?.code;
  if (typeof code === "string" && /^[A-Z0-9_]{1,40}$/.test(code)) return code;
  return e instanceof Error ? e.constructor.name : typeof e;
}

export function callCentresRoute(handler: (req: NextRequest) => Promise<NextResponse>) {
  return async (req: NextRequest): Promise<NextResponse> => {
    if (!callerKnown(req.headers.get("x-cc-secret"))) return notFound();
    if (!siteOpen(CALL_CENTRES_SITE)) return unavailable();
    try {
      return await handler(req);
    } catch (e) {
      console.error("[call-centres-api] unavailable:", errorKind(e));
      return unavailable();
    }
  };
}

/**
 * The headers handed to a shared handler: a new set holding only x-real-ip,
 * the visitor's address given by the caller (the limits per IP count on it).
 * Missing or not one IP address: 400, so visitors never share a counter.
 */
export function visitorHeaders(req: NextRequest): { ok: true; handed: Headers } | { ok: false; response: NextResponse } {
  const ip = req.headers.get("x-cc-visitor-ip") ?? "";
  if (isIP(ip) === 0) return { ok: false, response: invalidRequest() };
  return { ok: true, handed: new Headers({ "x-real-ip": ip }) };
}

/** The request's JSON object, or 400. Reading stops at `maxBytes`, whatever length was announced. */
export async function readJsonObject(
  req: NextRequest,
  maxBytes = MAX_BODY_BYTES,
): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; response: NextResponse }> {
  const refused = () => ({ ok: false as const, response: invalidRequest() });
  const reader = req.body?.getReader();
  if (!reader) return refused();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return refused();
      }
      chunks.push(value);
    }
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return refused();
    return { ok: true, body: parsed as Record<string, unknown> };
  } catch {
    return refused();
  }
}
