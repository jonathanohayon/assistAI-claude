// The owner's WhatsApp number on REAL rows (a THROWAWAY Postgres), through the
// real routes: PUT / GET /api/dashboard/config, PUT / GET
// /api/admin/configs/[userId], POST /api/admin/internal-set-whatsapp. Which
// numbers are accepted, one by one: scripts/tests/owner-whatsapp.test.ts.
// PROVOKED DB STATE (written by SQL): a stored "+0…" number.
// Plain `npm test` skips it. Run it with:  bash scripts/owner-whatsapp-db.sh
// Only a 127.0.0.1/localhost URL; mock data only.
import assert from "node:assert/strict";

const url = process.env.OWNER_WHATSAPP_DB_TEST_URL;
if (!url) {
  console.log("skip: owner WhatsApp DB part (no OWNER_WHATSAPP_DB_TEST_URL — see scripts/owner-whatsapp-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE_CLIENT)|OPENAI|REALTIME_API_KEY|EMAIL_FROM/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
process.env.DATABASE_URL = url;
const SECRET = "mock-internal-secret";
process.env.INTERNAL_SECRET = SECRET;
globalThis.fetch = (async () => {
  throw new Error("test: no network");
}) as typeof fetch;

const g = globalThis as { __campgateSession?: { user: { id: string; email?: string } } | null };
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const WRONG = "+0500000123";
const RIGHT = "+972500000123";

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const dash = await import("../../app/api/dashboard/config/route");
  const admin = await import("../../app/api/admin/configs/[userId]/route");
  const internal = await import("../../app/api/admin/internal-set-whatsapp/route");

  let n = 0;
  const seed = async (o: { role?: string; timeZone?: string; own?: string; stored?: string } = {}) => {
    const uid = id(0xe100 + n++);
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified, locale, time_zone)
      VALUES (${uid}, ${`${uid.slice(-4)}@owner-whatsapp.example.test`}, 'x', ${o.role ?? "user"}, true, 'en', ${o.timeZone ?? null})`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, agent_name, voice, primary_language, owner_whatsapp)
      VALUES (${uid}, 'Mock instructions.', 'Hello.', 'Mock', 'cedar', 'en', ${o.stored ?? ""})`);
    if (o.own) await db.execute(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${uid}, ${o.own})`);
    return uid;
  };
  const row = async (uid: string) => {
    const r = (await db.execute(sql`SELECT owner_whatsapp AS wa, agent_name AS name FROM agent_configs WHERE user_id = ${uid}`)) as unknown;
    return ((Array.isArray(r) ? r : (r as { rows: unknown[] }).rows) as { wa: string; name: string }[])[0];
  };
  const as = async (uid: string, run: () => Promise<Response>) => {
    g.__campgateSession = { user: { id: uid, email: `${uid.slice(-4)}@owner-whatsapp.example.test` } };
    try {
      const res = await run();
      return { status: res.status, body: await res.json() };
    } finally {
      g.__campgateSession = null;
    }
  };
  const req = (path: string, method: string, body?: unknown, headers: Record<string, string> = {}) =>
    new NextRequest(`http://localhost${path}`, { method, headers: { "content-type": "application/json", ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });

  const ADMIN = await seed({ role: "admin" });
  const ctx = (userId: string) => ({ params: Promise.resolve({ userId }) });
  const ROUTES = {
    dashboard: (uid: string, body: object) => as(uid, () => dash.PUT(req("/api/dashboard/config", "PUT", body))),
    admin: (uid: string, body: object) => as(ADMIN, () => admin.PUT(req(`/api/admin/configs/${uid}`, "PUT", body), ctx(uid))),
    internal: (uid: string, body: object) => as(ADMIN, () => internal.POST(req("/api/admin/internal-set-whatsapp", "POST", { userId: uid, ...body }, { "x-internal-secret": SECRET }))),
  };
  const REFUSED = { status: 400, body: { error: "invalid_owner_whatsapp" } };

  for (const [name, put] of Object.entries(ROUTES)) {
    // The rule comes from the account being edited, not from the person editing.
    const israeli = await seed();
    const saved = await put(israeli, { ownerWhatsapp: "050-000-0123" });
    assert.equal(saved.status, 200, `${name}: ${JSON.stringify(saved.body)}`);
    assert.equal(saved.body.ownerWhatsapp, RIGHT, `${name}: the answer gives the number as stored`);
    assert.equal((await row(israeli)).wa, RIGHT, name);

    for (const elsewhere of [await seed({ timeZone: "Europe/Paris", stored: RIGHT }), await seed({ own: `+3310000001${n % 10}`, stored: RIGHT })]) {
      assert.deepEqual(await put(elsewhere, { ownerWhatsapp: "0600000012" }), REFUSED, name);
      assert.equal((await row(elsewhere)).wa, RIGHT, `${name}: a refusal writes nothing`);
      assert.equal((await put(elsewhere, { ownerWhatsapp: "+33 6 00 00 00 12" })).status, 200);
      assert.equal((await row(elsewhere)).wa, "+33600000012", name);
    }
  }

  for (const name of ["dashboard", "admin"] as const) {
    const put = ROUTES[name];
    const get = (uid: string) =>
      name === "dashboard"
        ? as(uid, () => dash.GET(req("/api/dashboard/config", "GET"))).then((r) => r.body.ownerWhatsappInvalid)
        : as(ADMIN, () => admin.GET(req(`/api/admin/configs/${uid}`, "GET"), ctx(uid))).then((r) => r.body.config.ownerWhatsappInvalid);
    const uid = await seed({ stored: WRONG });
    assert.equal(await get(uid), true, `${name}: reported`);

    // The page sends the stored number on every save: the rest is still saved.
    const other = await put(uid, { ownerWhatsapp: WRONG, agentName: "Renamed" });
    assert.deepEqual([other.status, other.body.ownerWhatsapp, other.body.ownerWhatsappInvalid], [200, WRONG, true], name);
    assert.deepEqual(await row(uid), { wa: WRONG, name: "Renamed" }, name);

    // A refused number: nothing of that save is written.
    assert.deepEqual(await put(uid, { ownerWhatsapp: "+33 (0)6 00 00 00 12", agentName: "Again" }), REFUSED, name);
    assert.deepEqual(await row(uid), { wa: WRONG, name: "Renamed" }, name);

    const fixed = await put(uid, { ownerWhatsapp: "0500000123" });
    assert.deepEqual([fixed.status, fixed.body.ownerWhatsapp, fixed.body.ownerWhatsappInvalid], [200, RIGHT, false], name);
    assert.equal(await get(uid), false, name);
    assert.equal((await put(uid, { ownerWhatsapp: "" })).body.ownerWhatsappInvalid, false, `${name}: none stored`);
    assert.equal((await row(uid)).wa, "", name);
  }
  console.log("owner-whatsapp-db: ok");
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
