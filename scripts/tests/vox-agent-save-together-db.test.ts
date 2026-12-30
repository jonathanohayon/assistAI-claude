// PATCH /api/vox/connectors/[id]/save: the agent and its voice are saved both
// or neither. Against a THROWAWAY Postgres, through the REAL route; a failure
// is a real one, raised by a trigger of this test.
//   1. every case (a save, a refusal, a failure at each step up to the commit,
//      another change made before the save): the answer, the events, the limit's
//      count and the stored row are those RECORDED on 7c268ddc
//      (fixtures/vox-agent-save/answers-7c268ddc.json), and the row holds the
//      new name AND the new voice, or neither;
//   2. the same failures, and the same other changes, coming between the
//      voice's checks and the write: the same recorded answers;
//   3. two saves of one agent at the same moment, ROUNDS times: one is kept,
//      the agent and the voice of the same save; the other is told.
//      A failure of the voice's own part is compared with what the voice's own
//      route (PATCH /api/vox/connectors/[id]/voice) answers to it there.
// The record: RECORD=<file> bash scripts/vox-agent-save-together-db.sh, on
// 7c268ddc with this file, its script and nothing else added.
// Plain `npm test` skips it. Run it with:  bash scripts/vox-agent-save-together-db.sh
// Only a 127.0.0.1/localhost URL; mock data only (example.test, +1555).

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const url = process.env.VOX_AGENT_SAVE_TOGETHER_DB_TEST_URL;
if (!url) {
  console.log("skip: vox agent save together DB part (no VOX_AGENT_SAVE_TOGETHER_DB_TEST_URL — see scripts/vox-agent-save-together-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|XAI|EMAIL_FROM|TAMARAVOX|AGENT_WEBHOOK/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
if (!(globalThis as { __connectorsWriteHooks?: boolean }).__connectorsWriteHooks) throw new Error("module hooks missing: run through scripts/vox-agent-save-together-db.sh");
process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "mock-internal-secret";
process.env.CONNECTORS_WRITE = "on";
process.env.CLIENT_AGENT = "all";
// A MOCK sealing key (32 bytes of 0x07), this process only.
process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.SECRETS_KEY_ID = "mockat";

globalThis.fetch = (async () => {
  throw new Error("test: no network");
}) as typeof fetch;

const RECORD = process.env.RECORD || "";
const ANSWERS = new URL("./fixtures/vox-agent-save/answers-7c268ddc.json", import.meta.url).pathname;
const ROUNDS = 100;

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const A = id(0xa1); // vox
const B = id(0xb1); // vox, another account
const L = id(0xc1); // vox, the account's agent not converted yet
const K = id(0x1001);
const OF_B = id(0x1002);
const LIMIT_KEY = "rate_limit:connector_voice_save";
const g = globalThis as { __campgateSession?: { user: { id: string; email?: string } } | null };
type Json = Record<string, unknown>;
type Outcome = { status: number; body: unknown; events: unknown[]; counted: number; row: { name: string; enabled: boolean; mode: string; voice: string | null; deleted: boolean } };

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { DEFAULT_VOICE } = await import("../../lib/voice/contract");
  const { sealSecret } = await import("../../lib/crypto/secret-box");
  const { PATCH } = await import("../../app/api/vox/connectors/[id]/save/route");
  const { GET, PATCH: VOICE_PATCH } = await import("../../app/api/vox/connectors/[id]/voice/route");
  const { voxAgentSave } = await import("../../lib/connectors/agent-save");
  const { connectorsWriteGate } = await import("../../lib/connectors/route-gate");
  const { patchConnector } = await import("../../lib/connectors/write");
  const { connectorVoiceDbDeps, connectorVoiceWriteIn, voiceAccountSite } = await import("../../lib/voice/connector-voice-deps");

  const run = (text: string) => db.execute(sql.raw(text));
  const rows = async <T>(q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown;
    return [...(Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? []))] as T[];
  };
  const as = (uid: string) => {
    g.__campgateSession = { user: { id: uid, email: `${uid.slice(-4)}@example.test` } };
  };

  // ── Seed (mock only) ─────────────────────────────────────────────────
  const tools = (own: boolean) =>
    JSON.stringify({
      version: 1,
      booking: { enabled: true, defaultDurationMinutes: null, minNoticeMinutes: null },
      contacts: { enabled: true },
      transfer: { enabled: false, when: "always" },
      orders: { enabled: false, ask: "" },
      clientAgent: { enabled: own, url: own ? "https://bot.example.com/first" : "", mode: "lead", secret: own ? sealSecret("mock-first-secret") : null },
    });
  for (const [uid, n] of [[A, 1], [B, 2], [L, 3]] as const) {
    await db.execute(sql`INSERT INTO users (id, email, password_hash, display_name, role, subscription_plan, subscription_status, email_verified, site)
      VALUES (${uid}, ${`${uid.slice(-4)}@save-together.example.test`}, 'x', 'Mock', 'user', 'premium', 'active', true, 'vox')`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, agent_name, voice, primary_language, tools_config)
      VALUES (${uid}, 'Mock instructions.', 'Hello, Mock here.', 'Mock', 'marin', 'fr', ${tools(uid === L)}::jsonb)`);
    await db.execute(sql`INSERT INTO phone_numbers (id, user_id, phone_number) VALUES (${id(0x500 + n)}, ${uid}, ${`+1555820100${n}`})`);
  }
  const sealed = sealSecret("mock-connector-secret");
  const seed = async (cid: string, uid: string, number: string) => {
    await db.execute(sql`DELETE FROM connectors WHERE id = ${cid}`);
    await db.execute(sql`INSERT INTO connectors (id, user_id, name, url, mode, secret, phone_number_id, enabled, voice_config)
      VALUES (${cid}, ${uid}, 'Mock bot', 'https://bot.example.com/hook', 'voice', ${sealed}, ${number}, true, NULL)`);
  };
  await seed(OF_B, B, id(0x502));

  // ── What a case can set up ────────────────────────────────────────────
  // A sequence keeps its count when a transaction is undone: `nth` = the nth time the statement comes.
  await run(`CREATE SEQUENCE mock_nth;
    CREATE FUNCTION mock_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF nextval('mock_nth') = TG_ARGV[0]::int THEN RAISE EXCEPTION 'mock failure'; END IF; RETURN NEW; END $$;`);
  const NAME = "WHEN (OLD.name IS DISTINCT FROM NEW.name)";
  const VOICE = "WHEN (OLD.voice_config IS DISTINCT FROM NEW.voice_config)";
  const FAIL = {
    "before the agent's write": (n: number) => `CREATE TRIGGER mock_t BEFORE UPDATE ON connectors FOR EACH ROW ${NAME} EXECUTE FUNCTION mock_fail(${n})`,
    "after the agent's write": (n: number) => `CREATE TRIGGER mock_t AFTER UPDATE ON connectors FOR EACH ROW ${NAME} EXECUTE FUNCTION mock_fail(${n})`,
    "at the voice's write": (n: number) => `CREATE TRIGGER mock_t BEFORE UPDATE ON connectors FOR EACH ROW ${VOICE} EXECUTE FUNCTION mock_fail(${n})`,
    "at the commit": (n: number) => `CREATE CONSTRAINT TRIGGER mock_t AFTER UPDATE ON connectors DEFERRABLE INITIALLY DEFERRED FOR EACH ROW ${VOICE} EXECUTE FUNCTION mock_fail(${n})`,
    "at the limit's count": (n: number) => `CREATE TRIGGER mock_t BEFORE UPDATE ON app_settings FOR EACH ROW WHEN (NEW.key = '${LIMIT_KEY}') EXECUTE FUNCTION mock_fail(${n})`,
  };
  const VOICE_PART = ["at the voice's write", "at the limit's count"];
  const OTHER = {
    renamed: `UPDATE connectors SET name = 'Other', mode = 'lead', enabled = false WHERE id = '${K}'`,
    deleted: `UPDATE connectors SET deleted_at = now(), phone_number_id = NULL WHERE id = '${K}'`,
    "its voice changed": `UPDATE connectors SET voice_config = '${JSON.stringify({ ...DEFAULT_VOICE, patience: 5 })}'::jsonb WHERE id = '${K}'`,
  };

  // ── One save, and all it left ─────────────────────────────────────────
  const voiceView = async (cid: string) => (await (await GET(new Request("http://localhost/x"), { params: Promise.resolve({ id: cid }) })).json()) as { engineTag: string; ifMatch: string };
  const request = (cid: string, body: unknown) =>
    new NextRequest(`http://localhost/api/vox/connectors/${cid}/save`, { method: "PATCH", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
  const save = async (cid: string, body: unknown, handler = PATCH) => {
    let res: Response;
    try {
      res = await handler(request(cid, body), { params: Promise.resolve({ id: cid }) });
    } catch {
      return { status: 500, body: "thrown" }; // the site answers its 500
    }
    const text = await res.text();
    return { status: res.status, body: text ? (JSON.parse(text) as unknown) : text };
  };
  /** The route, with another change made by somebody else before or after the voice's checks. */
  const withChange =
    (change: { beforeChecks?: () => Promise<unknown>; afterChecks?: () => Promise<unknown> }): typeof PATCH =>
    async (req, ctx) =>
      voxAgentSave(req, (await ctx.params).id, {
        gate: connectorsWriteGate,
        siteRefusal: async () => null,
        patch: (a, cid, p, step) =>
          patchConnector(a, cid, p, undefined, step && {
            prepare: async () => {
              await change.beforeChecks?.();
              const r = await step.prepare();
              await change.afterChecks?.();
              return r;
            },
            write: (tx, connectorId) => step.write(tx, connectorId),
          }),
        accountSite: voiceAccountSite,
        voice: connectorVoiceDbDeps,
        writeIn: connectorVoiceWriteIn,
      });
  /** Dates and the one-time secret differ from run to run: replaced, everything else as answered. */
  const steady = (v: unknown): unknown =>
    JSON.parse(JSON.stringify(v ?? null, (k, x: unknown) => (k === "generatedSecret" ? "<secret>" : typeof x === "string" && /^\d{4}-\d\d-\d\dT/.test(x) ? "<date>" : x)));
  const stored = async (cid: string) =>
    (await rows<Outcome["row"]>(sql`SELECT name, enabled, mode, voice_config::text AS voice, deleted_at IS NOT NULL AS deleted FROM connectors WHERE id = ${cid}`))[0];
  const counted = async () => {
    const [r] = await rows<{ value: string }>(sql`SELECT value FROM app_settings WHERE key = ${LIMIT_KEY}`);
    return (r?.value.match(/\b\d{13}\b/g) ?? []).length;
  };

  type Case = { fail?: string; other?: string; between?: string; cid?: string; agent?: Json; voice?: (v: { engineTag: string; ifMatch: string }) => Json; full?: true; voicePart?: true };
  const outcome = async (c: Case): Promise<Outcome> => {
    as(A);
    await seed(K, A, id(0x501));
    const cid = c.cid ?? K;
    const v = await voiceView(K);
    await run(`DELETE FROM events; DELETE FROM app_settings WHERE key = '${LIMIT_KEY}'; ALTER SEQUENCE mock_nth RESTART`);
    if (c.full) {
      const { consumeRateLimit } = await import("../../lib/rate-limit-db");
      for (let i = 0; i < 30; i++) await consumeRateLimit({ bucket: "connector_voice_save", accountId: A, windowMs: 600_000, perAccount: 30, global: 2000 });
    }
    if (c.other) await run(c.other);
    if (c.fail) await run(c.fail);
    const before = await counted();
    const voice = { profile: { style: { speed: 3 } }, engineTag: v.engineTag, ifMatch: v.ifMatch };
    const answer =
      RECORD && c.voicePart
        ? await save(cid, voice, VOICE_PATCH as unknown as typeof PATCH)
        : await save(cid, { agent: { name: "Saved", ...c.agent }, voice: c.voice ? c.voice(v) : voice }, c.between ? withChange({ afterChecks: () => run(c.between!) }) : PATCH);
    await run("SET client_min_messages = warning; DROP TRIGGER IF EXISTS mock_t ON connectors; DROP TRIGGER IF EXISTS mock_t ON app_settings");
    const events = await rows<Json>(sql`SELECT level, source, event, message, user_id, metadata FROM events ORDER BY event, message`);
    return { ...answer, body: steady(answer.body), events: steady(events) as unknown[], counted: (await counted()) - before, row: await stored(cid) };
  };

  // ── 1. The recorded cases ─────────────────────────────────────────────
  const cases: Record<string, Case> = {
    saved: {},
    "saved, a new secret": { agent: { rotateSecret: true, enabled: false } },
    "refused: another account's agent": { cid: OF_B },
    "refused: an address that is not allowed": { agent: { url: "https://127.0.0.1/hook" } },
    "refused: an unknown voice": { voice: (v) => ({ profile: { voiceId: "nobody" }, engineTag: v.engineTag, ifMatch: v.ifMatch }) },
    "refused: another engine": { voice: (v) => ({ profile: {}, engineTag: "other", ifMatch: v.ifMatch }) },
    "refused: a voice read before a change": { voice: (v) => ({ profile: {}, engineTag: v.engineTag, ifMatch: "older" }) },
    "refused: a malformed voice": { voice: () => ({ profile: {} }) },
    "refused: the limit reached": { full: true },
    ...Object.fromEntries(Object.entries(FAIL).map(([k, t]) => [`failed: ${k}`, { fail: t(1), ...(VOICE_PART.includes(k) ? { voicePart: true as const } : {}) }])),
    ...Object.fromEntries(Object.entries(OTHER).map(([k, t]) => [`another change first: ${k}`, { other: t }])),
  };

  const KEPT = { name: "Mock bot", voice: null };
  const bothOrNeither = (name: string, o: Outcome) => {
    const isSaved = o.status === 200;
    const voiceSaved = !!o.row.voice?.includes('"speed": 3');
    assert.deepEqual([o.row.name === "Saved", voiceSaved], [isSaved, isSaved], `${name}: the agent and the voice, both or neither (${o.status})`);
  };
  const answers: Record<string, Outcome> = {};
  for (const [name, c] of Object.entries(cases)) {
    answers[name] = await outcome(c);
    bothOrNeither(name, answers[name]);
    if (!c.other && !c.cid && answers[name].status !== 200) assert.deepEqual({ name: answers[name].row.name, voice: answers[name].row.voice }, KEPT, `${name}: as before`);
  }

  // The account's agent not converted yet: its conversion is undone with the refusal.
  const first = async (handler = PATCH) => {
    as(L);
    await run("DELETE FROM events");
    const v = await (async () => (as(A), await seed(K, A, id(0x501)), await voiceView(K)))();
    as(L);
    const answer = await save("legacy", { agent: { name: "Saved", acknowledgeLegacyConversion: true }, voice: { profile: { style: { speed: 3 } }, engineTag: v.engineTag, ifMatch: v.ifMatch } }, handler);
    const own = await rows<{ name: string }>(sql`SELECT name FROM connectors WHERE user_id = ${L} ORDER BY created_at`);
    const events = await rows<Json>(sql`SELECT event, user_id FROM events ORDER BY event`);
    return { ...answer, body: steady(answer.body), events: steady(events) as unknown[], own };
  };
  const converting = await first();
  assert.deepEqual(converting.own, [], "nothing converted");

  if (RECORD) {
    writeFileSync(RECORD, `${JSON.stringify({ cases: answers, converting }, null, 1)}\n`);
    console.log(`recorded: ${Object.keys(answers).length + 1} answers`);
    process.exit(0);
  }
  const recorded = JSON.parse(readFileSync(ANSWERS, "utf8")) as { cases: Record<string, Outcome>; converting: unknown };
  assert.deepEqual(Object.keys(answers), Object.keys(recorded.cases), "the same cases");
  for (const name of Object.keys(answers)) assert.deepEqual(answers[name], recorded.cases[name], `${name}: as recorded`);
  assert.deepEqual(converting, recorded.converting, "an agent not converted yet: as recorded");
  console.log(`ok: 1. ${Object.keys(answers).length + 1} cases: answer, events, count and row as recorded; both or neither`);

  // ── 2. Between the voice's checks and the write ───────────────────────
  const late: [string, Case, string][] = [
    ["before the agent's write", { fail: FAIL["before the agent's write"](2) }, "failed: before the agent's write"],
    ["after the agent's write", { fail: FAIL["after the agent's write"](2) }, "failed: after the agent's write"],
    ...Object.entries(OTHER).map(([k, t]): [string, Case, string] => [k, { between: t }, `another change first: ${k}`]),
  ];
  for (const [name, c, like] of late) {
    const o = await outcome(c);
    const want = recorded.cases[like];
    bothOrNeither(`late, ${name}`, o);
    assert.deepEqual([o.status, o.body, o.events, o.row], [want.status, want.body, want.events, want.row], `late, ${name}: as recorded for « ${like} »`);
    assert.equal(o.counted, 1, `late, ${name}: counted once`);
  }
  {
    // Somebody else converts the account's agent while this save is checked.
    const o = await first(
      withChange({
        beforeChecks: async () => {
          const other = await patchConnector({ userId: L, sessionIsAdmin: false, viaAsUserId: false }, "legacy", { name: "Other", rotateSecret: false, acknowledgeLegacyConversion: true });
          assert.equal(other.status, 200, JSON.stringify(other.body));
          await run("DELETE FROM events");
        },
      }),
    );
    assert.deepEqual(o.own, [{ name: "Other" }], "one conversion, the other one's, untouched");
    assert.deepEqual({ ...o, own: [] }, recorded.converting, "late, converted by somebody else: as recorded");
  }
  console.log(`ok: 2. ${late.length + 1} failures and other changes between the checks and the write: as recorded, counted and logged once`);

  // ── 3. Two saves at the same moment ───────────────────────────────────
  {
    as(A);
    const kept: Record<string, number> = { One: 0, Two: 0 };
    for (let i = 0; i < ROUNDS; i++) {
      await seed(K, A, id(0x501));
      await run(`DELETE FROM events; DELETE FROM app_settings WHERE key = '${LIMIT_KEY}'`);
      const v = await voiceView(K);
      const body = (name: string, speed: number) => ({ agent: { name }, voice: { profile: { style: { speed } }, engineTag: v.engineTag, ifMatch: v.ifMatch } });
      const pair = [body("One", 3), body("Two", 4)];
      const [one, two] = await Promise.all((i % 2 ? [1, 0] : [0, 1]).map((n) => save(K, pair[n]).then((r) => ({ n, ...r })))).then((r) => r.sort((x, y) => x.n - y.n));
      assert.deepEqual([one.status, two.status].sort(), [200, 409], `round ${i}: one kept, the other told`);
      const winner = one.status === 200 ? pair[0] : pair[1];
      const loser = (one.status === 200 ? two : one).body as Json;
      assert.equal(loser.error, "stale");
      const row = await stored(K);
      assert.deepEqual([row.name, (JSON.parse(row.voice!) as { style: unknown }).style], [winner.agent.name, winner.voice.profile.style], `round ${i}: the agent and the voice of the same save`);
      assert.equal(await counted(), 2, `round ${i}: each counted once`);
      const [{ n }] = await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM events WHERE event = 'connector_updated'`);
      assert.equal(n, 1, `round ${i}: one edit logged`);
      kept[winner.agent.name]++;
    }
    assert.ok(kept.One > 0 && kept.Two > 0, `both orders seen (${JSON.stringify(kept)})`);
    console.log(`ok: 3. two saves at the same moment, ${ROUNDS} times (${kept.One} / ${kept.Two}): the agent and the voice of the same save`);
  }
  console.log("vox-agent-save-together-db: all passed");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
