import { NextRequest, NextResponse } from "next/server";

import { resetRequestDeps } from "@/lib/password-reset/deps";
import { handleResetRequest } from "@/lib/password-reset/request";
import { clientIp } from "@/lib/rate-limit";

// SITE7: POST /api/auth/password-reset/request  body { email }
//
// Public. The same 200 { ok: true } whether or not an account exists; the
// link goes only to an account of THIS site (the request's host), on that
// site's origin, from that site's sender. 400 invalid_email · 429
// rate_limited (+ Retry-After). See lib/password-reset/request.ts.
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const r = await handleResetRequest(body, clientIp(req.headers), resetRequestDeps);
  return NextResponse.json(r.body, {
    status: r.status,
    headers: r.retryAfterSec ? { "Retry-After": String(r.retryAfterSec) } : undefined,
  });
}
