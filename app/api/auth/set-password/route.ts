import { NextRequest, NextResponse } from "next/server";

import { setPasswordDeps } from "@/lib/verification-limits/deps";
import { handleSetPassword } from "@/lib/verification-limits/set-password";

// POST /api/auth/set-password
// Body: { setup, password, timeZone? } (timeZone: the browser's IANA zone,
// stored on a VOX account only; invalid → NULL, never a refusal). No session needed; the site is the request's,
// never the body. The sign-up's password step: 200 { ok: true, next } + the
// session cookie | 400 too_short | 400 invalid_setup | 429 rate_limited.
// See lib/verification-limits/set-password.ts.
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const r = await handleSetPassword({ body, headers: req.headers }, setPasswordDeps);
  return NextResponse.json(r.body, {
    status: r.status,
    headers: r.retryAfterSec ? { "Retry-After": String(r.retryAfterSec) } : undefined,
  });
}
