// SERVER-ONLY. POST /api/session?dry=1: the post-deploy smoke's probe
// (scripts/smoke/landing-demo.mjs). Unauthenticated. It answers the model a
// real demo session would run on, as the route derives it, and nothing else:
// it never mints a provider key and never calls a provider. It takes no slot
// of the real demo limit (DEMO_SESSION_BUCKET): it has its own small per-IP
// bucket in the same shared DB limiter (lib/rate-limit-db.ts), fail-closed.
// The route dispatches here before reading the body or the session, so no
// request naming `dry` can reach the mint. Covered by
// scripts/tests/session-dry-run.test.ts.

import { NextResponse } from "next/server";

import type { RateLimitResult } from "@/lib/rate-limit-db-core";
import { clientIp } from "@/lib/rate-limit";
import { limiterKey } from "@/lib/verification-limits/policy";

export const SESSION_DRY_BUCKET = "demo_session_dry";
export const SESSION_DRY_WINDOW_MS = 10 * 60_000;
export const SESSION_DRY_PER_IP = 10;
export const SESSION_DRY_GLOBAL = 100;

/** Any `dry` query parameter, whatever its value, takes the dry path. */
export function isSessionDryRun(url: string): boolean {
  return new URL(url).searchParams.has("dry");
}

export interface SessionDryRunDeps {
  consumeRateLimit: (opts: {
    bucket: string;
    accountId: string;
    windowMs: number;
    perAccount: number;
    global: number;
  }) => Promise<RateLimitResult>;
  /** The model a real demo session would run on (route.ts sessionModel). */
  demoModel: () => Promise<string>;
}

const REFUSED = { ok: false, error: "rate_limited" } as const;

/** The dry answer: exactly { ok, model } on success; a refusal never names a model. */
export async function sessionDryRun(headers: Headers, deps: SessionDryRunDeps): Promise<NextResponse> {
  let rl: RateLimitResult;
  try {
    rl = await deps.consumeRateLimit({
      bucket: SESSION_DRY_BUCKET,
      accountId: limiterKey(clientIp(headers)),
      windowMs: SESSION_DRY_WINDOW_MS,
      perAccount: SESSION_DRY_PER_IP,
      global: SESSION_DRY_GLOBAL,
    });
  } catch (e) {
    console.error("[session] dry-run rate limiter unavailable", e);
    return NextResponse.json(REFUSED, { status: 429 });
  }
  if (!rl.ok) {
    return NextResponse.json(REFUSED, { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } });
  }
  let model: string;
  try {
    model = await deps.demoModel();
  } catch (e) {
    console.error("[session] dry-run model unavailable", e);
    return NextResponse.json({ ok: false, error: "unavailable" }, { status: 503 });
  }
  return NextResponse.json({ ok: true, model });
}
