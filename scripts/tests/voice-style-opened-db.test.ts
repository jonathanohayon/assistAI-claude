// The style switch against a THROWAWAY Postgres, through the real code:
//   1. PUT /api/admin/voice-style-opened: signed out 401, a tenant 403, an
//      invalid body 400 (as an admin), nothing written each time; an admin
//      flip 200 + exactly ONE `voice_style_opened_changed` event { engine,
//      key, from, to, adminId }; an unchanged re-send: 200, no event;
//   2. end to end: the NEXT getStyleOpened() (same process, no restart, no
//      cache) sees each flip; styleControls(engine, "tenant", …) follows it;
//      two concurrent flips both land (serialised);
//   3. the admin page's last flip per box (getStyleOpenedLastFlips): who
//      (the admin's e-mail) / when / to, null (« jamais ») for the others;
//   4. CLOSE NEVER ERASES: a stored voice with style.warmth set → closing
//      warmth changes NO row outside app_settings / events (md5 of every
//      other table identical), the voice_config bytes identical, and in
//      app_settings only the switch row changes; the served speakingStyle
//      (#582's reader + applier) is identical, so the closed warmth STILL
//      reaches the call; with the switch as read, a tenant edit of the closed
//      warmth is refused and a tenant speed edit keeps the warmth stop;
//   5. the unreadable state on the REAL stores (app_settings) and the REAL
//      ledger: a corrupt row → one alert, the state row stored; a restart (a
//      fresh module instance) → no new alert; an admin flip rewrites a valid
//      set → the next read clears the state with ONE « readable again »;
//   6. a tenant's events route never returns the flip events;
//   7. the vox agent page's FIRST render, called the way the page does: the
//      REAL defaultVoxAccountDeps().loadVoiceView
//      (app/vox-site/[locale]/compte/account-source.ts: the real readers, the
//      real switch read) on a seeded connector: switch opened (openai warmth
//      + emotion) → the tenant's display.controls carry them, with the stored
//      stops; switch absent → speed only (an admin still sees them « en
//      test »: the stops exist, the gate hid them); the save's opened
//      (connectorVoiceDbDeps.opened) reads the same value. A mutant (the
//      page's loadVoiceView without `opened`, the view's fail-closed
//      default) fails the opened case.
// Provoked DB states (declared): a corrupt `voice_style_opened_v1` row ("{not
// json"); an agent_configs.voice_config holding a v2 voice with style.warmth
// set (mock); a connectors row holding that same v2 voice (mock, section 7);
// the `voice_style_opened_v1` row deleted (section 7: the switch absent). The session is a module double. Plain `npm test` skips it. Run
// it with:  bash scripts/voice-style-opened-db.sh
// Only a 127.0.0.1/localhost URL is accepted; mock data only (example.com).

import assert from "node:assert/strict";

const url = process.env.VOICE_STYLE_OPENED_DB_TEST_URL;
if (!url) {
  console.log("skip: voice style opened DB part (no VOICE_STYLE_OPENED_DB_TEST_URL — see scripts/voice-style-opened-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (!(globalThis as { __voiceStyleOpenedHooks?: boolean }).__voiceStyleOpenedHooks) {
  throw new Error("module hooks missing: run through scripts/voice-style-opened-db.sh");
}
process.env.DATABASE_URL = url;
for (const k of Object.keys(process.env)) {
  if (/^(RESEND|TWILIO|WHATSAPP|ADMIN_ALERT)/.test(k)) delete process.env[k];
}
globalThis.fetch = (async (input: unknown) => {
  throw new Error(`network disabled in voice-style-opened-db: ${String(input)}`);
}) as typeof fetch;

const g = globalThis as { __campgateSession?: { user: { id: string } } | null };
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ADMIN = id(0x5a0);
const ADMIN2 = id(0x5a2);
const TENANT = id(0x5a1);
const HOST = "app.example.test";

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { styleControls } = await import("tamara-voice/ui-core/voice-style");
  const { db } = await import("../../lib/db");
  const { alertAdmins } = await import("../../lib/alerts");
  const { SETTING_KEYS, getSetting, setSetting } = await import("../../lib/settings");
  const route = await import("../../app/api/admin/voice-style-opened/route");
  const mod = await import("../../lib/voice/style-opened");
  const { getStyleOpenedLastFlips } = await import("../../lib/admin/style-opened-last-flips");
  const eventsRoute = await import("../../app/api/dashboard/events/route");

  type Row = Record<string, unknown>;
  const rows = async (q: ReturnType<typeof sql>) => (await db.execute(q)) as unknown as Row[];

  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified) VALUES
    (${ADMIN}, 'style-admin@example.com', 'x', 'admin', true),
    (${ADMIN2}, 'style-admin2@example.com', 'x', 'admin', true),
    (${TENANT}, 'style-tenant@example.com', 'x', 'user', true)`);
  // Provoked: a stored v2 voice with a warmth stop set, built by the contract
  // itself (an admin's edits from the default voice on openai).
  const { editScale } = await import("tamara-voice/ui-core/voice-style");
  const { DEFAULT_VOICE } = await import("../../lib/voice/contract");
  const { readStoredVoice } = await import("../../lib/voice/read");
  const { toEngineSettings } = await import("../../lib/voice/engine");
  const warm = editScale({ ...DEFAULT_VOICE, engine: "openai" }, "warmth", 4, "admin", "openai");
  const stored0 = warm && editScale(warm, "emotion", 1, "admin", "openai");
  assert.ok(stored0 && stored0.version === 2 && stored0.style?.warmth === 4, "a v2 voice with warmth 4");
  const VOICE = JSON.stringify(stored0);
  await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, voice_config)
    VALUES (${TENANT}, 'Mock persona.', 'Mock greeting.', ${VOICE}::jsonb)`);

  const as = (userId: string | null) => {
    g.__campgateSession = userId ? { user: { id: userId } } : null;
  };
  const put = async (body: unknown, raw = false) => {
    const res = await route.PUT(
      new NextRequest(`http://${HOST}/api/admin/voice-style-opened`, {
        method: "PUT",
        headers: { host: HOST, "content-type": "application/json" },
        body: raw ? (body as string) : JSON.stringify(body),
      }),
    );
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const flipEvents = () =>
    rows(sql`SELECT user_id, message, metadata FROM events WHERE event = 'voice_style_opened_changed' ORDER BY created_at, id`);
  const stored = () => getSetting(SETTING_KEYS.STYLE_OPENED);

  // ── 1. The gate cases: nothing written ───────────────────────────────────
  const openWarmth = { engine: "openai", key: "warmth", open: true };
  as(null);
  assert.equal((await put(openWarmth)).status, 401);
  as(TENANT);
  assert.equal((await put(openWarmth)).status, 403);
  as(ADMIN);
  for (const bad of [
    { engine: "mistral", key: "warmth", open: true },
    { engine: "openai", key: "speed", open: true },
    { engine: "openai", key: "warmth", open: "true" },
    { engine: "openai", key: "warmth", open: true, extra: 1 },
    {},
  ]) {
    const r = await put(bad);
    assert.equal(r.status, 400, JSON.stringify(bad));
    assert.equal(r.body.error, "invalid_style_flip");
  }
  assert.equal((await put("{not json", true)).status, 400);
  assert.equal(await stored(), null, "nothing written");
  assert.equal((await flipEvents()).length, 0, "no event");
  console.log("ok: signed out 401, tenant 403, invalid 400 — nothing written, no event");

  // ── 2. An admin flip + the next request sees it ──────────────────────────
  assert.deepEqual(await mod.getStyleOpened(), {}, "absent → nothing opened");
  assert.deepEqual(styleControls("openai", "tenant", await mod.getStyleOpened()).map((c) => c.key), ["speed"]);
  let r = await put(openWarmth);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true, changed: true, from: "closed", to: "open", opened: { openai: ["warmth"] } });
  assert.equal(await stored(), JSON.stringify({ openai: ["warmth"] }));
  let ev = await flipEvents();
  assert.equal(ev.length, 1, "ONE event");
  assert.equal(ev[0]!.user_id, ADMIN);
  assert.deepEqual(ev[0]!.metadata, { engine: "openai", key: "warmth", from: "closed", to: "open", adminId: ADMIN });
  assert.deepEqual(await mod.getStyleOpened(), { openai: ["warmth"] }, "the next request sees the flip, no restart");
  assert.deepEqual(styleControls("openai", "tenant", await mod.getStyleOpened()).map((c) => c.key), ["speed", "warmth"]);
  // Voice v2 (tamara-voice 0.6.0): the speed control shows on every engine; the opened warmth stays OpenAI's.
  assert.deepEqual(styleControls("gemini", "tenant", await mod.getStyleOpened()).map((c) => c.key), ["speed"], "another engine stays closed (warmth not opened there)");
  // An unchanged re-send: 200, nothing rewritten, no event.
  r = await put(openWarmth);
  assert.deepEqual(r.body, { ok: true, changed: false, from: "open", to: "open", opened: { openai: ["warmth"] } });
  assert.equal((await flipEvents()).length, 1);
  // Two concurrent flips (two admins) both land.
  as(ADMIN2);
  const [a, b] = await Promise.all([
    put({ engine: "openai", key: "emotion", open: true }),
    put({ engine: "gemini", key: "warmth", open: true }),
  ]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.deepEqual(await mod.getStyleOpened(), { openai: ["warmth", "emotion"], gemini: ["warmth"] });
  assert.equal((await flipEvents()).length, 3);
  console.log("ok: admin flip 200 + one event; the next request sees it; re-send no event; concurrent flips both land");

  // ── 3. The last flip per box ─────────────────────────────────────────────
  let last = await getStyleOpenedLastFlips();
  assert.equal(last["openai:warmth"]?.adminEmail, "style-admin@example.com");
  assert.equal(last["openai:warmth"]?.adminId, ADMIN);
  assert.equal(last["openai:warmth"]?.to, "open");
  assert.ok(Number.isFinite(Date.parse(last["openai:warmth"]!.at)));
  assert.equal(last["gemini:warmth"]?.adminEmail, "style-admin2@example.com");
  for (const slot of ["gemini:emotion", "xai:warmth", "xai:emotion"]) assert.equal(last[slot], null, `${slot} never flipped`);
  console.log("ok: the last flip per box (who / when), null = jamais");

  // ── 4. Close never erases ────────────────────────────────────────────────
  const TABLES = (
    await rows(sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`)
  ).map((x) => String(x.table_name));
  const snapshot = async () => {
    const out: Record<string, string> = {};
    for (const t of TABLES) {
      if (t === "app_settings" || t === "events") continue;
      const [m] = await rows(sql.raw(`SELECT count(*)::text || ':' || md5(coalesce(string_agg(x::text, E'\\n' ORDER BY x::text), '')) AS h FROM "${t}" x`));
      out[t] = String(m!.h);
    }
    return out;
  };
  const settingsBut = async () =>
    rows(sql`SELECT key, value FROM app_settings WHERE key <> ${SETTING_KEYS.STYLE_OPENED} ORDER BY key`);
  const voiceBytes = async () => (await rows(sql`SELECT voice_config::text AS v FROM agent_configs WHERE user_id = ${TENANT}`))[0]!.v;
  // What the call is served from the stored row (#582's reader + applier, the web's call path).
  const served = async () => {
    const raw = (await rows(sql`SELECT voice_config FROM agent_configs WHERE user_id = ${TENANT}`))[0]!.voice_config;
    const read = readStoredVoice(raw, "voice-style-opened-db");
    assert.equal(read.version, 2, "read as v2");
    return toEngineSettings(read.v1!, { defaultModel: "mock-model", stored: read.v2 }).voiceProfile.speakingStyle;
  };
  const before = { tables: await snapshot(), settings: await settingsBut(), voice: await voiceBytes(), served: await served() };
  assert.ok(String(before.voice).includes('"warmth": 4'), "the provoked voice holds a warmth stop");
  // The warmth stop is IN the served style: without it the sentence differs.
  const noWarmth = editScale(stored0, "warmth", 2, "admin", "openai");
  const noWarmthServed = toEngineSettings(readStoredVoice(noWarmth, "voice-style-opened-db").v1!, {
    defaultModel: "mock-model",
    stored: readStoredVoice(noWarmth, "voice-style-opened-db").v2,
  }).voiceProfile.speakingStyle;
  assert.notEqual(before.served, noWarmthServed, "warmth 4 changes what the call is told");
  as(ADMIN);
  r = await put({ engine: "openai", key: "warmth", open: false });
  assert.deepEqual(r.body, { ok: true, changed: true, from: "open", to: "closed", opened: { openai: ["emotion"], gemini: ["warmth"] } });
  assert.deepEqual(await snapshot(), before.tables, "no row outside app_settings / events changed");
  assert.deepEqual(await settingsBut(), before.settings, "only the switch row changed in app_settings");
  assert.equal(await voiceBytes(), before.voice, "the stored voice is byte-identical");
  assert.equal(await served(), before.served, "the closed warmth STILL reaches the call (same served speakingStyle)");
  // The contract with the switch as now read: a tenant can't move the hidden
  // warmth, and moving another control keeps the hidden stop byte-for-byte.
  const nowOpened = await mod.getStyleOpened();
  const storedVoice = JSON.parse(String(await voiceBytes())) as unknown;
  assert.equal(editScale(storedVoice, "warmth", 1, "tenant", "openai", nowOpened), null, "a tenant edit of the closed warmth is refused");
  const afterSpeed = editScale(storedVoice, "speed", 3, "tenant", "openai", nowOpened);
  assert.ok(afterSpeed, "a tenant speed edit is accepted");
  assert.equal(JSON.stringify(afterSpeed!.style?.warmth), JSON.stringify(stored0.style?.warmth), "the hidden warmth stop kept byte-for-byte");
  assert.deepEqual(styleControls("openai", "tenant", await mod.getStyleOpened()).map((c) => c.key), ["speed", "emotion"], "warmth hidden again (emotion still open)");
  ev = await flipEvents();
  assert.deepEqual(ev.at(-1)!.metadata, { engine: "openai", key: "warmth", from: "open", to: "closed", adminId: ADMIN });
  last = await getStyleOpenedLastFlips();
  assert.equal(last["openai:warmth"]?.to, "closed", "the latest flip wins");
  console.log("ok: closing hides only — every other table, every other setting and the stored voice byte-identical; the warmth still reaches the call; a tenant speed edit keeps the hidden stop");

  // ── 5. The unreadable state on the real stores and the real ledger ───────
  const subjects: string[] = [];
  const alertAt = (now: number) => (args: Parameters<typeof alertAdmins>[0]) =>
    alertAdmins(args, {
      emailRecipients: async () => ["admin@example.com"],
      whatsappRecipients: async () => [],
      sendEmail: async (_to, m) => {
        subjects.push(m.subject);
        return { ok: true };
      },
      sendWhatsApp: async () => false,
      now: () => now,
    });
  const T = Date.UTC(2026, 11, 7, 9, 31); // 11:31 Israel
  const MIN = 60_000;
  const read = (m: typeof mod, now: number) => m.getStyleOpened({ alert: alertAt(now), now: () => now });
  const stateRow = () => getSetting(mod.STYLE_OPENED_STATE_KEY);

  await setSetting(SETTING_KEYS.STYLE_OPENED, "{not json"); // provoked
  for (let i = 0; i < 30; i++) assert.deepEqual(await read(mod, T + i * MIN), {}, "unreadable → nothing opened");
  assert.deepEqual(subjects, ["voice style switch unreadable"]);
  const st = JSON.parse((await stateRow()) ?? "null") as { unreadableSince: number; lastReminderDay: string | null };
  assert.equal(st.unreadableSince, T);
  assert.equal(st.lastReminderDay, null);
  // A restart: a fresh module instance, the state is in the database.
  for (const k of Object.keys(require.cache)) if (k.includes("style-opened")) delete require.cache[k];
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- a fresh module instance (a restart) needs the CJS cache
  const fresh = require("../../lib/voice/style-opened") as typeof mod;
  assert.notEqual(fresh.getStyleOpened, mod.getStyleOpened, "a new module instance");
  await read(fresh, T + 3 * 60 * MIN);
  assert.equal(subjects.length, 1, "no new alert after a restart");
  await read(fresh, Date.UTC(2026, 11, 8, 0, 1)); // 02:01 Israel: quiet hours, a warning waits
  assert.equal(subjects.length, 1);
  await read(fresh, Date.UTC(2026, 11, 8, 5, 1)); // 07:01 Israel
  assert.deepEqual(subjects.at(-1), "voice style switch still unreadable since 2026-12-07 09:31 UTC", "the next UTC day: one reminder");
  await read(fresh, Date.UTC(2026, 11, 8, 5, 30));
  assert.equal(subjects.length, 2);
  // The admin flip repairs it (an unreadable row → {} + the flip, written valid).
  as(ADMIN);
  r = await put({ engine: "xai", key: "emotion", open: true });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.opened, { xai: ["emotion"] });
  const R = Date.UTC(2026, 11, 8, 10, 0); // 12:00 Israel
  assert.deepEqual(await read(fresh, R), { xai: ["emotion"] });
  assert.equal(subjects.at(-1), "voice style switch readable again");
  assert.equal(await stateRow(), null, "the state row is cleared");
  await read(fresh, R + MIN);
  assert.equal(subjects.length, 3, "exactly one « readable again »");
  console.log("ok: unreadable → one alert, the state in app_settings survives a restart, a daily reminder, the flip repairs it, one « readable again »");

  // ── 6. A tenant never receives the flip events nor the admin's e-mail ────
  // Provoked: the WORST case, a flip event stored on the TENANT's own account
  // (the route reads events.user_id = the session), its metadata carrying the
  // admin's id AND e-mail; next to it one ordinary tenant event (config_updated).
  await db.execute(sql`INSERT INTO events (user_id, level, source, event, message, metadata) VALUES
    (${TENANT}, 'info', 'web', 'voice_style_opened_changed', ${`Admin ${ADMIN} opened warmth on openai for tenants`},
      ${JSON.stringify({ engine: "openai", key: "warmth", from: "closed", to: "open", adminId: ADMIN, adminEmail: "style-admin@example.com" })}::jsonb),
    (${TENANT}, 'info', 'web', 'config_updated', 'A mock tenant line.', '{}'::jsonb)`);
  const getEvents = async (asUserId?: string) => {
    const res = await eventsRoute.GET(
      new NextRequest(`http://${HOST}/api/dashboard/events${asUserId ? `?asUserId=${asUserId}` : ""}`, { headers: { host: HOST } }),
    );
    return { status: res.status, text: await res.text() };
  };
  as(TENANT);
  const tenantView = await getEvents();
  assert.equal(tenantView.status, 200);
  const tenantRows = (JSON.parse(tenantView.text) as { events: Array<{ event: string }> }).events;
  // W2: the tenant's read is an allow-list, so the tenant's own line is a REAL
  // name classified "tenant" (config_updated: its settings changed).
  assert.deepEqual(tenantRows.map((e) => e.event), ["config_updated"], "the tenant gets its own line, never the flip event");
  for (const leak of ["voice_style", "style-admin@example.com", "style-admin", ADMIN, ADMIN2, "opened warmth"]) {
    assert.ok(!tenantView.text.includes(leak), `tenant response carries ${leak}`);
  }
  // Positive control: the same rows ARE served to an admin viewing that account.
  as(ADMIN);
  const adminView = await getEvents(TENANT);
  assert.equal(adminView.status, 200);
  assert.ok(adminView.text.includes("voice_style_opened_changed"), "an admin sees the flip event (the filter, not an empty table, hid it)");
  console.log("ok: GET /api/dashboard/events as the tenant: no voice_style_ event, no admin e-mail / id (an admin sees it: positive control)");

  // ── 7. The agent page's first render reads the switch (default deps) ─────
  const { defaultVoxAccountDeps } = await import("../../app/vox-site/[locale]/compte/account-source");
  const { connectorVoiceDbDeps } = await import("../../lib/voice/connector-voice-deps");
  const { choiceEngineDeps } = await import("../../lib/voice/choice-load");
  // The engine decision's fail-open alert is never sent from a test.
  choiceEngineDeps.alert = async () => true;
  const C_VIEW = id(0xc70);
  // Provoked: a live connector of the tenant holding the warm v2 voice (openai).
  await db.execute(sql`UPDATE agent_configs SET realtime_provider = NULL, primary_language = 'fr' WHERE user_id = ${TENANT}`);
  await db.execute(sql`INSERT INTO connectors (id, user_id, name, url, mode, voice_config) VALUES
    (${C_VIEW}, ${TENANT}, 'Mock agent', 'https://agent.example.com/hook', 'voice', ${VOICE}::jsonb)`);
  const page = await defaultVoxAccountDeps();
  assert.ok(page.loadVoiceView, "the page wires loadVoiceView");
  const firstRender = (viewer: "tenant" | "admin") => page.loadVoiceView!(TENANT, C_VIEW, viewer);
  // Opened: openai warmth + emotion (the admin's flip, the real setting row).
  await setSetting(SETTING_KEYS.STYLE_OPENED, JSON.stringify({ openai: ["warmth", "emotion"] }));
  let fv = await firstRender("tenant");
  assert.ok(fv, "a view of the seeded connector");
  assert.equal(fv.engine, "openai");
  assert.deepEqual(
    fv.display.controls.map((c) => [c.key, c.inTest]),
    [["speed", false], ["warmth", false], ["emotion", false]],
    "opened → the tenant's FIRST render shows warmth / emotion",
  );
  const stopOf = (k: string) => fv!.display.controls.find((c) => c.key === k)?.stop;
  assert.equal(stopOf("warmth"), 4, "the stored warmth stop");
  assert.equal(stopOf("emotion"), 1, "the stored emotion stop");
  assert.deepEqual(await connectorVoiceDbDeps.opened(), { openai: ["warmth", "emotion"] }, "the save reads the same switch");
  // Closed: the setting absent.
  await db.execute(sql`DELETE FROM app_settings WHERE key = ${SETTING_KEYS.STYLE_OPENED}`);
  assert.equal(await stored(), null, "the switch is absent");
  fv = await firstRender("tenant");
  assert.deepEqual(fv?.display.controls.map((c) => c.key), ["speed"], "absent → speed only for the tenant");
  assert.deepEqual(await connectorVoiceDbDeps.opened(), {}, "the save reads nothing opened too");
  // Positive control: the stops exist, the gate hid them (an admin sees them « en test »).
  const adm = await firstRender("admin");
  assert.deepEqual(adm?.display.controls.map((c) => [c.key, c.inTest]), [["speed", false], ["warmth", true], ["emotion", true]]);
  console.log("ok: 7. the page's first render (defaultVoxAccountDeps().loadVoiceView) follows the switch: opened → warmth / emotion, absent → speed only; the save reads the same");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
