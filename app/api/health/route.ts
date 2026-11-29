// GET /api/health: the Railway healthcheck.
//
// Railway switches traffic to a new deploy only once this answers 200, so a
// deploy whose boot fails (e.g. migrate.mjs exits before `next start`) never
// replaces the serving one. It must therefore prove ONE thing: this server
// is up and listening.
//
// Deliberately trivial: no database, no auth, no secrets, no imports beyond
// next/server (pinned by scripts/tests/health-route.test.ts). A DB check here
// would turn a database blip into a failed release or a restart loop.

import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json({ ok: true }, { status: 200, headers: { "Cache-Control": "no-store" } });
}
