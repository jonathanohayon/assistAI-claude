import { NextRequest, NextResponse } from "next/server";

import { verifyDeps } from "@/lib/verification-limits/deps";
import { handleVerifyCode } from "@/lib/verification-limits/verify";

// POST /api/auth/verify-code
// Body: { email, code }. No session needed; the site is the request's
// (currentSite), never the body.
//
// 200 { ok: true } + the session cookie: the right code of the UNVERIFIED
// account it was issued for (marked verified, then signed in through a
// one-time server-side token, lib/auth/signup-session.ts). Every other
// outcome: 400 { ok: false, error: "invalid_code" }. 429 rate_limited only
// for the per-IP / per-address / hourly limits. See
// lib/verification-limits/verify.ts.
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const r = await handleVerifyCode({ body, headers: req.headers }, verifyDeps);
  return NextResponse.json(r.body, {
    status: r.status,
    headers: r.retryAfterSec ? { "Retry-After": String(r.retryAfterSec) } : undefined,
  });
}
