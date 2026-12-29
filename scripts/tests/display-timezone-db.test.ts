// F4: the account's display time zone (users.time_zone, vox) against a
// THROWAWAY Postgres, through the real code:
//   1. the sign-up's password step (handleSetPassword + the production deps:
//      activateWithSetup's ONE transaction):
//        vox + "America/New_York"  → stored, the sign-up succeeds;
//        vox + "Mars/Base" / none  → NULL, the sign-up still succeeds;
//        reception + a zone        → nothing stored (its BOOKING zone);
//        leads + any zone or none  → Europe/Paris;
//      and the two other ways an account is verified: a password reset, and an
//      account that already holds something (`kept`): leads → Europe/Paris
//      when none is stored, a stored one kept; reception and vox as they were;
//   2. GET / PATCH /api/account/time-zone (the routes' own handlers):
//        vox: GET { timeZone, effective }; PATCH valid → stored (canonical),
//             null → NULL (effective Europe/Paris); invalid / a body WITHOUT
//             timeZone → 400, row identical;
//        reception: the same (NULL → Asia/Jerusalem), and ?bookings=1 counts
//             the agent's own upcoming bookings (null when unknown);
//        leads: GET and PATCH → 403 time_zone_not_editable, row md5 identical;
//        signed out → 401; unverified PATCH → 403 email_unverified;
//        only that column moves (md5 of the row minus time_zone), and another
//        account's row is byte-identical;
//   3. the fourth case: a vox tenant's account save (PUT /api/dashboard/account,
//      now refused for vox by the site guard: 404)
//      omitting timeZone, or even carrying one, keeps the stored zone.
// The session (@/auth) is a module double. Plain `npm test` skips it. Run it
// with:  bash scripts/display-timezone-db.sh
// Only a 127.0.0.1/localhost URL is accepted; DATABASE_URL is never read from
// the shell. Mock data only (example.com).

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

import type { CalendarDouble } from "./fixtures/display-timezone/google";

const url = process.env.DISPLAY_TZ_DB_TEST_URL;
if (!url) {
  console.log("skip: display time zone DB part (no DISPLAY_TZ_DB_TEST_URL — see scripts/display-timezone-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (!(globalThis as { __displayTzHooks?: boolean }).__displayTzHooks) throw new Error("module hooks missing: run through scripts/display-timezone-db.sh");
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE_CLIENT)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|ADMIN_ALERT/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
process.env.DATABASE_URL = url;
// VP 17/12: one trial per e-mail fails CLOSED without TRIAL_EMAIL_KEY (a
// verified account's trial is DEFERRED). A run-time key keeps this suite's
// sign-ups on today's fresh trial (no trial_history row exists here).
// Random, never printed.
process.env.TRIAL_EMAIL_KEY = randomBytes(32).toString("hex");

type Site = "reception" | "vox" | "leads";
const g = globalThis as { __campgateSession?: { user: { id: string } } | null };
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const HOST = "app.example.test";

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { setPasswordDeps } = await import("../../lib/verification-limits/deps");
  const { handleSetPassword } = await import("../../lib/verification-limits/set-password");
  const { issueSetupToken } = await import("../../lib/auth/signup-setup");
  const tzRoute = await import("../../app/api/account/time-zone/route");
  const account = await import("../../app/api/dashboard/account/route");
  const { loadDisplayTimeZone } = await import("../../lib/display-timezone-load");

  type Row = Record<string, unknown>;
  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as Row[] | { rows: Row[] };
    return Array.isArray(r) ? r : r.rows;
  };
  let n = 0;
  const ok = (label: string) => {
    n++;
    console.log(`ok: ${label}`);
  };
  let ipN = 0;
  const nextIp = () => `198.51.100.${(ipN++ % 250) + 1}`;
  const tzOf = async (uid: string) => {
    const [row] = await rows(sql`SELECT time_zone FROM users WHERE id = ${uid}`);
    assert.ok(row, `users row ${uid} exists`);
    return row.time_zone;
  };
  const md5Row = async (uid: string) => String((await rows(sql`SELECT md5(u::text) AS h FROM users u WHERE id = ${uid}`))[0].h);
  const md5RowButTz = async (uid: string) => String((await rows(sql`SELECT md5((to_jsonb(u) - 'time_zone')::text) AS h FROM users u WHERE id = ${uid}`))[0].h);

  // ── 1. Sign-up's password step ─────────────────────────────────────────
  const unverified = async (uid: string, site: Site, email: string, timeZone: string | null = null) => {
    await db.execute(sql`DELETE FROM users WHERE id = ${uid}`);
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, site, display_name, email_verified, time_zone)
      VALUES (${uid}, ${email}, 'x', 'user', ${site}, '', false, ${timeZone})`);
  };
  const setPassword = async (uid: string, site: Site, body: Record<string, unknown>) => {
    const setup = await issueSetupToken(uid, site);
    return handleSetPassword(
      { body: { setup, password: "mock-display-tz-pass-1", ...body }, headers: new Headers({ "x-real-ip": nextIp() }) },
      { ...setPasswordDeps, site: async () => site, hashPassword: async (p) => `mock-hash:${p.length}`, startSession: async () => true, log: async () => {} },
    );
  };
  const verified = async (uid: string) => (await rows(sql`SELECT email_verified FROM users WHERE id = ${uid}`))[0].email_verified;

  const V1 = id(0xf41);
  await unverified(V1, "vox", "tz-vox-1@example.com");
  let r = await setPassword(V1, "vox", { timeZone: "America/New_York" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(await verified(V1), true);
  assert.equal(await tzOf(V1), "America/New_York");
  ok("vox set-password { timeZone: America/New_York } → 200, verified, stored America/New_York");

  const V2 = id(0xf42);
  await unverified(V2, "vox", "tz-vox-2@example.com");
  r = await setPassword(V2, "vox", { timeZone: "Mars/Base" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(await verified(V2), true);
  assert.equal(await tzOf(V2), null);
  ok("vox set-password { timeZone: Mars/Base } → 200 (the sign-up succeeds), stored NULL");

  const V3 = id(0xf43);
  for (const [label, body] of [["absent", {}], ["an offset", { timeZone: "+01:00" }], ["a number", { timeZone: 7 }], ["lowercase", { timeZone: "asia/tokyo" }]] as const) {
    await unverified(V3, "vox", "tz-vox-3@example.com", "Europe/Rome");
    r = await setPassword(V3, "vox", body);
    assert.equal(r.status, 200, label);
    assert.equal(await tzOf(V3), label === "lowercase" ? "Asia/Tokyo" : null, label);
  }
  ok("vox set-password: absent / offset / non-string → NULL (200); lowercase → canonical");

  const R1 = id(0xf44);
  const L1 = id(0xf45);
  for (const [site, uid, bodies, want] of [
    ["reception", R1, [{ timeZone: "America/New_York" }], null],
    ["leads", L1, [{ timeZone: "America/New_York" }, { timeZone: "Mars/Base" }, { timeZone: 7 }, {}], "Europe/Paris"],
  ] as const) {
    for (const body of bodies) {
      await unverified(uid, site, `tz-${site}@example.com`);
      r = await setPassword(uid, site, body);
      assert.equal(r.status, 200, `${site}: ${JSON.stringify(r.body)}`);
      assert.equal(await verified(uid), true);
      assert.equal(await tzOf(uid), want, `${site} ${JSON.stringify(body)}`);
    }
  }
  ok("set-password: reception → nothing stored; leads → Europe/Paris whatever is sent, absent included");

  // The two other ways an account is verified: a password reset (no zone is
  // sent), and an account that already holds something, which keeps its row.
  const { handleResetConfirm } = await import("../../lib/password-reset/confirm");
  const { resetConfirmDeps } = await import("../../lib/password-reset/deps");
  const { hashResetToken, newResetToken } = await import("../../lib/password-reset/policy");
  const resetPassword = async (uid: string, site: Site) => {
    const token = newResetToken();
    await db.execute(sql`INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (${uid}, ${hashResetToken(token)}, now() + interval '30 minutes')`);
    return handleResetConfirm({ token, newPassword: "mock-display-tz-pass-2" }, nextIp(), {
      ...resetConfirmDeps, site: async () => site, hashPassword: async (p) => `mock-hash:${p.length}`, log: async () => {},
    });
  };
  for (const [site, uid] of [["reception", R1], ["vox", V1], ["leads", L1]] as const) {
    for (const inUse of [false, true]) {
      for (const stored of [null, "Asia/Jerusalem"]) {
        for (const way of ["set-password", "reset"] as const) {
          const what = `${site}, ${inUse ? "in use" : "nothing held"}, stored ${stored}, ${way}`;
          await unverified(uid, site, `tz-${site}@example.com`, stored);
          if (inUse) await db.execute(sql`UPDATE users SET card_last4 = '4242' WHERE id = ${uid}`);
          const rest = async () => String((await rows(sql`SELECT md5((to_jsonb(u) - 'time_zone' - 'password_hash' - 'email_verified')::text) AS h FROM users u WHERE id = ${uid}`))[0].h);
          const before = await rest();
          r = way === "reset" ? await resetPassword(uid, site) : await setPassword(uid, site, { timeZone: "America/New_York" });
          assert.equal(r.status, 200, what);
          assert.equal(await verified(uid), true, what);
          if (inUse) assert.equal(await rest(), before, `${what}: nothing else of the row moves`);
          const want = inUse
            ? (stored ?? (site === "leads" ? "Europe/Paris" : null))
            : { reception: null, vox: way === "reset" ? null : "America/New_York", leads: "Europe/Paris" }[site];
          assert.equal(await tzOf(uid), want, what);
        }
      }
    }
  }
  // Already verified: only the password changes, on every site.
  for (const [site, uid] of [["reception", R1], ["vox", V1], ["leads", L1]] as const) {
    await unverified(uid, site, `tz-${site}@example.com`);
    await db.execute(sql`UPDATE users SET email_verified = true WHERE id = ${uid}`);
    assert.equal((await resetPassword(uid, site)).status, 200);
    assert.equal(await tzOf(uid), null, `${site}: a verified account's zone is not written by a reset`);
  }
  ok("a reset and an account in use: leads → Europe/Paris when none is stored; reception and vox as before");

  // A refused setup writes nothing, zone included.
  await unverified(V3, "vox", "tz-vox-3@example.com");
  const beforeRefused = await md5Row(V3);
  r = await handleSetPassword(
    { body: { setup: "S".repeat(43), password: "mock-display-tz-pass-1", timeZone: "America/New_York" }, headers: new Headers({ "x-real-ip": nextIp() }) },
    { ...setPasswordDeps, site: async () => "vox", startSession: async () => true, log: async () => {} },
  );
  assert.deepEqual([r.status, r.body], [400, { ok: false, error: "invalid_setup" }]);
  assert.equal(await md5Row(V3), beforeRefused);
  ok("an invalid setup → 400 invalid_setup, the row (zone included) untouched");

  // ── 2. GET / PATCH /api/account/time-zone ──────────────────────────────
  const VOX = id(0xf50);
  const VOX_OTHER = id(0xf51);
  const REC = id(0xf52);
  const LEADS = id(0xf53);
  const VOX_UNVERIFIED = id(0xf54);
  await db.execute(sql`DELETE FROM users WHERE id IN (${VOX}, ${VOX_OTHER}, ${REC}, ${LEADS}, ${VOX_UNVERIFIED})`);
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, site, display_name, subscription_status, subscription_plan, email_verified, time_zone) VALUES
    (${VOX}, 'tz-s-owner@example.com', 'x', 'user', 'vox', 'Vox', 'trialing', 'premium', true, NULL),
    (${VOX_OTHER}, 'tz-s-other@example.com', 'x', 'user', 'vox', 'Other', 'trialing', 'premium', true, 'Asia/Tokyo'),
    (${REC}, 'tz-s-rec@example.com', 'x', 'user', 'reception', 'Rec', 'active', 'premium', true, 'Europe/Paris'),
    (${LEADS}, 'tz-s-leads@example.com', 'x', 'user', 'leads', 'Leads', 'active', 'premium', true, NULL),
    (${VOX_UNVERIFIED}, 'tz-s-unverified@example.com', 'x', 'user', 'vox', '', 'trialing', 'premium', false, NULL)`);
  await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions) VALUES (${VOX}, 'x', 'x') ON CONFLICT DO NOTHING`);

  const as = (uid: string | null) => {
    g.__campgateSession = uid ? { user: { id: uid } } : null;
  };
  const req = (method: string, body?: unknown, raw?: string) =>
    new NextRequest(`http://${HOST}/api/account/time-zone`, {
      method,
      headers: { host: HOST, "content-type": "application/json" },
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
  const get = async () => {
    const res = await tzRoute.GET(req("GET"));
    return { status: res.status, body: (await res.json()) as unknown };
  };
  const patch = async (body: unknown, raw?: string) => {
    const res = await tzRoute.PATCH(req("PATCH", body, raw));
    return { status: res.status, body: (await res.json()) as unknown };
  };
  const otherBefore = await md5Row(VOX_OTHER);

  as(VOX);
  assert.deepEqual(await get(), { status: 200, body: { timeZone: null, effective: "Europe/Paris" } });
  ok("vox GET (NULL) → { timeZone: null, effective: Europe/Paris }");

  let restBefore = await md5RowButTz(VOX);
  assert.deepEqual(await patch({ timeZone: "america/new_york" }), { status: 200, body: { timeZone: "America/New_York", effective: "America/New_York" } });
  assert.equal(await tzOf(VOX), "America/New_York");
  assert.equal(await md5RowButTz(VOX), restBefore, "only time_zone moved");
  assert.deepEqual(await get(), { status: 200, body: { timeZone: "America/New_York", effective: "America/New_York" } });
  assert.equal(await loadDisplayTimeZone(VOX, "vox"), "America/New_York");
  ok("vox PATCH valid → 200 canonical stored, only time_zone moved (md5 of the rest identical); GET and loadDisplayTimeZone follow");

  // Unchanged re-send.
  assert.deepEqual(await patch({ timeZone: "America/New_York" }), { status: 200, body: { timeZone: "America/New_York", effective: "America/New_York" } });
  ok("vox PATCH the same zone again → 200, unchanged");

  const before = await md5Row(VOX);
  for (const [label, body, raw] of [
    ["Mars/Base", { timeZone: "Mars/Base" }],
    ["an offset", { timeZone: "+01:00" }],
    ["empty string", { timeZone: "" }],
    ["a number", { timeZone: 7 }],
    ["no timeZone key (the fourth case)", { other: "x" }],
    ["an empty body", {}],
    ["not JSON", undefined, "{not json"],
  ] as const) {
    assert.deepEqual(await patch(body, raw), { status: 400, body: { error: "invalid_time_zone" } }, label);
    assert.equal(await md5Row(VOX), before, `${label}: nothing written`);
  }
  ok("vox PATCH invalid / offset / \"\" / a body WITHOUT timeZone / not JSON → 400 invalid_time_zone, row md5 identical (the stored zone kept)");

  restBefore = await md5RowButTz(VOX);
  assert.deepEqual(await patch({ timeZone: null }), { status: 200, body: { timeZone: null, effective: "Europe/Paris" } });
  assert.equal(await tzOf(VOX), null);
  assert.equal(await md5RowButTz(VOX), restBefore);
  assert.equal(await loadDisplayTimeZone(VOX, "vox"), "Europe/Paris");
  ok("vox PATCH null → 200 { timeZone: null, effective: Europe/Paris }, NULL stored, only time_zone moved");

  assert.equal(await md5Row(VOX_OTHER), otherBefore);
  ok("another vox account's row byte-identical through all of it");

  for (const [site, uid, stored] of [["leads", LEADS, null]] as const) {
    as(uid);
    const b = await md5Row(uid);
    assert.deepEqual(await get(), { status: 403, body: { error: "time_zone_not_editable" } }, `${site} GET`);
    for (const body of [{ timeZone: "America/New_York" }, { timeZone: null }, { timeZone: "Mars/Base" }, {}]) {
      assert.deepEqual(await patch(body), { status: 403, body: { error: "time_zone_not_editable" } }, `${site} PATCH ${JSON.stringify(body)}`);
    }
    assert.equal(await md5Row(uid), b, `${site}: row md5 identical`);
    assert.equal(await tzOf(uid), stored);
  }
  ok("leads tenant: GET and PATCH → 403 time_zone_not_editable, row md5 identical");

  // ── 2b. Reception: its owner sets the zone ─────────────────────────────
  as(REC);
  assert.deepEqual(await get(), { status: 200, body: { timeZone: "Europe/Paris", effective: "Europe/Paris" } }, "no Google read, no extra key");
  const recRest = await md5RowButTz(REC);
  assert.deepEqual(await patch({ timeZone: "america/new_york" }), { status: 200, body: { timeZone: "America/New_York", effective: "America/New_York" } });
  assert.deepEqual(await patch({ timeZone: "Mars/Base" }), { status: 400, body: { error: "invalid_time_zone" } });
  assert.deepEqual(await patch({}), { status: 400, body: { error: "invalid_time_zone" } });
  assert.equal(await tzOf(REC), "America/New_York", "a refused save keeps the stored zone");
  assert.deepEqual(await patch({ timeZone: null }), { status: 200, body: { timeZone: null, effective: "Asia/Jerusalem" } }, "reception's own default, never vox's");
  assert.equal(await md5RowButTz(REC), recRest, "only time_zone moved");
  ok("reception PATCH valid → stored; invalid / no key → 400; null → Asia/Jerusalem; only time_zone moved");

  const { upcomingAgentBookings, BOOKINGS_READ_MS } = await import("../../lib/upcoming-bookings");
  const cal: CalendarDouble = { answer: async () => ({ items: [] }), calls: [], connected: true };
  (globalThis as unknown as { __tzCalendar: CalendarDouble }).__tzCalendar = cal;
  const count = async () => {
    const res = await tzRoute.GET(new NextRequest(`http://${HOST}/api/account/time-zone?bookings=1`, { headers: { host: HOST } }));
    assert.equal(res.status, 200);
    return (await res.json()) as Record<string, unknown>;
  };
  const inDays = (d: number) => ({ dateTime: new Date(Date.now() + d * 86_400_000).toISOString() });
  assert.deepEqual(await count(), { timeZone: null, effective: "Asia/Jerusalem", upcomingBookings: 0 });
  assert.equal(cal.calls.length, 0, "no Google connection: nothing read");
  await db.execute(sql`UPDATE users SET google_refresh_token = 'mock' WHERE id = ${REC}`);
  const booked = (uid: string, eventId: string, event = "book_success") => db.execute(sql`INSERT INTO events (user_id, source, event, message, metadata) VALUES (${uid}, 'calendar', ${event}, 'mock', ${JSON.stringify({ eventId })}::jsonb)`);
  for (const e of ["b1", "b2", "b2", "past", "gone"]) await booked(REC, e); // b2 twice; "gone" was cancelled
  await booked(VOX_OTHER, "theirs");
  await booked(REC, "moved", "reschedule_success");
  cal.answer = async () => ({
    items: [
      { id: "b1", start: inDays(1) },
      { id: "b2", start: inDays(300) },
      { id: "past", start: inDays(-0.01) }, // going on now
      { id: "owner", start: inDays(2) }, // typed by the owner
      { id: "theirs", start: inDays(2) }, // another account's booking id
      { id: "moved", start: inDays(2) }, // the owner's event, moved by the agent
      { id: "allday", start: { date: "2030-01-01" } },
    ],
  });
  assert.equal((await count()).upcomingBookings, 2);
  assert.equal(cal.calls[0].timeout, BOOKINGS_READ_MS);
  assert.equal(cal.calls[0].query.singleEvents, true);
  cal.answer = async () => ({ items: [{ id: "b1", start: inDays(1) }], nextPageToken: "more" });
  assert.equal((await count()).upcomingBookings, null, "a partial list is not a count");
  cal.answer = async () => Promise.reject(new Error("mock: calendar down"));
  assert.equal((await count()).upcomingBookings, null);
  cal.connected = false;
  assert.equal((await count()).upcomingBookings, null, "a stored access that can't be used: unknown, not 0");
  cal.connected = true;
  cal.answer = () => new Promise(() => {});
  const t0 = Date.now();
  assert.equal(await upcomingAgentBookings(REC, Date.now(), 200), null);
  assert.ok(Date.now() - t0 < 2000, "never waits past its limit");
  const calls = cal.calls.length;
  as(VOX);
  assert.ok(!("upcomingBookings" in (await count())), "absent for vox");
  assert.equal(cal.calls.length, calls, "vox: nothing read");
  as(LEADS);
  assert.equal((await tzRoute.GET(new NextRequest(`http://${HOST}/api/account/time-zone?bookings=1`))).status, 403);
  await db.execute(sql`DELETE FROM events WHERE user_id IN (${REC}, ${VOX_OTHER})`);
  ok("reception ?bookings=1 → only the agent's own upcoming bookings; null when partial / down / unusable / late; 0 when not connected; absent for vox");

  as(null);
  assert.equal((await get()).status, 401);
  assert.equal((await patch({ timeZone: "America/New_York" })).status, 401);
  as(VOX_UNVERIFIED);
  const ub = await md5Row(VOX_UNVERIFIED);
  assert.deepEqual(await patch({ timeZone: "America/New_York" }), { status: 403, body: { error: "email_unverified" } });
  assert.equal(await md5Row(VOX_UNVERIFIED), ub);
  as(id(0xfff));
  assert.equal((await get()).status, 401, "a session whose row is gone");
  ok("signed out → 401; an unverified vox PATCH → 403 email_unverified, nothing written; a session without a row → 401");

  assert.equal(await loadDisplayTimeZone(id(0xffe), "vox"), "Europe/Paris");
  assert.equal(await loadDisplayTimeZone(id(0xffe), "reception"), "Asia/Jerusalem");
  assert.equal(await loadDisplayTimeZone("not-a-uuid", "vox"), "Europe/Paris", "a query error → the site default");
  ok("loadDisplayTimeZone: no row / a query error → the site default");

  // ── 3. The fourth case on the other tenant write path ─────────────────
  as(VOX);
  await patch({ timeZone: "America/New_York" });
  const put = async (body: unknown) => {
    const res = await account.PUT(new NextRequest(`http://${HOST}/api/dashboard/account`, { method: "PUT", headers: { host: HOST, "content-type": "application/json" }, body: JSON.stringify(body) }));
    assert.ok(res, "the account route answered");
    return res;
  };
  // Account PUT is not a vox route (lib/api/site-route-table.ts, VP
  // 2026-12-08): the site guard answers a vox tenant 404 before anything is
  // read or written, so the stored zone cannot move through it.
  for (const body of [{ developerMode: true }, { developerMode: false, timeZone: "Asia/Tokyo" }]) {
    const res = await put(body);
    assert.equal(res.status, 404);
    assert.equal(await res.text(), "");
    assert.equal(await tzOf(VOX), "America/New_York");
  }
  ok("vox tenant account save (PUT /api/dashboard/account) → 404 (site guard), the stored zone kept");

  await db.execute(sql`DELETE FROM users WHERE id IN (${V1}, ${V2}, ${V3}, ${id(0xf44)}, ${id(0xf45)}, ${VOX}, ${VOX_OTHER}, ${REC}, ${LEADS}, ${VOX_UNVERIFIED})`);
  console.log(`\n${n} display time zone DB checks passed`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
