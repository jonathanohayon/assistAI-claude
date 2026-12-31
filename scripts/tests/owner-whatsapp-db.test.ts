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
  // Two saves of one account at the same moment: each keeps what the other
  // saved. The first waits for the settings row, the second comes after it.
  {
    const { writeTools } = await import("../../lib/tools/write");
    const { markContactConfirmedByAdmin } = await import("../../lib/contact-confirmation-store");
    const { saveOwnerRecapEmail } = await import("../../lib/owner-recap-email-store");
    const one = async <T>(q: ReturnType<typeof sql>) => {
      const r = (await db.execute(q)) as unknown;
      return ((Array.isArray(r) ? r : (r as { rows: unknown[] }).rows) as T[])[0];
    };
    const waiting = async (count: number) => {
      for (const until = Date.now() + 5_000; Date.now() < until; await new Promise((r) => setTimeout(r, 20))) {
        const { c } = await one<{ c: number }>(sql`SELECT count(*)::int AS c FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`);
        if (c === count) return;
      }
      throw new Error(`not ${count} saves waiting`);
    };
    const inOrder = async <A, B>(uid: string, first: () => Promise<A>, second: () => Promise<B>): Promise<[A, B]> => {
      let saves: [Promise<A>, Promise<B>] | undefined;
      await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT 1 FROM agent_configs WHERE user_id = ${uid} FOR UPDATE`);
        const a = first();
        a.catch(() => {});
        await waiting(1);
        const b = second();
        b.catch(() => {});
        await waiting(2);
        saves = [a, b];
      });
      return Promise.all(saves!);
    };
    type Stored = { tools: { orders: { enabled: boolean; ask: string }; transfer: { enabled: boolean } }; nb: string; parked: string | null; rec: Record<string, { state: string; value: string }> };
    const stored = (uid: string) =>
      one<Stored>(sql`SELECT tools_config AS tools, transfer_number AS nb, transfer_number_parked AS parked, contact_confirmations AS rec FROM agent_configs WHERE user_id = ${uid}`);
    const only = process.env.ONLY;
    for (const name of ["dashboard", "admin"] as const) {
      const put = ROUTES[name];
      if (!only || only === `${name}-tools`) {
        const uid = await seed();
        assert.ok((await writeTools(uid, null, { orders: { enabled: true, ask: "Before" } })).ok);
        const [tools, page] = await inOrder(uid, () => writeTools(uid, null, { orders: { ask: "Which size?" } }), () => put(uid, { transferNumber: "+15550100002" }));
        assert.deepEqual([tools.ok, page.status, page.body.transferNumber], [true, 200, "+15550100002"], name);
        const s = await stored(uid);
        assert.deepEqual([s.tools.orders, s.tools.transfer.enabled, s.nb, s.parked], [{ enabled: true, ask: "Which size?" }, true, "+15550100002", null], `${name}: the tools and the number`);
        console.log(`ok: ${name}: the tools and the transfer number, saved at the same moment`);
      }
      if (!only || only === `${name}-switch`) {
        // The switch goes off first (its number is kept aside), then a new number is saved: served, nothing aside.
        const uid = await seed();
        await put(uid, { transferNumber: "+15550100002" });
        const [off, page] = await inOrder(uid, () => writeTools(uid, null, { transfer: { enabled: false } }), () => put(uid, { transferNumber: "+15550100003" }));
        assert.deepEqual([off.ok, page.status], [true, 200], name);
        const s = await stored(uid);
        assert.deepEqual([s.tools.transfer.enabled, s.nb, s.parked], [true, "+15550100003", null], `${name}: the last number is served`);
        console.log(`ok: ${name}: the transfer switch, then a new number`);
      }
      if (!only || only === `${name}-record`) {
        const uid = await seed();
        await put(uid, { ownerWhatsapp: RIGHT });
        assert.equal((await stored(uid)).rec.owner_whatsapp.state, "unconfirmed");
        const [done, page] = await inOrder(uid, () => markContactConfirmedByAdmin(uid, "owner_whatsapp", ADMIN), () => put(uid, { transferNumber: "+15550100002" }));
        assert.deepEqual([done.ok, page.status], [true, 200], name);
        const { rec } = await stored(uid);
        assert.deepEqual([rec.owner_whatsapp.state, rec.transfer_number.state, rec.transfer_number.value], ["confirmed", "unconfirmed", "+15550100002"], `${name}: one record per number`);
        console.log(`ok: ${name}: a number confirmed while another is saved`);
      }
    }
    if (!only || only === "email-record") {
      const uid = await seed();
      await ROUTES.dashboard(uid, { ownerWhatsapp: RIGHT });
      const [done, mail] = await inOrder(uid, () => markContactConfirmedByAdmin(uid, "owner_whatsapp", ADMIN), () => saveOwnerRecapEmail(uid, { ownerRecapEmail: "new@example.com" }, { senderConfigured: true }));
      assert.deepEqual([done.ok, mail.status], [true, 200]);
      const { rec } = await stored(uid);
      assert.deepEqual([rec.owner_whatsapp.state, rec.owner_recap_email.state], ["confirmed", "unconfirmed"], "e-mail: one record per contact");
      console.log("ok: e-mail: a number confirmed while the address is saved");
    }
  }

  console.log("owner-whatsapp-db: ok");
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
