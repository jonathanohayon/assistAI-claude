// GET /api/health/db: "is the web up AND can it reach its database?", for an
// EXTERNAL uptime check. NOT the Railway healthcheck (that stays /api/health,
// which never touches the database: a DB blip must not fail a release).
//
// It answers on every host on purpose (the main site AND vox's: one service,
// one database, /api/* outside the proxy matcher): an outside check may probe
// vox's host. Do not "fix" that.
//
// Unauthenticated, read-only (`select 1`), no data in the answer: 200 { ok: true }
// or 503 { ok: false }. Timeout, shared in-flight ping and a short result reuse
// live in lib/health-db.ts.

import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";

import { db } from "@/lib/db";
import { makeHealthDbCheck } from "@/lib/health-db";

export const dynamic = "force-dynamic";

const check = makeHealthDbCheck({ ping: () => db.execute(sql`select 1`), now: () => Date.now() });

export async function GET() {
  const ok = await check();
  return NextResponse.json({ ok }, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
