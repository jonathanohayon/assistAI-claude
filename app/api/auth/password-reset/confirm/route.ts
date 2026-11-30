import { NextRequest, NextResponse } from "next/server";

import { handleResetConfirm } from "@/lib/password-reset/confirm";
import { resetConfirmDeps } from "@/lib/password-reset/deps";
import { clientIp } from "@/lib/rate-limit";

// SITE7: POST /api/auth/password-reset/confirm  body { token, newPassword }
//
// Public. 200 { ok: true, signInRequired: true } · 400 too_short · 400
// invalid_token (one generic error: malformed / unknown / expired / used /
// another site's account) · 429 rate_limited (+ Retry-After). Single-use;
// every session issued before ends (#461). The caller is NOT signed in.
// See lib/password-reset/confirm.ts.
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const r = await handleResetConfirm(body, clientIp(req.headers), resetConfirmDeps);
  return NextResponse.json(r.body, {
    status: r.status,
    headers: r.retryAfterSec ? { "Retry-After": String(r.retryAfterSec) } : undefined,
  });
}
