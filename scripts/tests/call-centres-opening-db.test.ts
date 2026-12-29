// What a call of the call-centres app says first, on a THROWAWAY Postgres:
// the real config routes a call and a test are prepared with, the prompt
// preview, and what the dispatcher does after a refusal.
// Plain `npm test` skips it. Run it with:  bash scripts/call-centres-opening-db.sh
// Only a 127.0.0.1/localhost URL is accepted. Mock data only (example.com).

import assert from "node:assert/strict";

import { sale } from "./lib/call-centres-agent-samples";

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
  const FR = "Bonjour, je suis l'assistant vocal de l'entreprise Exemple Jardins, une intelligence artificielle.";
  const EN = "Hello, I'm Exemple Jardins's voice assistant, an artificial intelligence.";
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
    const odd = `Bonjour, je suis l'assistant vocal de l'entreprise ${companyName}, une intelligence artificielle.`;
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
  console.log("ALL CALL-CENTRES OPENING DB TESTS PASSED");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
