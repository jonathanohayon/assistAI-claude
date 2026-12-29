// What a call of the call-centres app says first, on a THROWAWAY Postgres:
// the real config routes a call and a test are prepared with, the prompt
// preview, and what the dispatcher does after a refusal.
// Plain `npm test` skips it. Run it with:  bash scripts/call-centres-opening-db.sh
// Only a 127.0.0.1/localhost URL is accepted. Mock data only (example.com).

import assert from "node:assert/strict";

import { full, sale } from "./lib/call-centres-agent-samples";

const url = process.env.CALL_CENTRES_OPENING_DB_URL;
if (!url) {
  console.log("skip: call-centres opening DB part (no CALL_CENTRES_OPENING_DB_URL — see scripts/call-centres-opening-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE_CLIENT)|OPENAI|REALTIME_API_KEY|EMAIL_FROM/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
globalThis.fetch = (async () => {
  throw new Error("network is disabled in this test");
}) as typeof fetch;
process.env.DATABASE_URL = url;
process.env.AUTH_SECRET = "db-test-secret-not-a-real-one";
process.env.INTERNAL_SECRET = "mock-internal-secret";

let next = 0xa01;
const id = () => `00000000-0000-4000-8000-${(next++).toString(16).padStart(12, "0")}`;
type Body = { error?: string; instructions: string; greetingInstructions: string };
type Answer = { status: number; json: Body };

async function main() {
  const { NextRequest } = await import("next/server");
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { saveAgent } = await import("../../lib/call-centres-api/agent");
  const { checkAgentInput } = await import("../../lib/call-centres-api/agent-input");
  const { openingRules } = await import("../../lib/call-centres-api/opening");
  const { loadOutboundTestInstructionsInput } = await import("../../lib/agent/session-instructions-load");
  const { outboundSessionInstructions } = await import("../../lib/agent/session-instructions");
  const { testContactVars } = await import("../../lib/campaigns/test-contact");
  const { DEFAULT_PERSONA } = await import("../../lib/persona/contract");
  const { dispatchDueJobs } = await import("../../lib/campaigns/dispatch");
  const { runCampaignRelease } = await import("../../lib/campaigns/release");
  const progress = await import("../../app/api/agent/campaign-progress/route");
  const ROUTES = {
    campaign: await import("../../app/api/agent/campaign-config/route"),
    test: await import("../../app/api/agent/outbound-test-config/route"),
    session: await import("../../app/api/agent/session-config/route"),
  };
  const H = { "x-internal-secret": process.env.INTERNAL_SECRET! };
  const get = async (route: keyof typeof ROUTES, query: string): Promise<Answer> => {
    const res = await ROUTES[route].GET(new NextRequest(`https://app.example.com/x?${query}`, { headers: H }));
    return { status: res.status, json: (await res.json()) as Body };
  };

  const account = async (site: string) => {
    const uid = id();
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified, site) VALUES (${uid}, ${`${uid}@example.com`}, 'mock', 'user', true, ${site})`);
    return uid;
  };
  const campaign = async (uid: string, agentId: string | null) => {
    const cid = id();
    await db.execute(sql`INSERT INTO campaigns (id, user_id, name, agent_id, goal_preset, objective, status, concurrency, call_window) VALUES
      (${cid}, ${uid}, 'Mock', ${agentId}, 'sales', 'Parler à {{name}}.', 'running', 1, '{"timezone":"Europe/Paris","days":[0,1,2,3,4,5,6],"startHour":0,"endHour":24,"respectDnc":true}'::jsonb)`);
    return cid;
  };
  const contact = async (uid: string, cid: string, vars: object = {}, status = "queued") => {
    const lead = id();
    await db.execute(sql`INSERT INTO campaign_contacts (id, campaign_id, user_id, phone_number, contact_name, status, vars) VALUES (${lead}, ${cid}, ${uid}, '+33199000001', 'Dana', ${status}, ${JSON.stringify(vars)}::jsonb)`);
    return lead;
  };
  /** Every way a call or a test of this agent is prepared, by name. */
  const prepared = async (uid: string, agentId: string | null): Promise<Record<string, Answer>> => {
    const cid = await campaign(uid, agentId);
    const [lead, own] = [await contact(uid, cid), await contact(uid, cid, testContactVars(), "calling")];
    const out: Record<string, Answer> = {
      "campaign call": await get("campaign", `campaignId=${cid}&contactId=${lead}`),
      "campaign call, one route": await get("session", `origin=campaign&campaignId=${cid}&contactId=${lead}`),
      "test call to a phone": await get("campaign", `campaignId=${cid}&contactId=${own}`),
    };
    if (agentId) {
      out["browser test"] = await get("test", `agentId=${agentId}`);
      out["browser test, one route"] = await get("session", `origin=outbound_test&agentId=${agentId}`);
      const p = await loadOutboundTestInstructionsInput(agentId, uid);
      out.preview = p
        ? { status: 200, json: { greetingInstructions: p.greeting, instructions: outboundSessionInstructions(p.input) } }
        : { status: 409, json: { error: "opening_unavailable" } as Body };
    }
    await db.execute(sql`UPDATE campaigns SET status = 'archived' WHERE id = ${cid}`);
    return out;
  };
  const appAgent = async (uid: string, over: Parameters<typeof sale>[0]) => {
    const input = checkAgentInput(sale(over));
    assert.ok(input.ok);
    const saved = await saveAgent(uid, input.value);
    assert.ok(saved);
    return saved.id;
  };

  // ── 1. The words, in the four cases, on every path ─────────────────────
  const uid = await account("leads");
  const FR = "Bonjour, je suis une intelligence artificielle, l’assistant vocal de l’entreprise Exemple Jardins.";
  const EN = "Hello, I’m an artificial intelligence, Exemple Jardins’s voice assistant.";
  const says = async (agentId: string, heard: (name: string) => string, opening: string) => {
    for (const [path, { status, json }] of Object.entries(await prepared(uid, agentId))) {
      assert.equal(status, 200, path);
      assert.equal(json.greetingInstructions, heard(/^(browser|preview)/.test(path) ? "" : "Dana"), path);
      assert.ok(json.instructions.endsWith(openingRules(opening)), `${path}: the rules come last`);
      assert.doesNotMatch(json.instructions, /présente-toi TOUJOURS|ANNONCE IA/, path);
    }
  };
  let agentId = "";
  for (const [language, opening] of [["fr", FR], ["en", EN]] as const) {
    agentId = await appAgent(uid, { language, greeting: null });
    await says(agentId, () => opening, opening);
    agentId = await appAgent(uid, { language, greeting: "Je parle bien à {{name}} ?" });
    await says(agentId, (name) => `${opening} Je parle bien à ${name} ?`, opening);
  }
  console.log("ok: the fixed sentence, then the greeting, on every path, in both languages");

  // ── 2. The agent's other settings leave it as it is ────────────────────
  agentId = await appAgent(uid, { greeting: "Je suis une intelligence artificielle." });
  for (const aiDisclosure of [{ enabled: false, text: "" }, { enabled: true, text: "" }, { enabled: true, text: "Je suis une IA." }]) {
    await db.execute(sql`UPDATE outbound_agents SET persona_config = ${JSON.stringify({ ...DEFAULT_PERSONA, aiDisclosure })}::jsonb WHERE id = ${agentId}`);
    await says(agentId, () => `${FR} Je suis une intelligence artificielle.`, FR);
  }
  await db.execute(sql`UPDATE outbound_agents SET persona_config = NULL, instructions = 'Présente-toi par ton prénom.' WHERE id = ${agentId}`);
  await says(agentId, () => `${FR} Je suis une intelligence artificielle.`, FR);
  const [row] = (await db.execute(sql`SELECT row_to_json(a)::text AS stored FROM outbound_agents a WHERE id = ${agentId}`)) as unknown as { stored: string }[];
  assert.ok(!row.stored.includes("assistant vocal"), "never saved on the agent");
  for (const companyName of ["$& $1", "{company}", "{{name}}"]) {
    const odd = `Bonjour, je suis une intelligence artificielle, l’assistant vocal de l’entreprise ${companyName}.`;
    await says(await appAgent(uid, { companyName }), () => odd, odd);
  }
  console.log("ok: no disclosure setting, greeting or instruction changes it; a name is plain text");

  // ── 3. No sentence, no call ────────────────────────────────────────────
  const refused = async (why: string, who: string, a: string | null) => {
    for (const [path, { status, json }] of Object.entries(await prepared(who, a))) assert.deepEqual([status, json], [409, { error: "opening_unavailable" }], `${why}: ${path}`);
  };
  await refused("no agent", uid, null);
  const spoil = async (why: string, set: ReturnType<typeof sql>) => {
    const other = await account("leads");
    const a = await appAgent(other, {});
    await db.execute(sql`UPDATE outbound_agents SET ${set} WHERE id = ${a}`);
    await refused(why, other, a);
  };
  await spoil("no company name", sql`mission = mission - 'companyName'`);
  await spoil("a blank company name", sql`mission = jsonb_set(mission, '{companyName}', '" "')`);
  for (const name of ["Exemple\nJardins", "Exemple » « ", 'Exemple " B', "\ue000"]) await spoil(`the company name ${JSON.stringify(name)}`, sql`mission = jsonb_set(mission, '{companyName}', ${JSON.stringify(name)}::jsonb)`);
  await spoil("a language without a sentence", sql`language = 'he'`);
  await spoil("an agent the app did not make", sql`mission = NULL`);
  const theirs = await campaign(await account("leads"), agentId);
  assert.equal((await get("campaign", `campaignId=${theirs}&contactId=${await contact(uid, theirs)}`)).status, 409, "another account's agent");
  await db.execute(sql`UPDATE campaigns SET status = 'archived'`);
  console.log("ok: refused with 409 on every path");

  // ── 4. The site decides, not the mark: the same agent elsewhere ────────
  for (const site of ["reception", "vox"]) {
    const other = await account(site);
    const a = id();
    await db.execute(sql`INSERT INTO outbound_agents (id, user_id, name, agent_name, greeting, mission) SELECT ${a}, ${other}, 'Mock', 'Marc', 'Bonjour !', mission FROM outbound_agents WHERE id = ${agentId}`);
    for (const [path, { status, json }] of Object.entries(await prepared(other, a))) {
      assert.deepEqual([status, json.greetingInstructions], [200, "Bonjour !"], `${site}: ${path}`);
      assert.match(json.instructions, /^Tu t'appelles Marc\. .*présente-toi TOUJOURS/, `${site}: ${path}`);
      assert.doesNotMatch(json.instructions, /phrase fixe/, `${site}: ${path}`);
    }
    for (const { status, json } of Object.values(await prepared(other, null))) assert.deepEqual([status, json.greetingInstructions], [200, ""], `${site}: no agent`);
  }
  console.log("ok: reception and vox are served as before");

  // ── 5. After a refusal: dialled once, kept, shown as failed ────────────
  {
    const cid = await campaign(uid, null);
    const lead = await contact(uid, cid);
    const waiting = await contact(uid, cid);
    let dials = 0;
    // The dial double does what the voice worker does with a refusal: it reports the end and hangs up, and posts no result.
    const dial = async (o: { campaignId: string; contactId: string }) => {
      dials++;
      assert.equal((await get("campaign", `campaignId=${o.campaignId}&contactId=${o.contactId}`)).status, 409);
      const res = await progress.POST(new NextRequest("https://app.example.com/x", { method: "POST", headers: H, body: JSON.stringify({ ...o, state: "ended" }) }));
      assert.equal(res.status, 200);
      return { roomName: "mock", participantId: "mock" };
    };
    const tick = () => dispatchDueJobs(10, "cron", { dial, env: { CAMPAIGN_DISPATCH: "on" }, salesTrialGate: async () => null, expiredGate: async () => false });
    const state = async (who: string) => ((await db.execute(sql`SELECT status, attempts FROM campaign_contacts WHERE id = ${who}`)) as unknown as object[])[0];
    await tick();
    const first = (await state(lead) as { status: string }).status === "calling" ? lead : waiting;
    assert.deepEqual(await state(first), { status: "calling", attempts: 1 });
    await tick();
    await runCampaignRelease({ mode: "on", log: () => {} });
    assert.equal(dials, 1, "not dialled again; its line stays held");
    await db.execute(sql`UPDATE campaign_contacts SET call_state_at = now() - interval '91 minutes' WHERE id = ${first}`);
    await runCampaignRelease({ mode: "on", log: () => {} });
    assert.deepEqual(await state(first), { status: "failed", attempts: 1 }, "ended, not lost");
    await tick();
    assert.equal(dials, 2, "then the next contact is dialled, and refused the same way");
    console.log("ok: a refused contact is dialled once, then failed after the release delay");
  }

  // ── 6. The dashboard: such an agent is refused before anything happens ─
  type Handler = (r: InstanceType<typeof NextRequest>, c: { params: Promise<{ id: string }> }) => Promise<Response>;
  const status = (await import("../../app/api/dashboard/campaigns/[id]/status/route")) as unknown as { POST: Handler };
  const testCall = (await import("../../app/api/dashboard/campaigns/[id]/test-call/route")) as unknown as { POST: Handler };
  const { handleLiveTestToken } = await import("../../lib/live-test/handler");
  const { liveTestDeps } = await import("../../lib/live-test/deps");
  const ambient = (globalThis as unknown as { __ccAmbient: { session: object | null } }).__ccAmbient;
  const admin = await account("reception");
  await db.execute(sql`UPDATE users SET role = 'admin' WHERE id = ${admin}`);
  const on = (cid: string) => ({ params: Promise.resolve({ id: cid }) });
  const post = (who: string, body: object) => {
    ambient.session = { user: { id: admin } };
    return new NextRequest(`https://app.example.com/x?asUserId=${who}`, { method: "POST", body: JSON.stringify(body) });
  };
  const answer = async (p: Promise<Response>) => {
    const res = await p;
    const { error, noAgent } = (await res.json()) as Body & { noAgent?: boolean };
    return noAgent ? [res.status, error, "no agent"] : [res.status, error];
  };
  const start = (who: string, cid: string, action = "start") => answer(status.POST(post(who, { action }), on(cid)));
  const phone = (who: string, cid: string) => answer(testCall.POST(post(who, { phoneNumber: "+33199000002" }), on(cid)));
  const browser = (who: string, agent: string) =>
    answer(handleLiveTestToken(post(who, { asUserId: who, agentId: agent }), { ...liveTestDeps, configured: () => true, mint: async () => ({ token: "mock" }) as never }));
  const stored = async () => {
    const out: unknown[] = [];
    for (const t of ["users", "outbound_agents", "campaigns", "campaign_contacts", "app_settings", "events"]) out.push((await db.execute(sql`SELECT coalesce(json_agg(row_to_json(x) ORDER BY x::text), '[]')::text AS t FROM ${sql.identifier(t)} x`))[0]);
    return JSON.stringify(out);
  };
  const older = async (who: string) => {
    const a = id();
    await db.execute(sql`INSERT INTO outbound_agents (id, user_id, name, agent_name, greeting) VALUES (${a}, ${who}, 'Mock', 'Marc', 'Bonjour !')`);
    return a;
  };
  const ended = async (who: string, agent: string | null) => {
    const cid = await campaign(who, agent);
    await contact(who, cid, {}, "failed");
    await db.execute(sql`UPDATE campaigns SET status = 'completed' WHERE id = ${cid}`);
    return cid;
  };
  const NO = [409, "opening_unavailable"];
  {
    const owner = await account("leads");
    const a = await older(owner);
    const [withIt, without] = [await ended(owner, a), await ended(owner, null)];
    const before = await stored();
    assert.deepEqual([await start(owner, withIt), await phone(owner, withIt)], [NO, NO]);
    assert.deepEqual([await start(owner, without), await phone(owner, without)], [[...NO, "no agent"], [...NO, "no agent"]]);
    for (const agent of [a, id(), "not-an-id"]) assert.deepEqual(await browser(owner, agent), NO);
    assert.equal(await stored(), before, "nothing counted, written, changed or deleted");
    assert.deepEqual(await start(owner, withIt, "archive"), [200, undefined], "putting it away stays possible");
    const good = await appAgent(owner, {});
    const theirs = await ended(owner, good);
    for (const [, error] of [await start(owner, theirs), await phone(owner, theirs), await browser(owner, good)]) assert.notEqual(error, "opening_unavailable", "not this refusal for the app's own agent");
    await db.execute(sql`UPDATE campaigns SET status = 'archived'`);
  }
  {
    const [who, other] = [await account("leads"), await account("reception")];
    const theirs = await ended(other, await older(other));
    const before = await stored();
    assert.deepEqual(await start(who, theirs), [404, "not_found"], "another account's campaign is not started");
    assert.deepEqual(await phone(who, theirs), [404, "not_found"], "nor tried");
    assert.equal(await stored(), before);
  }
  console.log("ok: another account's campaign is not found");
  {
    const owner = await account("leads");
    const [a, own] = [await older(owner), await appAgent(owner, {})];
    await db.execute(sql`UPDATE outbound_agents SET mission = mission - 'companyName' WHERE id = ${own}`);
    const c = await ended(owner, own);
    const MANAGED = [409, "managed_in_app"];
    assert.deepEqual([await start(owner, c), await phone(owner, c), await browser(owner, own)], [MANAGED, MANAGED, MANAGED], "the same answer first in the three places");
    assert.deepEqual(await browser(owner, a), NO);
    await db.execute(sql`UPDATE users SET subscription_status = 'expired', paid_until = now() - interval '90 days' WHERE id = ${owner}`);
    for (const agent of [a, own]) assert.deepEqual(await browser(owner, agent), [403, "subscription_expired"], "the account, then its agent");
  }
  console.log("ok: the browser test: the account, the app's own agent, then the opening");
  console.log("ok: an older agent, or none, is refused at the start, the test call and the browser test");

  // ── 7. Reception and vox: the statements of before, no more ────────────
  let sent = 0;
  const client = (db as unknown as { session: { client: { options: { debug: unknown } } } }).session.client;
  client.options.debug = () => sent++;
  for (const site of ["reception", "vox"]) {
    const who = await account(site);
    const a = await older(who);
    const cid = await ended(who, a);
    const lead = await contact(who, cid, {}, "calling");
    const draft = await campaign(who, a);
    await db.execute(sql`UPDATE campaigns SET status = 'draft' WHERE id = ${draft}`);
    // Counted on the code before the opening existed, with this same data.
    const EXPECTED: [string, number, () => Promise<unknown>][] = [
      ["campaign config", 10, () => get("campaign", `campaignId=${cid}&contactId=${lead}`)],
      ["campaign config, one route", 14, () => get("session", `origin=campaign&campaignId=${cid}&contactId=${lead}`)],
      ["test config", 9, () => get("test", `agentId=${a}`)],
      ["test config, one route", 11, () => get("session", `origin=outbound_test&agentId=${a}`)],
      ["preview", 3, () => loadOutboundTestInstructionsInput(a, who)],
      ["test call", 8, () => phone(who, cid)],
      ["browser test", 9, () => browser(who, a)],
      ["start", 7, () => start(who, draft)],
    ];
    for (const [what, count, run] of EXPECTED) {
      sent = 0;
      await run();
      assert.equal(sent, count, `${site}: ${what}`);
    }
    for (const agent of [a, null]) {
      const c = await ended(who, agent);
      assert.deepEqual([await start(who, c), await phone(who, c)], [[200, undefined], [409, "no_caller_id"]], site);
      await db.execute(sql`UPDATE campaigns SET status = 'archived' WHERE id = ${c}`);
    }
    assert.deepEqual(await browser(who, a), [200, undefined], site);
  }
  client.options.debug = undefined;
  console.log("ok: reception and vox send no new statement and are answered as before");

  // ── 8. The other block of the one route, and the prompt built from it ──
  {
    const { resolveCall } = await import("../../lib/agent/resolve");
    const { outboundPrompt } = await import("../../lib/agent/legacy-fields");
    const owner = await account("leads");
    const a = await appAgent(owner, { greeting: "Une minute ?" });
    const r = await resolveCall({ kind: "outbound_test", agentId: a });
    assert.ok(r.ok);
    const prompt = outboundPrompt(r.resolved, { accountSheet: null });
    assert.equal(prompt.greetingInstructions, `${FR} Une minute ?`);
    assert.ok(prompt.instructions.endsWith(openingRules(FR)));
    const { session } = (await get("session", `origin=outbound_test&agentId=${a}`)).json as unknown as { session: { agent: { persona: { aiDisclosure: object } } } };
    assert.deepEqual(session.agent.persona.aiDisclosure, { enabled: false, text: "", opening: FR });
    // The longest texts a save takes reach that block whole.
    const text = (name: string, n: number) => Array.from({ length: n / 10 }, (_, i) => `${name}${String(i).padStart(9, "0")}`).join("");
    const long = { knowledge: text("k", 12_000), instructions: text("i", 4000), neverSay: text("n", 2000) };
    const { neverSay, ...advanced } = long;
    const longest = await appAgent(owner, { neverSay, advanced: { ...(full().advanced as object), ...advanced } });
    const block = JSON.stringify(((await get("session", `origin=outbound_test&agentId=${longest}`)).json as unknown as { session: object }).session);
    for (const [name, whole] of Object.entries(long)) assert.ok(block.includes(whole), `${name} is cut or changed`);
    assert.deepEqual(await resolveCall({ kind: "outbound_test", agentId: await older(owner) }), { ok: false, status: 409, error: "opening_unavailable" });
    const cid = await campaign(owner, null);
    assert.deepEqual(await resolveCall({ kind: "campaign", campaignId: cid, contactId: await contact(owner, cid) }), { ok: false, status: 409, error: "opening_unavailable" });
    for (const site of ["reception", "vox"]) {
      const r2 = await resolveCall({ kind: "outbound_test", agentId: await older(await account(site)) });
      assert.ok(r2.ok);
      assert.deepEqual(r2.resolved.agent.persona.aiDisclosure, { enabled: false, text: "" }, site);
    }
  }
  console.log("ok: the resolved agent carries the opening too");

  // ── 9. A site that can't be read is never taken for another one ────────
  {
    const owner = await account("leads");
    const a = await appAgent(owner, {});
    await db.execute(sql`ALTER TABLE users DROP CONSTRAINT users_site_check`);
    await db.execute(sql`ALTER TABLE users ALTER COLUMN site DROP NOT NULL`);
    for (const site of ["mock", "", null]) {
      await db.execute(sql`UPDATE users SET site = ${site} WHERE id = ${owner}`);
      await refused(`site ${String(site)}`, owner, a);
      const old = await older(owner);
      const cid = await ended(owner, old);
      assert.deepEqual([await start(owner, cid), await phone(owner, cid), await browser(owner, old)], [NO, NO, NO], `site ${String(site)}`);
    }
  }
  console.log("ok: no config for a site that can't be read");
  console.log("ALL CALL-CENTRES OPENING DB TESTS PASSED");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
