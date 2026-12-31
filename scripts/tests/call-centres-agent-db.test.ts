// The internal call-centres API's agent route on a THROWAWAY Postgres: the
// real exported handlers, sessions and storage. Around them, the same address
// holds a reception account with agents of its own (every stored mission, and
// one carrying the app's mark), and a call-centres account has an agent the
// app did not make. What the shared readers say of those is compared before
// and after.
// Plain `npm test` skips it. Run it with:  bash scripts/call-centres-agent-db.sh
// Only a 127.0.0.1/localhost URL is accepted. Mock data only (example.com).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { full, largest, sale, VOICE } from "./lib/call-centres-agent-samples";

const url = process.env.CALL_CENTRES_AGENT_DB_URL;
if (!url) {
  console.log("skip: call-centres agent DB part (no CALL_CENTRES_AGENT_DB_URL — see scripts/call-centres-agent-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE_CLIENT)|OPENAI|REALTIME_API_KEY|EMAIL_FROM/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
type Ambient = { session: { user: { id: string } } | null; headers: Record<string, string>; reads: string[] };
const ambient = (globalThis as unknown as { __ccAmbient?: Ambient }).__ccAmbient!;
if (!ambient) throw new Error("module hooks missing: run through scripts/call-centres-agent-db.sh");
globalThis.fetch = (async () => {
  throw new Error("network is disabled in this test");
}) as typeof fetch;

const SECRET = "mock-secret-0123456789-0123456789-abc";
const INTERNAL = "mock-internal-secret";
process.env.DATABASE_URL = url;
process.env.AUTH_SECRET = "db-test-secret-not-a-real-one";
process.env.CALL_CENTRES_API_SECRET = SECRET;
process.env.INTERNAL_SECRET = INTERNAL;
process.env.SITES_LIVE = "leads";

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const [ONE, TWO, RECEPTION, ADMIN, GONE] = [0xa01, 0xa02, 0xa03, 0xa04, 0xa05].map(id);
const [OLD_AGENT, MARKED] = [0xb01, 0xb02].map(id);
const HASH = "mock-hash-never-compared";
const EMAIL = "same@example.com";

type Row = Record<string, unknown>;
type Answer = { status: number; json: Row };

async function main() {
  const { NextRequest } = await import("next/server");
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { newSession } = await import("../../lib/call-centres-api/session-token");
  const { MAX_AGENT_BODY_BYTES } = await import("../../lib/call-centres-api/agent-input");
  const { openingRules, openingSentence } = await import("../../lib/call-centres-api/opening");
  const store = await import("../../lib/call-centres-api/agent");
  const { passwordFingerprint } = await import("../../lib/auth/password-fingerprint");
  const { handleOutboundTestConfig } = await import("../../lib/agent/session-config/outbound-test");
  const { currentAgentMission } = await import("../../lib/mission/store");
  const { SALES_MISSIONS } = await import("../../lib/mission/contract");
  const route = (await import("../../app/api/internal/call-centres/v1/agent/route")) as Record<"GET" | "POST", (r: InstanceType<typeof NextRequest>) => Promise<Response>>;

  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as Row[] | { rows: Row[] };
    return Array.isArray(r) ? r : r.rows;
  };
  const token = (uid: string, hash = HASH) => newSession(uid, passwordFingerprint(hash)).session;
  const call = async (method: "GET" | "POST", session: string | null, body?: BodyInit, headers: Record<string, string> = {}): Promise<Answer> => {
    ambient.session = { user: { id: RECEPTION } };
    ambient.reads = [];
    const res = await route[method](
      new NextRequest(`https://app.example.com/api/internal/call-centres/v1/agent?asUserId=${RECEPTION}`, {
        method,
        headers: { "x-cc-secret": SECRET, ...(session === null ? {} : { "x-cc-session": session }), ...headers },
        body,
      }),
    );
    assert.deepEqual(ambient.reads, [], "the browser session and the ambient headers are not read");
    assert.equal(res.headers.get("cache-control"), "no-store");
    const text = await res.text();
    return { status: res.status, json: text ? (JSON.parse(text) as Row) : {} };
  };
  const read = (uid: string) => call("GET", token(uid));
  const save = (uid: string, agent: unknown, pausing: unknown = null, headers: Record<string, string> = {}) =>
    call("POST", token(uid), JSON.stringify({ agent, pausing, userId: RECEPTION, id: OLD_AGENT }), headers);
  const refused = (error: string, status = 400, more: Row = {}) => ({ status, json: { error, ...more } });
  const NONE = { status: 200, json: { agent: null } };
  const agentOf = (a: Answer) => {
    assert.equal(a.status, 200, JSON.stringify(a.json).slice(0, 200));
    return a.json.agent as Row;
  };
  const content = ({ id: _i, updatedAt: _u, ...rest }: Row) => (void [_i, _u], rest);
  const appAgents = async (uid: string) => Number((await rows(sql`SELECT count(*)::int AS n FROM outbound_agents WHERE user_id = ${uid} AND mission ->> 'app' IS NOT NULL`))[0].n);

  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified, site, locale) VALUES
    (${ONE}, ${EMAIL}, ${HASH}, 'user', true, 'leads', 'fr'),
    (${TWO}, 'two@example.com', ${HASH}, 'user', true, 'leads', 'en'),
    (${RECEPTION}, ${EMAIL}, ${HASH}, 'user', true, 'reception', 'he'),
    (${ADMIN}, 'admin@example.com', ${HASH}, 'admin', true, 'leads', 'fr'),
    (${GONE}, 'gone@example.com', ${HASH}, 'user', true, 'leads', 'fr')`);
  // Agents the app must leave alone.
  const missions: (object | null)[] = [null, ...SALES_MISSIONS.map((kind) => ({ version: 1, kind, cold: false })), { version: 1, kind: "qualify_lead", cold: true }];
  for (const [i, m] of missions.entries()) {
    await db.execute(sql`INSERT INTO outbound_agents (id, user_id, name, agent_name, language, instructions, mission) VALUES
      (${id(0xc00 + i)}, ${RECEPTION}, 'Mock', 'Dana', 'he', 'Mock instructions', ${m === null ? null : JSON.stringify(m)}::jsonb)`);
  }
  await db.execute(sql`INSERT INTO outbound_agents (id, user_id, name, mission, created_at) VALUES
    (${OLD_AGENT}, ${ONE}, 'Made elsewhere', '{"version":1,"kind":"other","cold":false}'::jsonb, now() - interval '1 day')`);

  /** The rows as stored (xmin changes at any write), what the shared reader says, and what a call reads. */
  const others = async () => {
    const list = await rows(sql`SELECT a.*, a.mission::text AS stored, a.xmin::text AS x FROM outbound_agents a WHERE user_id = ${RECEPTION} OR id = ${OLD_AGENT} ORDER BY id`);
    const served = [];
    for (const a of list) {
      const c = await config(String(a.id));
      served.push({ ...c, updatedAt: null });
    }
    return JSON.stringify({ list, read: list.map((a) => currentAgentMission(a.mission)), served });
  };
  const config = async (agentId: string): Promise<Row> => {
    const res = await handleOutboundTestConfig(new NextRequest(`https://x.example.com/?agentId=${agentId}`, { headers: { "x-internal-secret": INTERNAL } }));
    assert.equal(res.status, 200);
    return (await res.json()) as Row;
  };
  const untouched = await others();

  // ── 1. Before the body: the secret, the site, the session, the account ──
  {
    const junk = "not json";
    for (const method of ["GET", "POST"] as const) {
      const body = method === "GET" ? undefined : junk;
      assert.deepEqual(await call(method, token(ONE), body, { "x-cc-secret": "" }), { status: 404, json: {} }, "missing secret");
      process.env.SITES_LIVE = "";
      assert.deepEqual(await call(method, token(ONE), body), refused("unavailable", 503), "closed site");
      process.env.SITES_LIVE = "leads";
      for (const [why, session] of [
        ["none", null], ["changed", `${token(ONE)}x`], ["reception", token(RECEPTION)], ["admin", token(ADMIN)], ["old password", token(ONE, "before")], ["unknown", token(id(0xfff))],
      ] as const) {
        assert.deepEqual(await call(method, session, body, { "x-cc-expected-account": TWO }), refused("signed_out", 401), `${method}, session: ${why}`);
      }
      assert.deepEqual(await call(method, token(ONE), body, { "x-cc-expected-account": TWO }), refused("account_changed", 409), `${method}: the account before the body`);
    }
    for (const body of [junk, "[]", "{}", '{"agent":null,"pausing":null}', '{"agent":[],"pausing":null}', JSON.stringify({ agent: sale() })]) {
      assert.deepEqual(await call("POST", token(ONE), body), refused("invalid_request"), body.slice(0, 40));
    }
    for (const pausing of [-1, 1.5, "1", true, [], {}, 1e300]) assert.deepEqual(await save(ONE, sale(), pausing), refused("invalid_request"), `pausing ${JSON.stringify(pausing)}`);
    assert.deepEqual(await save(ONE, sale({ purpose: "x" })), refused("invalid_agent"));
    assert.deepEqual(await save(ONE, full({ questions: [...(full().questions as object[]), {}] })), refused("question_invalid", 400, { question: 5 }));
    for (const over of [{ companyName: "Exemple\nJardins" }, { companyName: "Exemple {{name}}" }, { companyName: "\ue000" }, { greeting: "g".repeat(751) }]) assert.deepEqual(await save(ONE, full(over)), refused("invalid_agent"), JSON.stringify(over).slice(0, 60));
    for (const bad of ["a\0b", "a\ud83c"]) assert.deepEqual(await save(ONE, sale({ objective: bad })), refused("invalid_agent"));
    assert.equal(await appAgents(ONE), 0, "nothing was saved");
    assert.deepEqual(await read(ONE), NONE, "an agent made elsewhere is not the app's");
    console.log("ok: 404, 503, 401, 409, then the body: nothing saved");
  }

  // ── 2. Round trips, one row, two accounts ──────────────────────────────
  {
    const first = agentOf(await save(ONE, full()));
    assert.deepEqual(content(first), full());
    assert.deepEqual(agentOf(await read(ONE)), first);
    assert.deepEqual(await read(TWO), NONE, "another account sees none");

    const second = agentOf(await save(TWO, sale({ language: "en", questions: [{ label: "Owner?", type: "text", options: [], required: false }] })));
    assert.notEqual(second.id, first.id);
    assert.equal((second.questions as Row[])[0].key, "q1");
    assert.deepEqual(agentOf(await read(ONE)), first, "the first account's is as it was");

    // Saved again: the same agent, replaced whole; a removed key is not given again.
    const { questions } = full() as { questions: Row[] };
    const again = agentOf(await save(ONE, full({ purpose: "survey", goal: null, questions: [questions[1], { ...questions[3], key: undefined }], advanced: null, greeting: null }), 3, { "x-cc-expected-account": ONE }));
    assert.equal(again.id, first.id);
    assert.ok(Date.parse(String(again.updatedAt)) > Date.parse(String(first.updatedAt)));
    assert.deepEqual((again.questions as Row[]).map((x) => x.key), ["surface", "q4"]);
    assert.deepEqual([again.purpose, again.goal, again.greeting, again.advanced], ["survey", null, null, null]);
    assert.deepEqual(agentOf(await read(ONE)), again);
    assert.equal(await appAgents(ONE), 1);

    // The largest agent, sent as widely as JSON allows; one byte over the limit.
    const wide = JSON.stringify({ agent: largest(), pausing: null }).replace(/[^\0-\x7f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
    assert.deepEqual(content(agentOf(await call("POST", token(TWO), wide))), largest());
    assert.deepEqual(content(agentOf(await read(TWO))), largest());
    assert.equal((await call("POST", token(TWO), wide.padEnd(MAX_AGENT_BODY_BYTES))).status, 200, "a body at the limit");
    assert.deepEqual(await call("POST", token(TWO), wide.padEnd(MAX_AGENT_BODY_BYTES + 1)), refused("invalid_request"));
    const odd = sale({ companyName: "עברית \u202e e\u0301 \ufffe 🌿", objective: "\u0001\u2028\\\"'; --" });
    assert.deepEqual(content(agentOf(await save(TWO, odd))), odd);
    assert.equal(await appAgents(TWO), 1);
    console.log("ok: a full agent, the largest one and unusual texts read back as sent; one row per account");
  }

  // ── 3. What a call would read ──────────────────────────────────────────
  const FR = "Bonjour, je suis une intelligence artificielle, l’assistant vocal de l’entreprise Exemple Jardins.";
  const EN = "Hello, I’m an artificial intelligence, Exemple Jardins’s voice assistant.";
  {
    // Every route that prepares a call or a test, for one saved agent: the sentence first, exactly.
    const ROUTES = {
      campaign: await import("../../app/api/agent/campaign-config/route"),
      test: await import("../../app/api/agent/outbound-test-config/route"),
      session: await import("../../app/api/agent/session-config/route"),
    };
    const serve = async (route: keyof typeof ROUTES, query: string) => {
      const res = await ROUTES[route].GET(new NextRequest(`https://x.example.com/?${query}`, { headers: { "x-internal-secret": INTERNAL } }));
      assert.equal(res.status, 200, `${route} ${query}`);
      return (await res.json()) as Row & { greetingInstructions: string; instructions: string };
    };
    const [campaign, contact] = [0xe01, 0xe02].map(id);
    await db.execute(sql`INSERT INTO campaigns (id, user_id, name) VALUES (${campaign}, ${ONE}, 'Mock')`);
    await db.execute(sql`INSERT INTO campaign_contacts (id, campaign_id, user_id, phone_number, contact_name, status) VALUES (${contact}, ${campaign}, ${ONE}, '+33100000001', 'Dana', 'calling')`);
    const column = async (agentId: string) => (await rows(sql`SELECT greeting FROM outbound_agents WHERE id = ${agentId}`))[0].greeting;
    for (const [language, companyName, sentence] of [
      ["fr", "Exemple Jardins", FR], ["fr", "Autre Exemple", FR.replace("Exemple Jardins", "Autre Exemple")], ["en", "Autre Exemple", EN.replace("Exemple Jardins", "Autre Exemple")], ["en", "Exemple Jardins", EN],
    ] as const) {
      for (const [greeting, heard, blank] of [[null, "", ""], ["Une minute ?", " Une minute ?", " Une minute ?"], ["Je parle à {{name}} ?", " Je parle à Dana ?", " Je parle à  ?"]] as const) {
        const saved = agentOf(await save(ONE, sale({ language, companyName, greeting })));
        assert.equal(saved.greeting, greeting);
        assert.equal(agentOf(await read(ONE)).greeting, greeting, "the owner's words, never the sentence");
        const stored = await column(String(saved.id));
        assert.equal(stored, greeting === null ? sentence : `${sentence} ${greeting}`);
        await save(ONE, sale({ language, companyName, greeting }));
        assert.equal(await column(String(saved.id)), stored, "saved twice: said once");
        await db.execute(sql`UPDATE campaigns SET agent_id = ${String(saved.id)} WHERE id = ${campaign}`);
        for (const [route, query, rest] of [
          ["campaign", `campaignId=${campaign}&contactId=${contact}`, heard], ["session", `origin=campaign&campaignId=${campaign}&contactId=${contact}`, heard],
          ["test", `agentId=${saved.id}`, blank], ["session", `origin=outbound_test&agentId=${saved.id}`, blank],
        ] as const) {
          const said = await serve(route, query);
          assert.equal(said.greetingInstructions, sentence + rest, `${route}, ${language}`);
          assert.ok(said.instructions.includes(openingRules(sentence)), `${route}, ${language}: the rules, whole`);
        }
      }
    }
    // The table shared with the app (its hash: call-centres-ai-sentence.test.ts), through the save, then as a test call reads it.
    const table = JSON.parse(readFileSync(new URL("./fixtures/ai-greeting.json", import.meta.url), "utf8")) as {
      greetings: { language: string; name: string; greeting: string; said: string }[];
      refused: { because: string; greeting: string }[];
      refusedNames: { because: string; name: string }[];
    };
    for (const { language, name, greeting, said } of table.greetings) {
      const saved = agentOf(await save(ONE, sale({ language, companyName: name, greeting })));
      assert.deepEqual([saved.greeting, await column(String(saved.id))], [greeting || null, said]);
      assert.equal((await serve("test", `agentId=${saved.id}`)).greetingInstructions, said);
    }
    for (const { because, greeting } of table.refused) assert.deepEqual(await save(ONE, sale({ greeting })), refused("invalid_agent"), because);
    for (const { because, name } of table.refusedNames) assert.deepEqual(await save(ONE, sale({ companyName: name })), refused("invalid_agent"), because);
    await db.execute(sql`DELETE FROM campaigns WHERE id = ${campaign}`);
    console.log("ok: every config of a call or a test starts with the fixed sentence, in both languages");
  }
  {
    // The variables of a campaign's texts, over everything a call is given: a value comes out as written, wherever it is put.
    const ROUTES = [await import("../../app/api/agent/campaign-config/route"), await import("../../app/api/agent/session-config/route")];
    const [agent, campaign, contact] = [0xf01, 0xf02, 0xf03].map(id);
    const EVERY = "[{{name}}|{{ Phone }}|{{ville}}|{{Date de visite}}|{{unknown}}]";
    await db.execute(sql`INSERT INTO outbound_agents (id, user_id, name, agent_name, language, greeting, instructions, knowledge) VALUES
      (${agent}, ${RECEPTION}, 'Mock', 'Dana', 'fr', ${`Greeting ${EVERY}`}, ${`Instructions ${EVERY}`}, ${`Knowledge ${EVERY}`})`);
    await db.execute(sql`INSERT INTO campaigns (id, user_id, name, agent_id, goal_preset, objective, success_criteria) VALUES
      (${campaign}, ${RECEPTION}, 'Mock', ${agent}, 'sales', ${`Objective ${EVERY}`}, ${`Success ${EVERY}`})`);
    await db.execute(sql`INSERT INTO campaign_contacts (id, campaign_id, user_id, phone_number) VALUES (${contact}, ${campaign}, ${RECEPTION}, 'mock')`);
    await db.execute(sql`INSERT INTO app_settings (key, value) VALUES ('campaign_goal_framings', ${JSON.stringify({ sales: `Framing ${EVERY}` })})`);
    const given = async (values: readonly [string, string, string, string]) => {
      const [name, phone, ville, date] = values;
      await db.execute(sql`UPDATE campaign_contacts SET contact_name = ${name}, phone_number = ${phone}, vars = ${JSON.stringify({ ville, "date de visite": date })}::jsonb WHERE id = ${contact}`);
      return Promise.all(
        ROUTES.map(async (route) => {
          const res = await route.GET(new NextRequest(`https://x.example.com/?origin=campaign&campaignId=${campaign}&contactId=${contact}`, { headers: { "x-internal-secret": INTERNAL } }));
          assert.equal(res.status, 200);
          const { updatedAt: _u, ...all } = (await res.json()) as Row;
          return void _u, all;
        }),
      );
    };
    const MARKS = ["<<1>>", "<<2>>", "<<3>>", "<<4>>"] as const;
    for (const withAgent of [true, false]) {
      await db.execute(sql`UPDATE campaigns SET agent_id = ${withAgent ? agent : null} WHERE id = ${campaign}`);
      const plain = await given(MARKS);
      for (const all of plain) {
        const said = `[${MARKS.join("|")}|{{unknown}}]`;
        assert.equal(all.greetingInstructions, withAgent ? `Greeting ${said}` : "");
        for (const part of ["Framing", "Tu appelles <<1>>.", "Objective", "Success", ...(withAgent ? ["Knowledge", "Instructions"] : [])]) assert.ok(String(all.instructions).includes(part.endsWith(".") ? part : `${part} ${said}`), part);
      }
      // Each value put where its mark was, and nothing else.
      const put = (v: unknown, values: readonly string[]): unknown =>
        typeof v === "string"
          ? v.split(/(<<\d>>)/).map((x) => (/^<<\d>>$/.test(x) ? values[Number(x[2]) - 1] : x)).join("")
          : Array.isArray(v)
            ? v.map((x) => put(x, values))
            : v && typeof v === "object"
              ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, put(x, values)]))
              : v;
      for (const values of [
        ["Ana", "+33199000001", "Lyon", "lundi"],
        ["{{name}}{{phone}}{{ville}}{{date de visite}}", "{{name}}{{phone}}{{ville}}{{date de visite}}", "{{name}}{{phone}}{{ville}}{{date de visite}}", "{{name}}{{phone}}{{ville}}{{date de visite}}"],
        ["{{ville}}", "{{date de visite}}", "{{phone}}", "{{name}}"],
        ["{{", "}}", "name}}", "{{phone"],
        ["$&", "$1", "$`", "$$"],
        ["{agent_name}", "{x}", "Ici ?", "\"\"\"\n\n"],
      ] as const) {
        assert.deepEqual(await given(values), plain.map((all) => put(all, values)), values.join(" "));
      }
      // Without a name: the same texts, without the line that says it.
      const nobody = ["", ...MARKS.slice(1)] as unknown as typeof MARKS;
      assert.deepEqual(await given(nobody), plain.map((all) => put({ ...all, instructions: String(all.instructions).replace("Tu appelles <<1>>.\n\n", "") }, nobody)), "no name");
    }
    await db.execute(sql`DELETE FROM campaigns WHERE id = ${campaign}`);
    await db.execute(sql`DELETE FROM outbound_agents WHERE id = ${agent}`);
    await db.execute(sql`DELETE FROM app_settings WHERE key = 'campaign_goal_framings'`);
    console.log("ok: everything a campaign's call is given holds a contact's values as written");
  }
  {
    const a = agentOf(await save(ONE, full()));
    const c = await config(String(a.id));
    const said = String(c.instructions);
    assert.deepEqual(
      { voice: c.voice, language: c.primaryLanguage, greeting: c.greetingInstructions, name: c.agentName, noise: c.noiseReductionLevel },
      { voice: "cedar", language: "fr", greeting: `${FR} Bonjour, ici Exemple Jardins.`, name: "Marc", noise: 3 },
    );
    for (const part of ["Tu t'appelles Marc", "Entreprise : Exemple Jardins", "Création de jardins.", "Ouvert le samedi.", "Reste bref.", "Ne dis jamais :\nUn prix."]) assert.ok(said.includes(part), part);
    const en = await config(String(agentOf(await save(ONE, sale({ language: "en", voice: { ...VOICE, voiceId: "dana" } }))).id));
    assert.deepEqual([en.voice, en.primaryLanguage, en.greetingInstructions, en.agentName], ["coral", "en", EN, "Dana"]);

    // The longest texts reach a test and a campaign's call whole, with what the core adds around them.
    const text = (name: string, n: number) => Array.from({ length: n / 10 }, (_, i) => `${name}${String(i).padStart(9, "0")}`).join("");
    const [companyName, offer, knowledge, instructions, neverSay] = [text("c", 120), text("o", 2000), text("k", 12_000), text("i", 4000), text("n", 2000)];
    const longest = String(agentOf(await save(ONE, full({ companyName, offer, neverSay, advanced: { ...(full().advanced as Row), knowledge, instructions } }))).id);
    const stored = (await rows(sql`SELECT knowledge, instructions FROM outbound_agents WHERE id = ${longest}`))[0] as { knowledge: string; instructions: string };
    assert.deepEqual([stored.knowledge.length, stored.instructions.length], [14_167, 6018 + 2 + openingRules(openingSentence("fr", companyName)!).length]);
    const { handleCampaignConfig } = await import("../../lib/agent/session-config/campaign");
    const [campaign, contact] = [0xd01, 0xd02].map(id);
    await db.execute(sql`INSERT INTO campaigns (id, user_id, name, agent_id) VALUES (${campaign}, ${ONE}, 'Mock', ${longest})`);
    await db.execute(sql`INSERT INTO campaign_contacts (id, campaign_id, user_id, phone_number, status) VALUES (${contact}, ${campaign}, ${ONE}, '+33100000001', 'calling')`);
    const served = await handleCampaignConfig(new NextRequest(`https://x.example.com/?campaignId=${campaign}&contactId=${contact}`, { headers: { "x-internal-secret": INTERNAL } }));
    assert.equal(served.status, 200);
    for (const [where, prompt] of [["test", (await config(longest)).instructions], ["campaign", ((await served.json()) as Row).instructions]]) {
      for (const whole of [stored.knowledge, stored.instructions]) assert.ok(String(prompt).includes(whole), `${where}: a text is cut or changed`);
    }
    await db.execute(sql`DELETE FROM campaigns WHERE id = ${campaign}`);

    // A text above today's limit, saved before it: read whole, refused on a save.
    const older = { ...(full().advanced as Row), knowledge: "x".repeat(20_000), instructions: "y".repeat(8000) };
    await db.execute(sql`UPDATE outbound_agents SET mission = jsonb_set(mission, '{advanced}', ${JSON.stringify(older)}::jsonb) WHERE id = ${longest}`);
    assert.deepEqual(agentOf(await read(ONE)).advanced, older);
    assert.deepEqual(await save(ONE, full({ advanced: older })), refused("invalid_agent"));
    assert.deepEqual(agentOf(await read(ONE)).advanced, older);
    console.log("ok: a call reads the saved voice, name, language, greeting and texts, the longest ones whole");
  }

  // ── 4. Simultaneous saves ──────────────────────────────────────────────
  {
    for (let round = 0; round < 8; round++) {
      await db.execute(sql`DELETE FROM outbound_agents WHERE user_id = ${TWO}`);
      const all = await Promise.all([1, 2, 3, 4, 5, 6].map((n) => save(TWO, sale({ companyName: `Company ${n}`, questions: [{ label: `Q${n}`, type: "text", options: [], required: false }] }))));
      const ids = new Set(all.map((x) => agentOf(x).id));
      assert.equal(ids.size, 1, "every save answers the same agent");
      assert.equal(await appAgents(TWO), 1, "and there is one");
      const keys = all.map((x) => (agentOf(x).questions as Row[])[0].key).sort();
      assert.deepEqual(keys, ["q1", "q2", "q3", "q4", "q5", "q6"], "each save saw the one before");
      const now = agentOf(await read(TWO));
      assert.ok(all.some((x) => JSON.stringify(agentOf(x)) === JSON.stringify(now)), "what is stored is one of the answers, whole");
    }
    console.log("ok: simultaneous first saves make one agent, one after the other");
  }

  // ── 5. Another site, a deleted account, an unreadable agent ─────────────
  {
    const valid = (await import("../../lib/call-centres-api/agent-input")).checkAgentInput(sale());
    assert.ok(valid.ok);
    assert.equal(await store.saveAgent(RECEPTION, valid.value), null, "the storage itself refuses another site's account");
    assert.equal(await appAgents(RECEPTION), 0);
    await db.execute(sql`DELETE FROM users WHERE id = ${GONE}`);
    assert.equal(await store.saveAgent(GONE, valid.value), null, "deleted since the session was read");

    // An agent carrying the mark, on the reception account of the same address.
    await db.execute(sql`INSERT INTO outbound_agents (id, user_id, name, mission, created_at)
      SELECT ${MARKED}, ${RECEPTION}, 'Marked', mission, now() - interval '9 days' FROM outbound_agents WHERE user_id = ${ONE} AND mission ->> 'app' IS NOT NULL`);
    const marked = async () => JSON.stringify(await rows(sql`SELECT a.*, a.xmin::text AS x FROM outbound_agents a WHERE id = ${MARKED}`));
    const before = await marked();
    assert.notEqual(agentOf(await read(ONE)).id, MARKED);
    assert.notEqual(agentOf(await save(ONE, full())).id, MARKED);
    await db.execute(sql`DELETE FROM outbound_agents WHERE user_id = ${TWO}`);
    assert.deepEqual(await read(TWO), NONE);
    assert.equal(await marked(), before);
    await db.execute(sql`DELETE FROM outbound_agents WHERE id = ${MARKED}`);

    // Never "no agent yet", never saved over.
    await save(TWO, sale());
    await db.execute(sql`UPDATE outbound_agents SET mission = '{"app":"call-centres","version":2}'::jsonb WHERE user_id = ${TWO}`);
    const quiet = console.error;
    console.error = () => {};
    assert.deepEqual(await read(TWO), refused("unavailable", 503));
    assert.deepEqual(await save(TWO, sale()), refused("unavailable", 503));
    console.error = quiet;
    console.log("ok: another site, a deleted account and an unreadable agent: nothing read, nothing written");
  }

  // ── 6. The dashboard's own route, and an account deleted while its save waits ──
  {
    const { PATCH } = (await import("../../app/api/dashboard/outbound-agents/[id]/route")) as unknown as {
      PATCH: (r: InstanceType<typeof NextRequest>, c: { params: Promise<{ id: string }> }) => Promise<Response>;
    };
    const patch = async (agentId: string, body: object) => {
      ambient.session = { user: { id: ADMIN } };
      const res = await PATCH(new NextRequest(`https://x.example.com/?asUserId=${ONE}`, { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id: agentId }) });
      return { status: res.status, json: (await res.json()) as Row };
    };
    const long = full({ advanced: largest().advanced, neverSay: "Un prix." });
    const saved = agentOf(await save(ONE, long));
    const served = async () => JSON.stringify({ ...(await config(String(saved.id))), updatedAt: null });
    const before = await served();
    for (const body of [{}, { name: "x" }, { mission: null }, { mission: { kind: "qualify_lead" } }]) assert.deepEqual(await patch(String(saved.id), body), refused("managed_in_app", 409));
    const { writeTools } = await import("../../lib/tools/write");
    const tools = async (agentId: string) => JSON.stringify((await rows(sql`SELECT tools_config, updated_at FROM outbound_agents WHERE id = ${agentId}`))[0]);
    const toolsBefore = await tools(String(saved.id));
    assert.deepEqual(await writeTools(ONE, String(saved.id), {}), { ok: false, status: 409, body: { error: "managed_in_app" } });
    assert.equal(await tools(String(saved.id)), toolsBefore);
    assert.deepEqual(agentOf(await read(ONE)), saved);
    assert.equal(await served(), before);
    // Any other agent of the account: edited as before.
    await db.execute(sql`INSERT INTO outbound_agents (id, user_id, name) VALUES (${id(0xb03)}, ${ONE}, 'Mock')`);
    const edited = await patch(id(0xb03), { agentName: "Renamed", mission: { kind: "qualify_lead" } });
    assert.deepEqual([edited.status, (edited.json.agent as Row).agentName], [200, "Renamed"]);

    assert.deepEqual(await writeTools(ONE, id(0xb03), {}), { ok: true });

    // Shown to its owner and to an admin. A campaign or a browser test made in
    // the dashboard (admins only: no plan has campaigns) takes any other agent.
    type Handler = (r: InstanceType<typeof NextRequest>, c?: { params: Promise<{ id: string }> }) => Promise<Response>;
    const agents = (await import("../../app/api/dashboard/outbound-agents/route")) as unknown as { GET: Handler; POST: Handler };
    const agent = (await import("../../app/api/dashboard/outbound-agents/[id]/route")) as unknown as { GET: Handler; DELETE: Handler };
    const edit = agent as unknown as { PATCH: Handler };
    const campaigns = (await import("../../app/api/dashboard/campaigns/route")) as unknown as { POST: Handler };
    const campaign = (await import("../../app/api/dashboard/campaigns/[id]/route")) as unknown as { PATCH: Handler };
    const status = (await import("../../app/api/dashboard/campaigns/[id]/status/route")) as unknown as { POST: Handler };
    const testCall = (await import("../../app/api/dashboard/campaigns/[id]/test-call/route")) as unknown as { POST: Handler };
    const { liveTestDeps } = await import("../../lib/live-test/deps");
    for (const viewer of [ONE, ADMIN]) {
      const ask = async (h: Handler, method: string, of: string | null, body?: object) => {
        ambient.session = { user: { id: viewer } };
        const res = await h(new NextRequest(`https://x.example.com/${viewer === ADMIN ? `?asUserId=${ONE}` : ""}`, { method, body: body && JSON.stringify(body) }), {
          params: Promise.resolve({ id: of ?? "" }),
        });
        return { status: res.status, json: (await res.json()) as Row };
      };
      const mine = String(saved.id);
      const list = (await ask(agents.GET, "GET", null)).json.agents as Row[];
      assert.deepEqual(list.filter((x) => "managedInApp" in x).map((x) => [x.id, x.managedInApp]), [[mine, true]]);
      assert.ok(list.some((x) => x.id === id(0xb03)));
      const one = (await ask(agent.GET, "GET", mine)).json.agent as Row;
      assert.deepEqual([one.managedInApp, one.mission], [true, null]);
      assert.ok(!("managedInApp" in ((await ask(agent.GET, "GET", id(0xb03))).json.agent as Row)));

      if (viewer === ONE) {
        for (const agentId of [mine, id(0xb03)]) assert.equal((await ask(campaigns.POST, "POST", null, { name: "Mock", agentId })).status, 403);
        continue;
      }
      // The mark cannot be given from here.
      const mark = { version: 1, kind: "qualify_lead", app: "call-centres" };
      const created = await ask(agents.POST, "POST", null, { name: "Mock 2", mission: mark, managedInApp: true });
      assert.equal(created.status, 201);
      const newId = String((created.json.agent as Row).id);
      assert.equal((await ask(edit.PATCH, "PATCH", newId, { mission: mark })).status, 400);
      assert.equal((await rows(sql`SELECT mission FROM outbound_agents WHERE id = ${newId}`))[0].mission, null);
      await db.execute(sql`DELETE FROM outbound_agents WHERE id = ${newId}`);

      const count = async () => (await rows(sql`SELECT count(*)::int AS n FROM campaigns`))[0].n;
      const none = await count();
      assert.deepEqual(await ask(campaigns.POST, "POST", null, { name: "Mock", agentId: mine }), refused("managed_in_app", 409));
      assert.equal(await count(), none);
      const theirs = await rows(sql`SELECT id FROM outbound_agents WHERE user_id = ${RECEPTION} LIMIT 1`);
      const strangers = await ask(campaigns.POST, "POST", null, { name: "Mock", agentId: String(theirs[0].id) });
      assert.deepEqual([strangers.status, (strangers.json.campaign as Row).agentId], [201, null], "another account's agent is not taken");
      const made = await ask(campaigns.POST, "POST", null, { name: "Mock", agentId: id(0xb03) });
      assert.equal(made.status, 201, JSON.stringify(made.json));
      const c = made.json.campaign as Row;
      assert.equal(c.agentId, id(0xb03));
      assert.deepEqual(await ask(campaign.PATCH, "PATCH", String(c.id), { name: "Other", agentId: mine }), refused("managed_in_app", 409));
      assert.deepEqual((await rows(sql`SELECT name, agent_id FROM campaigns WHERE id = ${String(c.id)}`))[0], { name: "Mock", agent_id: id(0xb03) });
      // A campaign that has it all the same: neither started nor tried, nothing written.
      await db.execute(sql`UPDATE campaigns SET agent_id = ${mine}, status = 'completed' WHERE id = ${String(c.id)}`);
      await db.execute(sql`INSERT INTO campaign_contacts (campaign_id, user_id, phone_number, status) VALUES (${String(c.id)}, ${ONE}, '+33100000001', 'failed')`);
      const state = async () => JSON.stringify([await rows(sql`SELECT * FROM campaigns WHERE id = ${String(c.id)}`), await rows(sql`SELECT * FROM campaign_contacts`), await rows(sql`SELECT * FROM app_settings`)]);
      const held = await state();
      assert.deepEqual(await ask(status.POST, "POST", String(c.id), { action: "start" }), refused("managed_in_app", 409));
      assert.deepEqual(await ask(testCall.POST, "POST", String(c.id), { phoneNumber: "+33100000002" }), refused("managed_in_app", 409));
      assert.equal(await state(), held);
      assert.equal((await ask(status.POST, "POST", String(c.id), { action: "archive" })).status, 200, "stopping it stays possible");
      await db.execute(sql`UPDATE campaigns SET agent_id = ${id(0xb03)}, status = 'draft' WHERE id = ${String(c.id)}`);
      assert.equal((await ask(testCall.POST, "POST", String(c.id), { phoneNumber: "+33100000002" })).json.error, "no_caller_id", "any other agent: as before");
      assert.equal((await ask(status.POST, "POST", String(c.id), { action: "start" })).status, 200);
      await db.execute(sql`UPDATE campaigns SET status = 'draft' WHERE id = ${String(c.id)}`);

      const detached = await ask(campaign.PATCH, "PATCH", String(c.id), { agentId: null });
      assert.deepEqual([detached.status, (detached.json.campaign as Row).agentId], [200, null]);
      const back = await ask(campaign.PATCH, "PATCH", String(c.id), { agentId: id(0xb03) });
      assert.deepEqual([back.status, (back.json.campaign as Row).agentId], [200, id(0xb03)]);
    }
    assert.deepEqual(await liveTestDeps.findOutboundAgent(String(saved.id), ONE), { managedInApp: true });
    assert.equal(await liveTestDeps.findOutboundAgent(id(0xb03), ONE), id(0xb03));
    assert.equal(await liveTestDeps.findOutboundAgent(String(saved.id), TWO), null, "another account's agent: not found, never why");

    assert.equal(await liveTestDeps.findOutboundAgent("not-an-id", ONE), null);

    // Deleting it stays possible, and the app then has no agent.
    ambient.session = { user: { id: ADMIN } };
    const gone = await agent.DELETE(new NextRequest(`https://x.example.com/?asUserId=${ONE}`, { method: "DELETE" }), { params: Promise.resolve({ id: String(saved.id) }) });
    assert.equal(gone.status, 200);
    assert.equal(agentOf(await read(ONE)), null);
    console.log("ok: the app's agent is shown and can be deleted in the dashboard; no campaign and no test there takes it");

    let waiting: Promise<Answer> | undefined;
    await db.transaction(async (tx) => {
      await tx.execute(sql`DELETE FROM users WHERE id = ${TWO}`);
      waiting = save(TWO, sale());
      for (let i = 0; ; i++) {
        if ((await rows(sql`SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock'`)).length) break;
        assert.ok(i < 200, "the save waits for the account");
        await new Promise((r) => setTimeout(r, 25));
      }
    });
    assert.deepEqual(await waiting, refused("signed_out", 401));
    console.log("ok: the dashboard does not edit the app's agent; an account deleted during a save is signed out");
  }

  // ── 7. The agents the app did not make ──────────────────────────────────
  assert.equal(await others(), untouched);
  console.log(`ok: ${missions.length + 1} agents made elsewhere: same rows, same missions read, same session config served`);
  console.log("ALL CALL-CENTRES AGENT DB TESTS PASSED");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
