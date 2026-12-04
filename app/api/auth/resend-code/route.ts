import { NextRequest, NextResponse } from "next/server";

import { resendDeps } from "@/lib/verification-limits/deps";
import { handleResendCode } from "@/lib/verification-limits/resend";

// POST /api/auth/resend-code
// Body: { email }. No session; the site is the request's, never the body.
//
// ALWAYS 200 { ok: true } (a code goes out only to an unverified account of
// this site, within the daily cap of 5 codes issued per address), except
// 429 { ok: false, error: "rate_limited" } on a per-IP flood. See
// lib/verification-limits/resend.ts.
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const r = await handleResendCode({ body, headers: req.headers }, resendDeps);
  return NextResponse.json(r.body, {
    status: r.status,
    headers: r.retryAfterSec ? { "Retry-After": String(r.retryAfterSec) } : undefined,
  });
}
