// Tool settings are read and saved together: ten accounts save at the same
// moment, each gets its answer and exactly what it sent is stored. Against a
// THROWAWAY Postgres, the real writers:
//   tools    lib/tools/write.ts writeTools: the switches and the tools (ten accounts, then one account);
//   switches the same account's tools and tile switches (lib/tools/legacy-sync.ts), saved at the same moment;
//   create   lib/connectors/write.ts createConnector with a voice;
//   edit     patchConnector with a voice, then with a voice and an engine (admin);
//   save     lib/connectors/agent-save.ts: the agent and its voice in one request;
//   verify   lib/auth/signup-setup.ts verifyAccount: a reception account and its seed;
//   unread   an engine setting that can't be read: the connector and its voice are saved all the same.
// Plain `npm test` skips it. Run it with:  bash scripts/tool-settings-saved-together-db.sh
// Only a 127.0.0.1/localhost URL; mock data only (example.test, +1555).

import assert from "node:assert/strict";

const url = process.env.TOOL_SETTINGS_SAVED_TOGETHER_DB_TEST_URL;
if (!url) {
  console.log("skip: tool settings saved together DB part (no TOOL_SETTINGS_SAVED_TOGETHER_DB_TEST_URL — see scripts/tool-settings-saved-together-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|XAI|EMAIL_FROM|TAMARAVOX|AGENT_WEBHOOK/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
if (!(globalThis as { __connectorsWriteHooks?: boolean }).__connectorsWriteHooks) throw new Error("module hooks missing: run through scripts/tool-settings-saved-together-db.sh");
process.env.DATABASE_URL = url;
process.env.AUTH_SECRET = "mock-auth-secret-for-tests-only-0000";
process.env.CONNECTORS_WRITE = "on";
process.env.CLIENT_AGENT = "all";
// A MOCK sealing key (32 bytes of 0x07), this process only.
process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.SECRETS_KEY_ID = "mockst";

globalThis.fetch = (async () => {
  throw new Error("test: no network");
}) as typeof fetch;

const TEN = Array.from({ length: 10 }, (_, i) => i);
const LIMIT_MS = 15_000;
const HOOK = "https://bot.example.com/hook";
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

/** Every save's answer, or a failure when one is still missing after LIMIT_MS. */
async function together<T>(what: string, saves: Promise<T>[]): Promise<T[]> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what}: not every save answered within ${LIMIT_MS / 1000} s`)), LIMIT_MS);
  });
  try {
    return await Promise.race([Promise.all(saves), late]);
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const { NextRequest } = await import("next/server");
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { writeTools } = await import("../../lib/tools/write");
  const { getTileToggles } = await import("../../lib/tile-toggles");
  const { createConnector, patchConnector } = await import("../../lib/connectors/write");
  const { voxAgentSave } = await import("../../lib/connectors/agent-save");
  const { connectorVoiceDbDeps, connectorVoiceWriteIn, voiceAccountSite } = await import("../../lib/voice/connector-voice-deps");
  const { getConnectorVoice } = await import("../../lib/voice/connector-voice-save");
  const { choiceEngineDeps, voiceChoiceAlertsSettled } = await import("../../lib/voice/choice-load");
  const { verifyAccount } = await import("../../lib/auth/signup-setup");
  const { signupAlertDeps } = await import("../../lib/auth/provision-tenant");
  const { SETTING_KEYS, setSetting } = await import("../../lib/settings");
  signupAlertDeps.alert = async () => true;

  const rows = async <T>(q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown;
    return (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as T[];
  };
  const check = { resolver: async () => [{ address: "93.184.216.34", family: 4 as const }] };
  const tenant = (userId: string) => ({ userId, sessionIsAdmin: false, viaAsUserId: false });
  const admin = (userId: string) => ({ userId, sessionIsAdmin: true, viaAsUserId: true });
  type Patch = Parameters<typeof patchConnector>[2];
  const P = (p: Partial<Patch>): Patch => ({ rotateSecret: false, acknowledgeLegacyConversion: false, ...p });

  // ── Seed (mock only) ─────────────────────────────────────────────────
  let accounts = 0;
  const account = async (site: "reception" | "vox") => {
    const n = ++accounts;
    const uid = id(0xa000 + n);
    await db.execute(sql`INSERT INTO users (id, email, password_hash, display_name, role, subscription_plan, subscription_status, subscription_period, paid_until, email_verified, site, products)
      VALUES (${uid}, ${`mock-${n}@saved-together.example.test`}, 'x', 'Mock', 'user', 'premium', 'active', 'monthly', now() + interval '10 days', true, ${site},
              '{"base":"reception_multi","addons":["sales","connect"]}'::jsonb)`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, agent_name, voice, primary_language)
      VALUES (${uid}, 'Mock instructions.', 'Hello, Mock here.', 'Mock', 'marin', 'en')`);
    const [{ id: phoneNumberId }] = await rows<{ id: string }>(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${uid}, ${`+1555${8_200_000 + n}`}) RETURNING id`);
    return { uid, phoneNumberId };
  };
  const ten = (site: "reception" | "vox") => Promise.all(TEN.map(() => account(site)));
  const create = (a: { uid: string; phoneNumberId: string }, voiceConfig?: Record<string, unknown>) =>
    createConnector(
      tenant(a.uid),
      { name: "Mock bot", url: HOOK, mode: "lead", phoneNumberId: a.phoneNumberId, enabled: true, acknowledgeLegacyConversion: false, ...(voiceConfig ? { voiceConfig } : {}) },
      check,
    );
  const withAgents = async (site: "reception" | "vox") => {
    const out: { uid: string; cid: string }[] = [];
    for (const a of await ten(site)) {
      const r = await create(a);
      assert.equal(r.status, 201, JSON.stringify(r.body));
      out.push({ uid: a.uid, cid: (r.body.connector as { id: string }).id });
    }
    return out;
  };
  const connector = async (cid: string) =>
    (await rows<{ name: string; voice: { voiceId: string; engine: string; style?: unknown } | null }>(sql`SELECT name, voice_config AS voice FROM connectors WHERE id = ${cid}`))[0];

  const only = process.env.ONLY;
  let ran = 0;
  const section = async (name: string, fn: () => Promise<string>) => {
    if (only && only !== name) return;
    ran++;
    console.log(`ok: ${name}: ${await fn()}`);
  };

  await section("tools", async () => {
    const list = await ten("reception");
    const booking = (i: number) => i % 2 === 0;
    const answers = await together("tools", list.map((a, i) => writeTools(a.uid, null, { booking: { enabled: booking(i) }, orders: { enabled: true } })));
    assert.ok(answers.every((r) => r.ok));
    const stored = async (uid: string) =>
      (await rows<{ t: { booking: { enabled: boolean }; contacts: { enabled: boolean }; orders: { enabled: boolean } } }>(sql`SELECT tools_config AS t FROM agent_configs WHERE user_id = ${uid}`))[0].t;
    for (const [i, a] of list.entries()) {
      assert.deepEqual(await getTileToggles(a.uid), { calendar: booking(i), customers: true, orders: true }, "the switches as sent");
      const t = await stored(a.uid);
      assert.deepEqual([t.booking.enabled, t.contacts.enabled, t.orders.enabled], [booking(i), true, true], "the tools say the same");
    }
    // One account, ten saves of different switches: none undoes another.
    const { uid } = list[1];
    const patches = [{ booking: { enabled: true } }, { contacts: { enabled: false } }, { orders: { enabled: false } }];
    assert.ok((await together("tools, one account", TEN.map((i) => writeTools(uid, null, patches[i % patches.length])))).every((r) => r.ok));
    assert.deepEqual(await getTileToggles(uid), { calendar: true, customers: false, orders: false });
    const t = await stored(uid);
    assert.deepEqual([t.booking.enabled, t.contacts.enabled, t.orders.enabled], [true, false, false], "the switches and the tools agree");
    return "ten accounts, then one account";
  });

  await section("switches", async () => {
    const { setTileTogglesSyncingTools } = await import("../../lib/tools/legacy-sync");
    const [a, bare] = [await account("reception"), await account("reception")];
    assert.ok((await writeTools(a.uid, null, { orders: { enabled: false } })).ok);
    const waiting = async (n: number) => {
      for (const until = Date.now() + 5_000; Date.now() < until; await new Promise((r) => setTimeout(r, 20))) {
        const [{ c }] = await rows<{ c: number }>(sql`SELECT count(*)::int AS c FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`);
        if (c === n) return;
      }
      throw new Error(`not ${n} saves waiting`);
    };
    // Both saves are under way, the tools' first, while the account's settings are held; then they are let go.
    for (const orders of [true, false]) {
      const saves: Promise<unknown>[] = [];
      await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT 1 FROM agent_configs WHERE user_id = ${a.uid} FOR UPDATE`);
        saves.push(writeTools(a.uid, null, { orders: { enabled: orders } }).then((r) => assert.ok(r.ok)));
        saves[0].catch(() => {});
        await waiting(1);
        saves.push(setTileTogglesSyncingTools(a.uid, { customers: orders }));
        saves[1].catch(() => {});
        await waiting(2);
      });
      await together("switches", saves);
      assert.deepEqual(await getTileToggles(a.uid), { calendar: true, customers: orders, orders }, "both saves kept");
      const [{ t }] = await rows<{ t: { contacts: { enabled: boolean }; orders: { enabled: boolean } } }>(sql`SELECT tools_config AS t FROM agent_configs WHERE user_id = ${a.uid}`);
      assert.deepEqual([t.contacts.enabled, t.orders.enabled], [orders, orders], "the switches and the tools agree");
    }
    // Tools never stored: the switches alone. No settings row: the switches are saved all the same.
    assert.equal((await setTileTogglesSyncingTools(bare.uid, { orders: true })).orders, true);
    const [untouched] = await rows<{ t: unknown }>(sql`SELECT tools_config AS t FROM agent_configs WHERE user_id = ${bare.uid}`);
    assert.equal(untouched.t, null);
    await db.execute(sql`DELETE FROM agent_configs WHERE user_id = ${bare.uid}`);
    assert.deepEqual(await setTileTogglesSyncingTools(bare.uid, { calendar: false }), { calendar: false, customers: true, orders: true });
    assert.deepEqual(await getTileToggles(bare.uid), { calendar: false, customers: true, orders: true });
    return "the tools and the tiles of one account";
  });

  await section("create", async () => {
    const list = await ten("reception");
    const answers = await together("create", list.map((a) => create(a, { voiceId: "voice-101" })));
    for (const r of answers) {
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.ok((await connector((r.body.connector as { id: string }).id)).voice, "the voice stored with the connector");
    }
    return "ten connectors, each with its voice";
  });

  await section("edit", async () => {
    const list = await withAgents("reception");
    const edit = await together("edit", list.map((c, i) => patchConnector(tenant(c.uid), c.cid, P({ name: `Bot ${i}`, voiceConfig: { voiceId: "voice-101" } }), check)));
    for (const [i, r] of edit.entries()) {
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const row = await connector(list[i].cid);
      assert.deepEqual([row.name, row.voice?.engine], [`Bot ${i}`, "auto"]);
    }
    const pinned = await together("edit, an engine", list.map((c) => patchConnector(admin(c.uid), c.cid, P({ voiceConfig: { engine: "openai", voiceId: "voice-101" } }), check)));
    for (const [i, r] of pinned.entries()) {
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal((await connector(list[i].cid)).voice?.engine, "openai");
    }
    return "ten connectors, then with an engine";
  });

  await section("save", async () => {
    const list = await withAgents("vox");
    const bodies: unknown[] = [];
    for (const c of list) {
      const v = (await (await getConnectorVoice({ userId: c.uid, connectorId: c.cid, viewer: "tenant", site: "vox" }, connectorVoiceDbDeps)).json()) as { engineTag: string; ifMatch: string };
      bodies.push({ agent: { name: "Saved" }, voice: { profile: { style: { speed: 3 } }, engineTag: v.engineTag, ifMatch: v.ifMatch } });
    }
    const save = (c: { uid: string; cid: string }, body: unknown) =>
      voxAgentSave(new NextRequest(`http://localhost/api/vox/connectors/${c.cid}/save`, { method: "PATCH", body: JSON.stringify(body), headers: { "content-type": "application/json" } }), c.cid, {
        gate: async () => ({ ok: true, actor: tenant(c.uid) }),
        siteRefusal: async () => null,
        patch: (a, cid, p, step) => patchConnector(a, cid, p, check, step),
        accountSite: voiceAccountSite,
        voice: connectorVoiceDbDeps,
        writeIn: connectorVoiceWriteIn,
      });
    const answers = await together("save", list.map((c, i) => save(c, bodies[i])));
    for (const [i, r] of answers.entries()) {
      assert.equal(r.status, 200, await r.text());
      const row = await connector(list[i].cid);
      assert.deepEqual([row.name, row.voice?.style], ["Saved", { speed: 3 }], "the agent and its voice");
    }
    return "ten agents, each with its voice, in one request";
  });

  await section("verify", async () => {
    await setSetting(SETTING_KEYS.ONBOARDING_TEMPLATE_BY_PLAN, JSON.stringify({ premium: "Mock template." }));
    const users = TEN.map((i) => id(0xb000 + i));
    for (const [i, uid] of users.entries()) {
      await db.execute(sql`INSERT INTO users (id, email, password_hash, display_name, role, subscription_plan, subscription_status, email_verified, site, locale)
        VALUES (${uid}, ${`new-${i}@saved-together.example.test`}, '', '', 'user', 'premium', 'trialing', false, 'reception', 'en')`);
    }
    const answers = await together("verify", users.map((uid) => verifyAccount(uid, "reception", "mock-hash")));
    assert.ok(answers.every(Boolean));
    const seeded = await rows<{ instructions: string }>(sql`SELECT instructions FROM agent_configs c JOIN users u ON u.id = c.user_id WHERE u.email LIKE 'new-%' AND u.email_verified`);
    assert.equal(seeded.length, 10);
    assert.ok(seeded.every((r) => r.instructions.includes("Mock template.")), "each seeded with the stored template");
    return "ten accounts, each with its seed";
  });

  await section("unread", async () => {
    const [c] = await withAgents("reception");
    const { decide } = choiceEngineDeps;
    let asked = 0;
    choiceEngineDeps.decide = async (_userId, _config, on) => {
      asked++;
      await (on ?? db).execute(sql`SELECT no_such_column FROM app_settings`);
      throw new Error("unreachable");
    };
    try {
      const r = await patchConnector(tenant(c.uid), c.cid, P({ name: "Kept", voiceConfig: { voiceId: "voice-101" } }), check);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.ok(asked > 0, "the setting was asked for");
    } finally {
      choiceEngineDeps.decide = decide;
    }
    const row = await connector(c.cid);
    assert.equal(row.name, "Kept");
    assert.ok(row.voice, "the voice saved");
    return "the connector and its voice saved all the same";
  });

  assert.ok(ran > 0, `no section named ${only}`);
  await voiceChoiceAlertsSettled();
  console.log("tool-settings-saved-together-db: all passed");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
