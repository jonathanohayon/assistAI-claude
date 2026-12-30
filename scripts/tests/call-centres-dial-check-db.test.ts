// The check just before each call of a call-centres account, and the deletion
// of an agent or of an account beside it, against a THROWAWAY Postgres,
// through the REAL dispatcher and routes. The dial is a double: it records.
//   1. who is dialled, what is refused, and what a refusal leaves;
//  1c. the texts checked are those the call's own route serves, filled in with
//      the contact;
//  1d. several wrong texts in a row pause the campaign;
//  1e. a refused contact, a pause and a deletion, in both orders;
//  1f. the same check on the texts a placed call is served;
//   2. a test call: the same check;
//   3. an agent's deletion: refused only while one of its calls is being
//      dialled or in progress; any other agent: as before;
//   4. an agent's deletion and a call, in both orders;
//   5. an account's deletion: never refused, and a call, in both orders;
//   6. all of it at once: no lock conflict;
//   7. the database's connections lost around the request.
// Provoked states (declared): rows seeded or aged by SQL.
// Plain `npm test` skips it. Run it with:  bash scripts/call-centres-dial-check-db.sh
// Mock data only (example.test, +1555 numbers).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { full, sale } from "./lib/call-centres-agent-samples";

const url = process.env.CALL_CENTRES_DIAL_CHECK_DB_URL;
if (!url) {
  console.log("skip: call-centres dial check DB part (no CALL_CENTRES_DIAL_CHECK_DB_URL — see scripts/call-centres-dial-check-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /HYP|^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|CAMPAIGN_/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
if (!(globalThis as { __lockOrderHooks?: boolean }).__lockOrderHooks) throw new Error("module hooks missing: run through scripts/call-centres-dial-check-db.sh");
process.env.DATABASE_URL = url;
globalThis.fetch = (async () => {
  throw new Error("network is disabled in this test");
}) as typeof fetch;

type Row = Record<string, unknown>;
type Dial = { campaignId: string; contactId: string };
const g = globalThis as {
  __delacctSession?: { user: { id: string; email?: string } } | null;
  __campgateDials?: Dial[];
  __campgateDialHook?: (o: Dial) => Promise<void>;
};
/** Kept: a test that fails while the errors are not shown is still told. */
const say = console.error;
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const mail = (uid: string) => `dialcheck-${uid.slice(-4)}@example.test`;

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { default: postgres } = await import("postgres");
  const { db } = await import("../../lib/db");
  const { saveAgent } = await import("../../lib/call-centres-api/agent");
  const { checkAgentInput } = await import("../../lib/call-centres-api/agent-input");
  const { claimCampaignJobs } = await import("../../lib/campaigns/claim");
  const { completeFinishedCampaigns, STUCK_CALL_RELEASE_MINUTES } = await import("../../lib/campaigns/release");
  const { dispatchDueJobs } = await import("../../lib/campaigns/dispatch");
  const { eventRowForBrowser } = await import("../../lib/event-display");
  const { DEFAULT_VOICE, voiceSchema } = await import("../../lib/voice/contract");
  const { trialHistoryDeps } = await import("../../lib/trial-history");
  const agentRoute = await import("../../app/api/dashboard/outbound-agents/[id]/route");
  const testCall = await import("../../app/api/dashboard/campaigns/[id]/test-call/route");
  const deleteAccount = await import("../../app/api/dashboard/delete-account/route");
  trialHistoryDeps.alert = (async () => true) as never;

  const rows = async (q: ReturnType<typeof sql>) => (await db.execute(q)) as unknown as Row[];
  const settle = async <T>(p: Promise<T>) => p.then((v) => ({ v, e: undefined }), (e: unknown) => ({ v: undefined, e }));
  const until = async (what: string, ready: () => Promise<boolean>) => {
    for (let i = 0; !(await ready()); i++) {
      assert.ok(i < 400, `test: never ${what}`);
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  const blocked = () => until("waiting for a lock", async () => (await rows(sql`SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock'`)).length > 0);

  // ── Seeds ─────────────────────────────────────────────────────────────
  const ADMIN = id(0xad);
  let k = 0x1000;
  const account = async (site: string) => {
    const uid = id(++k);
    await db.execute(sql`INSERT INTO users (id, email, password_hash, subscription_plan, subscription_status, email_verified, locale, site)
      VALUES (${uid}, ${mail(uid)}, 'x', 'premium', 'active', true, 'fr', ${site})`);
    return uid;
  };
  const appAgent = async (uid: string, over: Parameters<typeof sale>[0] = {}) => {
    const input = checkAgentInput(sale(over));
    assert.ok(input.ok);
    return (await saveAgent(uid, input.value))!.id;
  };
  const plainAgent = async (uid: string) => {
    const a = id(++k);
    await db.execute(sql`INSERT INTO outbound_agents (id, user_id, name) VALUES (${a}, ${uid}, 'Mock')`);
    return a;
  };
  /** A running campaign open at any hour, with one waiting contact. */
  const campaign = async (uid: string, agentId: string | null, contacts = 1) => {
    const c = id(++k);
    await db.execute(sql`INSERT INTO campaigns (id, user_id, name, status, agent_id, call_window)
      VALUES (${c}, ${uid}, 'Mock', 'running', ${agentId}, '{"timezone":"UTC","days":[0,1,2,3,4,5,6],"startHour":0,"endHour":24,"respectDnc":true}'::jsonb)`);
    const list: string[] = [];
    for (let i = 0; i < contacts; i++) {
      list.push(id(++k));
      await db.execute(sql`INSERT INTO campaign_contacts (id, campaign_id, user_id, phone_number) VALUES (${list[i]}, ${c}, ${uid}, '+15550100001')`);
    }
    return { c, contact: list[0]! };
  };
  const contactRow = async (contact: string) => (await rows(sql`SELECT status, attempts, call_state FROM campaign_contacts WHERE id = ${contact}`))[0];
  const statusOf = async (c: string) => (await rows(sql`SELECT status FROM campaigns WHERE id = ${c}`))[0]?.status;
  const exists = async (table: "users" | "outbound_agents", x: string) => (await rows(sql`SELECT 1 FROM ${sql.raw(table)} WHERE id = ${x}`)).length === 1;
  const WAITING = { status: "queued", attempts: 0, call_state: "" };
  const CALLING = { status: "calling", attempts: 1, call_state: "dialing" };
  const dispatch = async (c: string, claim = claimCampaignJobs) => {
    g.__campgateDials = [];
    const r = await dispatchDueJobs(10, "start", { env: { CAMPAIGN_DISPATCH: "on" }, claim }, { campaignId: c });
    return { ...r, dials: g.__campgateDials.length };
  };
  const pauses = async (c: string) => rows(sql`SELECT * FROM events WHERE event = 'campaign_pause' AND metadata ->> 'campaignId' = ${c}`);
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified) VALUES (${ADMIN}, 'admin@example.test', 'x', 'admin', true)`);

  // ── 1. The launch loop ────────────────────────────────────────────────
  {
    const uid = await account("leads");
    const other = await account("leads");
    for (const over of [{}, { greeting: "Une minute ?" }, { language: "en", companyName: "Mock" }]) {
      const ok = await campaign(uid, await appAgent(uid, over));
      assert.deepEqual(await dispatch(ok.c), { claimed: 1, dialed: 1, failed: 0, dials: 1 });
      assert.deepEqual(await contactRow(ok.contact), CALLING);
      await db.execute(sql`DELETE FROM campaigns WHERE id = ${ok.c}`);
    }
    const mine = await appAgent(uid);
    const row = async () => (await rows(sql`SELECT greeting, instructions, mission::text AS mission, language FROM outbound_agents WHERE id = ${mine}`))[0]!;
    const held = await row();
    const change = (set: ReturnType<typeof sql>) => db.execute(sql`UPDATE outbound_agents SET ${set} WHERE id = ${mine}`);
    for (const [what, reason, agentId, set] of [
      ["no agent", "no_app_agent", null, null],
      ["an agent made elsewhere", "no_app_agent", await plainAgent(uid), null],
      ["another account's agent", "no_app_agent", await appAgent(other), null],
      ["its mark lost", "no_app_agent", mine, sql`mission = NULL`],
      ["no greeting", "agent_not_up_to_date", mine, sql`greeting = ''`],
      ["the sentence later on", "agent_not_up_to_date", mine, sql`greeting = 'Bonjour. ' || greeting`],
      ["another company's sentence", "agent_not_up_to_date", mine, sql`mission = jsonb_set(mission, '{companyName}', '"Autre Exemple"')`],
      ["another language's sentence", "agent_not_up_to_date", mine, sql`language = 'en'`],
      ["no rules", "agent_not_up_to_date", mine, sql`instructions = 'Reste bref.'`],
      ["another sentence's rules", "agent_not_up_to_date", mine, sql`instructions = replace(instructions, 'Exemple Jardins', 'Autre Exemple')`],
      ["a name that can't be said", "agent_not_up_to_date", mine, sql`mission = jsonb_set(mission, '{companyName}', '" "')`],
    ] as const) {
      if (set) await change(set);
      const x = await campaign(uid, agentId, 2);
      assert.deepEqual(await dispatch(x.c), { claimed: 2, dialed: 0, failed: 0, dials: 0 }, what);
      assert.deepEqual(await contactRow(x.contact), WAITING, `${what}: the contact waits, its attempt given back`);
      assert.equal(await statusOf(x.c), "paused", what);
      const said = await pauses(x.c);
      assert.equal(said.length, 1, `${what}: said once`);
      const shown = eventRowForBrowser(said[0] as never) as unknown as { metadata: Row };
      assert.deepEqual([said[0].user_id, shown.metadata.reason], [uid, reason], `${what}: the reason, as a screen reads it`);
      assert.deepEqual(await dispatch(x.c), { claimed: 0, dialed: 0, failed: 0, dials: 0 }, `${what}: paused, no turn takes it`);
      await change(sql`greeting = ${held.greeting}, instructions = ${held.instructions}, mission = ${held.mission}::jsonb, language = ${held.language}`);
    }
    // A check that can't be read: no call, the contact waits, and the campaign goes on at the next turn.
    const x = await campaign(uid, mine);
    const quiet = console.error;
    console.error = () => {};
    await db.execute(sql`ALTER TABLE outbound_agents RENAME COLUMN greeting TO greeting_away`);
    const unread = await dispatch(x.c);
    await db.execute(sql`ALTER TABLE outbound_agents RENAME COLUMN greeting_away TO greeting`);
    console.error = quiet;
    assert.deepEqual(unread, { claimed: 1, dialed: 0, failed: 0, dials: 0 });
    assert.deepEqual([await contactRow(x.contact), await statusOf(x.c)], [WAITING, "running"]);
    const [{ last }] = await rows(sql`SELECT next_attempt_at < '2000-01-01' AS last FROM campaign_contacts WHERE id = ${x.contact}`);
    assert.equal(last, true, "behind the others");
    assert.equal((await dispatch(x.c)).dials, 1, "read again: dialled");

    // The other sites: never checked, dialled as before, with or without an agent.
    for (const site of ["reception", "vox"]) {
      const them = await account(site);
      for (const agentId of [null, await plainAgent(them)]) {
        const y = await campaign(them, agentId);
        assert.equal((await dispatch(y.c)).dials, 1, site);
        assert.equal(await statusOf(y.c), "running");
      }
    }
    console.log("ok: 1. a call-centres account is dialled only with its own up-to-date agent; else the campaign is paused with the reason");
  }

  // ── 1b. A check that keeps failing ────────────────────────────────────
  {
    const quiet = console.error;
    console.error = () => {};
    const uid = await account("leads");
    const agent = await appAgent(uid);
    const x = await campaign(uid, agent);
    const broken = async <T>(run: () => Promise<T>) => {
      await db.execute(sql`ALTER TABLE outbound_agents RENAME COLUMN greeting TO greeting_away`);
      try {
        return await run();
      } finally {
        await db.execute(sql`ALTER TABLE outbound_agents RENAME COLUMN greeting_away TO greeting`);
      }
    };
    const due = () => db.execute(sql`UPDATE campaign_contacts SET status = 'queued', next_attempt_at = NULL WHERE id = ${x.contact}`);

    // The contact can't be written back either: another account's call of the same turn is still placed.
    await db.execute(sql.raw(`
      CREATE FUNCTION mock_refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'mock'; END $$;
      CREATE TRIGGER mock_refuse BEFORE UPDATE ON campaign_contacts FOR EACH ROW WHEN (OLD.status = 'claimed' AND NEW.status = 'queued') EXECUTE FUNCTION mock_refuse()`));
    const y = await campaign(await account("reception"), null);
    g.__campgateDials = [];
    await broken(() => dispatchDueJobs(10, "cron", { env: { CAMPAIGN_DISPATCH: "on" } }));
    await db.execute(sql.raw("DROP TRIGGER mock_refuse ON campaign_contacts"));
    assert.deepEqual(g.__campgateDials.map((o) => o.contactId), [y.contact]);
    assert.equal((await contactRow(x.contact))!.status, "claimed");
    // Left claimed: the claim's own return after 10 minutes is enough.
    assert.equal((await dispatch(x.c)).claimed, 0);
    await db.execute(sql`UPDATE campaign_contacts SET claimed_at = now() - interval '11 minutes' WHERE id = ${x.contact}`);
    assert.equal((await dispatch(x.c)).claimed, 0, "the turn that returns it");
    assert.equal((await contactRow(x.contact))!.status, "queued");
    assert.equal((await dispatch(x.c)).dials, 1, "the next one dials");

    // An admin is told once, when the checks have failed in a row for 15 minutes.
    const { alertClock } = await import("../../lib/alerts");
    const { UNREAD_SETTING } = await import("../../lib/call-centres-api/dial-check");
    const real = alertClock.now;
    const at = (hour: string) => (alertClock.now = () => Date.parse(`2026-12-29T${hour}:00:00Z`));
    const told = async () => (await rows(sql`SELECT 1 FROM events WHERE event = 'admin_alert_sent' AND metadata ->> 'key' LIKE ${`${UNREAD_SETTING}:%`}`)).length;
    const run = async () => (await rows(sql`SELECT value FROM app_settings WHERE key = ${UNREAD_SETTING}`))[0]?.value;
    const age = (began: number, last: number) =>
      db.execute(sql`UPDATE app_settings SET value = ((extract(epoch FROM now()) - ${began * 60}::numeric) * 1000)::bigint::text, updated_at = now() - make_interval(secs => ${last * 60}) WHERE key = ${UNREAD_SETTING}`);
    const fail = async () => {
      await due();
      assert.equal((await broken(() => dispatch(x.c))).dials, 0);
    };
    at("12");
    assert.equal(await run(), undefined, "a check that reads ends the run");
    await fail();
    const began = await run();
    assert.ok(began);
    await fail();
    assert.equal(await run(), began, "the same run");
    await age(14.8, 5);
    await fail();
    assert.equal(await told(), 0, "just before 15 minutes");
    await age(15.1, 5);
    at("01"); // quiet hours
    await fail();
    assert.equal(await told(), 0, "not at night");
    at("12");
    for (let i = 0; i < 30; i++) {
      alertClock.now = () => Date.parse("2026-12-29T12:00:00Z") + i * 60_000;
      await fail();
    }
    assert.equal(await told(), 1, "told once, not at every turn");
    await age(300, 21);
    await fail();
    assert.equal(await told(), 1, "no check for a while: another run begins");
    await age(16, 5);
    await fail();
    assert.equal(await told(), 2, "one alert a run");
    await due();
    assert.equal((await dispatch(x.c)).dials, 1);
    assert.equal(await run(), undefined);
    alertClock.now = real;

    // The pause itself fails: still no call, and the contact waits.
    const z = await campaign(uid, null);
    await db.execute(sql.raw(`CREATE TRIGGER mock_refuse BEFORE UPDATE ON campaigns FOR EACH ROW EXECUTE FUNCTION mock_refuse()`));
    assert.deepEqual(await dispatch(z.c), { claimed: 1, dialed: 0, failed: 0, dials: 0 });
    await db.execute(sql.raw("DROP TRIGGER mock_refuse ON campaigns"));
    assert.deepEqual([await contactRow(z.contact), await statusOf(z.c)], [WAITING, "running"]);
    await db.execute(sql`UPDATE campaigns SET status = 'paused' WHERE status = 'running'`);
    console.error = quiet;
    console.log("ok: 1b. a check that keeps failing: tried again behind the others, never lost, an admin told once");
  }

  // ── 1c. The texts as the contact's call gets them ─────────────────────
  {
    const { openingRules, openingSentence } = await import("../../lib/call-centres-api/opening");
    const { handleCampaignConfig } = await import("../../lib/agent/session-config/campaign");
    process.env.INTERNAL_SECRET = "mock-secret";
    const uid = await account("leads");
    const fill = (contact: string, name: string, vars: Record<string, string>) =>
      db.execute(sql`UPDATE campaign_contacts SET contact_name = ${name}, vars = ${JSON.stringify(vars)}::jsonb WHERE id = ${contact}`);
    /** What the call itself is served. */
    const served = async (c: string, contact: string) => {
      const res = await handleCampaignConfig(new NextRequest(`http://localhost/x?campaignId=${c}&contactId=${contact}`, { headers: { "x-internal-secret": "mock-secret" } }));
      assert.equal(res.status, 200);
      return (await res.json()) as { greetingInstructions: string; instructions: string };
    };
    const sentence = openingSentence("fr", "Exemple Jardins")!;
    const agent = await appAgent(uid, full({ greeting: "Une minute, {{name}} ? Vous êtes à {{ville}} ?" }));
    for (const [what, name, vars, rest] of [
      ["an ordinary contact", "Ana", { ville: "Lyon" }, " Une minute, Ana ? Vous êtes à Lyon ?"],
      ["empty data", "", { ville: "" }, " Une minute,  ? Vous êtes à  ?"],
      ["no data", "", {}, " Une minute,  ? Vous êtes à {{ville}} ?"],
      ["data that looks like a variable", "{{ville}}", { ville: "{{name}}", "": "x", "a|b": "$&" }, " Une minute, {{ville}} ? Vous êtes à {{name}} ?"],
    ] as const) {
      const x = await campaign(uid, agent);
      await fill(x.contact, name, vars);
      assert.equal((await dispatch(x.c)).dials, 1, what);
      const call = await served(x.c, x.contact);
      assert.equal(call.greetingInstructions, sentence + rest, what);
      assert.ok(call.instructions.includes(openingRules(sentence)), what);
    }
    // The shared code's own addition is on: the greeting says it already, so nothing goes before the sentence.
    await db.execute(sql`UPDATE outbound_agents SET persona_config = jsonb_set(persona_config, '{aiDisclosure}', '{"enabled":true,"text":""}') WHERE id = ${agent}`);
    const added = await campaign(uid, agent);
    assert.equal((await dispatch(added.c)).dials, 1);
    assert.ok((await served(added.c, added.contact)).greetingInstructions.startsWith(sentence));

    // A greeting right for one contact only: the agent's fault, not the contact's.
    await db.execute(sql`UPDATE outbound_agents SET greeting = ${sentence.replace("Exemple Jardins", "{{societe}}")} WHERE id = ${agent}`);
    const y = await campaign(uid, agent);
    await fill(y.contact, "", { societe: "Exemple Jardins" });
    assert.equal((await dispatch(y.c)).dials, 0);
    assert.deepEqual([await contactRow(y.contact), await statusOf(y.c)], [WAITING, "paused"]);

    // A column whose name is a stretch of the instructions, up to the name's braces: this contact alone is set aside.
    const odd = openingSentence("fr", "Exemple }}")!;
    const braces = await appAgent(uid, full({ companyName: "Exemple }}", advanced: { ...(full().advanced as object), instructions: "{{" }, neverSay: null }));
    const z = await campaign(uid, braces, 2);
    await db.execute(sql`UPDATE campaigns SET concurrency = 5 WHERE id = ${z.c}`);
    const [other] = (await rows(sql`SELECT id FROM campaign_contacts WHERE campaign_id = ${z.c} AND id <> ${z.contact}`)).map((c) => c.id as string);
    await fill(z.contact, "Ana", { [openingRules(odd).split("}}")[0]!]: "autre" });
    const aside = async () => [...(await rows(sql`SELECT user_id, metadata ->> 'reason' AS reason FROM events WHERE event = 'campaign_dial_skipped' AND metadata ->> 'contactId' = ${z.contact}`))];
    const SET_ASIDE = { status: "failed", attempts: 0, call_state: "" };
    // Its write fails: no call, and it waits.
    const quiet = console.error;
    console.error = () => {};
    await db.execute(sql.raw(`CREATE TRIGGER mock_refuse BEFORE UPDATE ON campaign_contacts FOR EACH ROW WHEN (NEW.status = 'failed') EXECUTE FUNCTION mock_refuse()`));
    assert.deepEqual(await dispatch(z.c), { claimed: 2, dialed: 1, failed: 0, dials: 1 });
    await db.execute(sql.raw("DROP TRIGGER mock_refuse ON campaign_contacts"));
    console.error = quiet;
    assert.deepEqual([await contactRow(z.contact), await contactRow(other!), await statusOf(z.c)], [WAITING, CALLING, "running"]);
    for (const turn of [1, 2]) {
      // Taken by the next turn, then queued again by a relaunch.
      await db.execute(sql`UPDATE campaign_contacts SET status = 'queued', next_attempt_at = NULL WHERE id = ${z.contact}`);
      assert.deepEqual(await dispatch(z.c), { claimed: 1, dialed: 0, failed: 0, dials: 0 });
      assert.deepEqual([await contactRow(z.contact), await statusOf(z.c)], [SET_ASIDE, "running"]);
      assert.deepEqual(await aside(), Array(turn).fill({ user_id: uid, reason: "contact_text" }));
      assert.equal((await rows(sql`SELECT 1 FROM app_settings WHERE key = 'call_check_unread'`)).length, 0, "a refusal is a check that was read");
      assert.equal((await dispatch(z.c)).claimed, 0, "no turn takes it again");
    }
    // It keeps the attempts of its earlier calls; nothing left waiting, the campaign ends.
    await db.execute(sql`UPDATE campaign_contacts SET status = 'queued', attempts = 1 WHERE id = ${z.contact}`);
    await dispatch(z.c);
    assert.deepEqual(await contactRow(z.contact), { ...SET_ASIDE, attempts: 1 });
    await db.execute(sql`UPDATE campaign_contacts SET status = 'completed' WHERE id = ${other}`);
    assert.deepEqual(await completeFinishedCampaigns(db, { campaignId: z.c }), [z.c]);
    console.log("ok: 1c. checked as the call gets them: the agent's fault pauses the campaign, a contact's sets that contact aside");
  }

  // ── 1d. Several wrong texts in a row ──────────────────────────────────
  {
    const { openingRules, openingSentence } = await import("../../lib/call-centres-api/opening");
    const { markIfAllowed, pauseCampaign, setAside } = await import("../../lib/call-centres-api/dial-check");
    const uid = await account("leads");
    const agent = await appAgent(uid, full({ companyName: "Exemple }}", advanced: { ...(full().advanced as object), instructions: "{{" }, neverSay: null }));
    const odd = JSON.stringify({ [openingRules(openingSentence("fr", "Exemple }}")!).split("}}")[0]!]: "autre" });
    /** "wrg": two contacts whose text is wrong, then a good one; `lines` calls at a time. */
    const made = async (texts: string, lines: number) => {
      const { c } = await campaign(uid, agent, texts.length);
      await db.execute(sql`UPDATE campaigns SET concurrency = ${lines} WHERE id = ${c}`);
      const ids = (await rows(sql`SELECT id FROM campaign_contacts WHERE campaign_id = ${c} ORDER BY created_at`)).map((x) => x.id as string);
      for (const [i, t] of [...texts].entries()) if (t === "w") await db.execute(sql`UPDATE campaign_contacts SET vars = ${odd}::jsonb WHERE id = ${ids[i]}`);
      return { c, ids };
    };
    const states = async (ids: string[]) => Promise.all(ids.map(async (x) => (({ status, attempts }) => `${status} ${attempts}`)((await contactRow(x))!)));
    const run = async (c: string) => (await rows(sql`SELECT call_window -> 'wrongTexts' AS ids, call_window - 'wrongTexts' AS hours FROM campaigns WHERE id = ${c}`))[0]!;
    const ended = (c: string) => db.execute(sql`UPDATE campaign_contacts SET status = 'completed' WHERE campaign_id = ${c} AND status = 'calling'`);
    const resume = (c: string) => db.execute(sql`UPDATE campaigns SET status = 'running' WHERE id = ${c}`);
    const reasons = async (c: string) => (await pauses(c)).map((e) => (e.metadata as Row).reason);
    const alerts = async (c: string) => (await rows(sql`SELECT 1 FROM events WHERE event = 'admin_alert_sent' AND metadata ->> 'key' = ${`call_text_wrong:${c}`}`)).length;

    // Three wrong ones before two good ones, claimed in one turn: paused, nobody called, all of them wait.
    const x = await made("wwwgg", 5);
    const { hours } = await run(x.c);
    assert.deepEqual(await dispatch(x.c), { claimed: 5, dialed: 0, failed: 0, dials: 0 });
    assert.deepEqual(await states(x.ids), Array(5).fill("queued 0"));
    assert.deepEqual([await statusOf(x.c), await reasons(x.c), await alerts(x.c)], ["paused", ["call_text_wrong"], 1]);
    assert.deepEqual(await run(x.c), { ids: null, hours }, "the run is over, the call hours are as they were");
    // Resumed: the two good ones first.
    await resume(x.c);
    await db.execute(sql`UPDATE campaigns SET concurrency = 2 WHERE id = ${x.c}`);
    assert.equal((await dispatch(x.c)).dials, 2);
    assert.deepEqual(await states(x.ids), ["queued 0", "queued 0", "queued 0", "calling 1", "calling 1"]);
    await ended(x.c);
    // Only wrong ones left: paused again, the admin was told already.
    assert.equal((await dispatch(x.c)).claimed, 2);
    assert.deepEqual([await states(x.ids.slice(0, 3)), await statusOf(x.c)], [["failed 0", "failed 0", "queued 0"], "running"]);
    assert.equal((await dispatch(x.c)).claimed, 1);
    assert.deepEqual([await states(x.ids.slice(0, 3)), await statusOf(x.c), await alerts(x.c)], [Array(3).fill("queued 0"), "paused", 1]);
    assert.equal((await reasons(x.c)).length, 2);

    // Put back later, called later; with a limit too.
    const late = await made("wwwwwwg", 3);
    for (const turn of [1, 2]) {
      assert.equal((await dispatch(late.c)).dials, 0, `turn ${turn}`);
      assert.equal(await statusOf(late.c), "paused");
      await resume(late.c);
    }
    assert.equal((await dispatch(late.c)).dials, 1, "the good one, though six came before it");
    await ended(late.c);
    await db.execute(sql`UPDATE campaign_contacts SET status = 'queued', next_attempt_at = to_timestamp(1) WHERE id = ${late.ids[1]}`);
    await db.execute(sql`UPDATE campaign_contacts SET status = 'queued', next_attempt_at = to_timestamp(2) WHERE id = ${late.ids[0]}`);
    await db.execute(sql`UPDATE campaign_contacts SET status = 'completed' WHERE campaign_id = ${late.c} AND id NOT IN (${late.ids[0]}, ${late.ids[1]})`);
    const taken = await claimCampaignJobs(1, { campaignId: late.c });
    assert.deepEqual(taken.map((j) => j.contactId), [late.ids[1]]);

    // An accepted text in between: the run starts again.
    const y = await made("wwgww", 1);
    for (const [dials, wrong] of [[0, [0]], [0, [0, 1]], [1, null], [0, [3]], [0, [3, 4]]] as const) {
      assert.equal((await dispatch(y.c)).dials, dials);
      assert.deepEqual((await run(y.c)).ids, wrong && wrong.map((i) => y.ids[i]));
      await ended(y.c);
    }
    assert.deepEqual([await states(y.ids), await statusOf(y.c)], [["failed 0", "failed 0", "completed 1", "failed 0", "failed 0"], "running"]);
    // Nobody marked is no accepted text.
    assert.deepEqual(await markIfAllowed(uid, y.c, async () => []), { ok: true, marked: [], slowBefore: false });
    assert.equal(((await run(y.c)).ids as string[]).length, 2);

    // Two turns at once: both count.
    const z = await made("www", 3);
    await claimCampaignJobs(3, { campaignId: z.c });
    const other = postgres(url!, { max: 1, prepare: false });
    let both: Promise<unknown> | undefined;
    await other.begin(async (tx) => {
      await tx`SELECT id FROM campaigns WHERE id = ${z.c} FOR NO KEY UPDATE`;
      both = Promise.all(z.ids.slice(0, 2).map((contact) => setAside(uid, z.c, contact)));
      // One at a time: the second waits behind the first.
      await blocked();
    });
    await both;
    await other.end();
    assert.deepEqual(((await run(z.c)).ids as string[]).toSorted(), z.ids.slice(0, 2).toSorted());
    await setAside(uid, z.c, z.ids[2]!);
    assert.deepEqual([await states(z.ids), await statusOf(z.c)], [Array(3).fill("queued 0"), "paused"]);

    // Paused since its contacts were claimed: they wait, nobody is called nor set aside.
    const p = await made("wg", 2);
    const held = await dispatch(p.c, async (...a) => {
      const jobs = await claimCampaignJobs(...a);
      await db.execute(sql`UPDATE campaigns SET status = 'paused' WHERE id = ${p.c}`);
      return jobs;
    });
    assert.deepEqual([held.claimed, held.dials, await states(p.ids)], [2, 0, ["queued 0", "queued 0"]]);
    // Archived between the check and its pause: left as it is.
    await db.execute(sql`UPDATE campaigns SET status = 'archived' WHERE id = ${p.c}`);
    await pauseCampaign(uid, p.c, "no_app_agent");
    assert.deepEqual([await statusOf(p.c), await reasons(p.c)], ["archived", []]);

    // Any other campaign: by date of creation, a due retry included.
    const them = await account("reception");
    const o = await campaign(them, null, 2);
    await db.execute(sql`UPDATE campaign_contacts SET next_attempt_at = now() - interval '1 minute' WHERE id = ${o.contact}`);
    assert.deepEqual((await claimCampaignJobs(1, { campaignId: o.c })).map((j) => j.contactId), [o.contact]);
    console.log("ok: 1d. three wrong texts in a row pause the campaign, once told; the three wait behind the others");

    // ── 1e. Who else writes a refused contact, and its campaign ─────────
    const state = (x: string, set: ReturnType<typeof sql>) => db.execute(sql`UPDATE campaign_contacts SET ${set} WHERE id = ${x}`);
    const call = await made("w", 1);
    await state(call.ids[0]!, sql`status = 'calling', attempts = 1`);
    await setAside(uid, call.c, call.ids[0]!);
    assert.deepEqual([await states(call.ids), (await run(call.c)).ids], [["calling 1"], null], "only a contact still claimed");
    await state(call.ids[0]!, sql`status = 'queued'`);
    await setAside(uid, call.c, call.ids[0]!);
    assert.deepEqual([await states(call.ids), (await run(call.c)).ids], [["queued 1"], null], "nor one that waits again");
    await claimCampaignJobs(1, { campaignId: call.c });
    await setAside(await account("leads"), call.c, call.ids[0]!);
    assert.deepEqual([await states(call.ids), (await run(call.c)).ids], [["claimed 2"], null], "nor one of another account");
    // Ended before for another reason: the pause does not bring it back.
    const four = await made("gwww", 1);
    await state(four.ids[0]!, sql`status = 'failed', attempts = 3`);
    for (let i = 0; i < 3; i++) await dispatch(four.c);
    assert.deepEqual([await states(four.ids), await statusOf(four.c)], [["failed 3", "queued 0", "queued 0", "queued 0"], "paused"]);
    const third = async (before: ReturnType<typeof sql>, campaignSet: ReturnType<typeof sql>) => {
      const m = await made("www", 3);
      await claimCampaignJobs(3, { campaignId: m.c });
      for (const x of m.ids.slice(0, 2)) await setAside(uid, m.c, x);
      await state(m.ids[0]!, before);
      await db.execute(sql`UPDATE campaigns SET ${campaignSet} WHERE id = ${m.c}`);
      await setAside(uid, m.c, m.ids[2]!);
      return [await states(m.ids), await statusOf(m.c), await reasons(m.c)];
    };
    assert.deepEqual(await third(sql`status = 'completed'`, sql`status = 'running'`), [["completed 0", "queued 0", "queued 0"], "paused", ["call_text_wrong"]]);
    assert.deepEqual(await third(sql`status = 'failed'`, sql`status = 'archived'`), [Array(3).fill("queued 0"), "archived", []]);
    // A test call's contact: neither ends the run nor counts in it.
    const t = await made("wwww", 4);
    await claimCampaignJobs(4, { campaignId: t.c });
    await setAside(uid, t.c, t.ids[0]!);
    await setAside(uid, t.c, t.ids[1]!);
    const tried = [{ contactName: "Test", phoneNumber: "+15550100009", vars: { __test: "true" } }];
    assert.deepEqual(await markIfAllowed(uid, t.c, async () => tried), { ok: true, marked: tried, slowBefore: false });
    await state(t.ids[2]!, sql`vars = vars || '{"__test":"true"}'`);
    await setAside(uid, t.c, t.ids[2]!);
    assert.deepEqual([(await run(t.c)).ids, await states(t.ids), await statusOf(t.c)], [t.ids.slice(0, 2), ["failed 0", "failed 0", "failed 0", "claimed 1"], "running"]);
    // Its account being deleted: waited for, then there is nothing to do.
    const hold = postgres(url!, { max: 1, prepare: false });
    let aside: Promise<unknown> | undefined;
    await hold.begin(async (tx) => {
      await tx`SELECT id FROM users WHERE id = ${uid} FOR UPDATE`;
      aside = setAside(uid, t.c, t.ids[3]!);
      await blocked();
      // The campaign and the contact are still free for the deletion.
      await tx`SELECT id FROM campaigns WHERE id = ${t.c} FOR UPDATE NOWAIT`;
      await tx`SELECT id FROM campaign_contacts WHERE id = ${t.ids[3]!} FOR UPDATE NOWAIT`;
    });
    await aside;
    await setAside(id(3), t.c, t.ids[3]!);

    // A pause and a mark: whichever comes second sees the other.
    await db.execute(sql.raw(`
      CREATE FUNCTION mock_slow() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(1); RETURN NEW; END $$;
      CREATE TRIGGER mock_slow BEFORE UPDATE ON campaign_contacts FOR EACH ROW WHEN (NEW.status = 'calling') EXECUTE FUNCTION mock_slow()`));
    const first = await made("g", 1);
    const turn = dispatch(first.c);
    await until("marking", async () => (await rows(sql`SELECT 1 FROM pg_stat_activity WHERE wait_event = 'PgSleep'`)).length > 0);
    const [marked] = await hold`WITH p AS (UPDATE campaigns SET status = 'paused' WHERE id = ${first.c} RETURNING id) SELECT count(*)::int AS n FROM p`;
    assert.equal(marked!.n, 1);
    assert.deepEqual(await states(first.ids), ["calling 1"], "the pause is answered after the mark");
    assert.equal((await turn).dials, 1);
    await db.execute(sql.raw("DROP TRIGGER mock_slow ON campaign_contacts"));
    const after = await made("g", 1);
    let late2: ReturnType<typeof dispatch> | undefined;
    await hold.begin(async (tx) => {
      await tx`UPDATE campaigns SET status = 'paused' WHERE id = ${after.c}`;
      late2 = dispatch(after.c);
      await blocked();
    });
    assert.deepEqual([(await late2)!.dials, await states(after.ids)], [0, ["queued 0"]]);
    await hold.end();
    console.log("ok: 1e. a refused contact, a test call, a pause and a deletion: each sees the others");

    // ── 1f. The texts a placed call is served ───────────────────────────
    const session = await import("../../app/api/agent/session-config/route");
    const config = await import("../../app/api/agent/campaign-config/route");
    const result = await import("../../app/api/agent/campaign-result/route");
    process.env.INTERNAL_SECRET = "mock-secret";
    const secret = { "x-internal-secret": "mock-secret" };
    const ask = async (c: string, contact: string) => {
      const res = await config.GET(new NextRequest(`http://localhost/x?campaignId=${c}&contactId=${contact}`, { headers: secret }));
      return [res.status, (await res.json()) as Row] as const;
    };
    const NOT_ALLOWED = [409, { error: "call_not_allowed" }];
    const refused = async (contact: string) =>
      [...(await rows(sql`SELECT user_id, metadata FROM events WHERE event = 'campaign_call_refused' AND metadata ->> 'contactId' = ${contact}`))].map((e) => ({ ...e }));
    /** A placed call, its texts good. */
    const placed = async (texts: string) => {
      const m = await made(texts, texts.length);
      assert.equal((await dispatch(m.c)).dials, texts.replaceAll("w", "").length);
      return m;
    };
    const spoil = (x: string) => state(x, sql`vars = ${odd}::jsonb`);

    const good = await placed("g");
    const [status, body] = await ask(good.c, good.ids[0]!);
    assert.deepEqual([status, typeof body.instructions, await states(good.ids)], [200, "string", ["calling 1"]]);
    assert.deepEqual(await ask(good.c, first.ids[0]!), NOT_ALLOWED, "another campaign's contact");
    assert.deepEqual(await states(first.ids), ["calling 1"]);

    // The agent's fault: this contact ends, the campaign is paused.
    const stored = (await rows(sql`SELECT greeting FROM outbound_agents WHERE id = ${agent}`))[0]!.greeting;
    for (const [reason, change] of [
      ["no_app_agent", async (c: string) => db.execute(sql`UPDATE campaigns SET agent_id = ${await plainAgent(uid)} WHERE id = ${c}`)],
      ["no_app_agent", async (c: string) => db.execute(sql`UPDATE campaigns SET agent_id = NULL WHERE id = ${c}`)],
      ["no_app_agent", async (c: string) => db.execute(sql`UPDATE campaigns SET agent_id = ${await appAgent(await account("leads"))} WHERE id = ${c}`)],
      ["agent_not_up_to_date", async () => db.execute(sql`UPDATE outbound_agents SET greeting = 'Bonjour.' WHERE id = ${agent}`)],
    ] as const) {
      const m = await placed("g");
      await change(m.c);
      const contact = m.ids[0]!;
      assert.deepEqual(await ask(m.c, contact), NOT_ALLOWED, reason);
      assert.deepEqual([await contactRow(contact), await statusOf(m.c), await reasons(m.c)], [{ status: "failed", attempts: 1, call_state: "ended" }, "paused", [reason]]);
      assert.deepEqual(await refused(contact), [{ user_id: uid, metadata: { campaignId: m.c, contactId: contact, reason } }]);
      await db.execute(sql`UPDATE outbound_agents SET greeting = ${stored} WHERE id = ${agent}`);
    }

    // This contact's own text. Asked again, right by now: refused all the same, nothing changes.
    const one = await placed("g");
    const contact = one.ids[0]!;
    await db.execute(sql`UPDATE campaigns SET retry_rules = '{"maxAttempts":5,"retryOn":["failed"],"backoffMinutes":0}' WHERE id = ${one.c}`);
    await spoil(contact);
    const viaSession = await session.GET(new NextRequest(`http://localhost/x?origin=campaign&campaignId=${one.c}&contactId=${contact}`, { headers: secret }));
    assert.deepEqual([viaSession.status, await viaSession.json()], NOT_ALLOWED);
    await state(contact, sql`vars = '{}'`);
    assert.deepEqual(await ask(one.c, contact), NOT_ALLOWED);
    // A result that comes later does not put it back.
    const posted = await result.POST(new NextRequest("http://localhost/x", { method: "POST", headers: secret, body: JSON.stringify({ campaignId: one.c, contactId: contact, outcome: "failed" }) }));
    assert.equal(posted.status, 200);
    assert.deepEqual([await states(one.ids), (await run(one.c)).ids, (await refused(contact)).length], [["failed 1"], [contact], 1]);
    await dispatch(one.c);
    assert.equal(g.__campgateDials!.length, 0);

    // Three in a row, one of them a placed call: the two others wait again, that one does not.
    const mixed = await made("gww", 1);
    assert.equal((await dispatch(mixed.c)).dials, 1);
    await db.execute(sql`UPDATE campaigns SET concurrency = 5 WHERE id = ${mixed.c}`);
    await dispatch(mixed.c);
    await spoil(mixed.ids[0]!);
    await ask(mixed.c, mixed.ids[0]!);
    assert.deepEqual([await states(mixed.ids), await statusOf(mixed.c), await reasons(mixed.c), await alerts(mixed.c)], [["failed 1", "queued 0", "queued 0"], "paused", ["call_text_wrong"], 1]);
    const other3 = await made("ggw", 2);
    assert.equal((await dispatch(other3.c)).dials, 2);
    for (const x of other3.ids.slice(0, 2)) {
      await spoil(x);
      await ask(other3.c, x);
    }
    await dispatch(other3.c);
    assert.deepEqual([await states(other3.ids), await statusOf(other3.c)], [["failed 1", "failed 1", "queued 0"], "paused"]);

    // The write fails: refused all the same.
    const stuck = await placed("g");
    await spoil(stuck.ids[0]!);
    const quiet = console.error;
    console.error = () => {};
    await db.execute(sql.raw(`CREATE TRIGGER mock_refuse BEFORE UPDATE ON campaign_contacts FOR EACH ROW WHEN (NEW.status = 'failed') EXECUTE FUNCTION mock_refuse()`));
    assert.deepEqual(await ask(stuck.c, stuck.ids[0]!), NOT_ALLOWED);
    await db.execute(sql.raw("DROP TRIGGER mock_refuse ON campaign_contacts"));
    console.error = quiet;
    assert.deepEqual(await states(stuck.ids), ["calling 1"]);

    // The other sites: served as before, whatever the agent and the contact's state.
    for (const site of ["reception", "vox"]) {
      const them2 = await account(site);
      for (const agentId of [null, await plainAgent(them2)]) {
        const v = await campaign(them2, agentId);
        assert.equal((await ask(v.c, v.contact))[0], 200, site);
      }
    }
    await db.execute(sql`UPDATE campaigns SET status = 'paused' WHERE status = 'running'`);
    console.log("ok: 1f. a call is served only the right texts; else its contact ends, and the campaign is paused");
  }

  // ── 2. A test call ────────────────────────────────────────────────────
  const place = async (uid: string, c: string) => {
    g.__campgateDials = [];
    g.__delacctSession = { user: { id: ADMIN } };
    const res = await testCall.POST(
      new NextRequest(`http://localhost/x?asUserId=${uid}`, { method: "POST", body: JSON.stringify({ phoneNumber: "+15550100009" }), headers: { "content-type": "application/json" } }),
      { params: Promise.resolve({ id: c }) },
    );
    return [res.status, ((await res.json()) as Row).error, g.__campgateDials.length];
  };
  const number = (uid: string, e164: string) => db.execute(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${uid}, ${e164})`);
  {
    const uid = await account("leads");
    await number(uid, "+15550100021");
    for (const agentId of [null, await plainAgent(uid)]) {
      const x = await campaign(uid, agentId, 0);
      assert.deepEqual(await place(uid, x.c), [409, "no_app_agent", 0]);
      assert.equal((await rows(sql`SELECT 1 FROM campaign_contacts WHERE campaign_id = ${x.c}`)).length, 0, "no test contact left");
    }
    const quiet = console.error;
    console.error = () => {};
    const x = await campaign(uid, await plainAgent(uid), 0);
    await db.execute(sql`ALTER TABLE outbound_agents RENAME COLUMN greeting TO greeting_away`);
    const unread = await place(uid, x.c);
    await db.execute(sql`ALTER TABLE outbound_agents RENAME COLUMN greeting_away TO greeting`);
    console.error = quiet;
    assert.deepEqual(unread, [503, "dial_failed", 0]);
    const them = await account("reception");
    await number(them, "+15550100022");
    assert.deepEqual(await place(them, (await campaign(them, null, 0)).c), [200, undefined, 1], "reception: as before");
    console.log("ok: 2. a test call: the same check, nothing written nor dialled when refused");
  }

  // ── 3. Deleting an agent ──────────────────────────────────────────────
  const remove = async (uid: string, agentId: string) => {
    g.__delacctSession = { user: { id: ADMIN } };
    const res = await agentRoute.DELETE(new NextRequest(`http://localhost/x?asUserId=${uid}`, { method: "DELETE" }), { params: Promise.resolve({ id: agentId }) });
    return [res.status, ((await res.json()) as Row).error];
  };
  const REFUSED = [409, "agent_on_call"];
  const DELETED = [200, undefined];
  {
    const uid = await account("leads");
    const M = STUCK_CALL_RELEASE_MINUTES;
    // The limit is past the longest call an agent can be set to.
    const longest = [60, 61].map((maxDurationMin) => voiceSchema.safeParse({ ...DEFAULT_VOICE, advanced: { ...DEFAULT_VOICE.advanced, maxDurationMin } }).success);
    assert.deepEqual([longest, M > 60], [[true, false], true]);
    const ago = (minutes: number) => sql`now() - make_interval(secs => ${minutes * 60})`;
    for (const [what, set, expected] of [
      ["claimed", sql`status = 'claimed', claimed_at = now()`, REFUSED],
      ["claimed, just before the claim ends", sql`status = 'claimed', claimed_at = ${ago(9.8)}`, REFUSED],
      ["claimed, just after", sql`status = 'claimed', claimed_at = ${ago(10.1)}`, DELETED],
      ["dialling", sql`status = 'calling', call_state = 'dialing', call_state_at = now()`, REFUSED],
      ["in a call", sql`status = 'calling', call_state = 'in_call', call_state_at = ${ago(59)}`, REFUSED],
      ["in a call, just before the limit", sql`status = 'calling', call_state = 'in_call', call_state_at = ${ago(M - 0.2)}`, REFUSED],
      ["in a call, just after the limit", sql`status = 'calling', call_state = 'in_call', call_state_at = ${ago(M + 0.1)}`, DELETED],
      ["a test call, no state yet", sql`status = 'calling'`, REFUSED],
      ["a test call left there", sql`status = 'calling', created_at = ${ago(M + 0.1)}`, DELETED],
      ["waiting", sql`status = 'queued'`, DELETED],
      ["ended", sql`status = 'completed', call_state = 'ended', call_state_at = now()`, DELETED],
    ] as const) {
      const agent = await appAgent(uid, full());
      const x = await campaign(uid, agent);
      await db.execute(sql`UPDATE campaign_contacts SET ${set} WHERE id = ${x.contact}`);
      // Another campaign on a call, with another agent: never counted.
      const y = await campaign(uid, await plainAgent(uid));
      await db.execute(sql`UPDATE campaign_contacts SET status = 'calling' WHERE id = ${y.contact}`);
      await db.execute(sql`UPDATE campaigns SET status = 'paused' WHERE id = ${x.c}`);
      assert.deepEqual(await remove(uid, agent), expected, what);
      assert.equal(await exists("outbound_agents", agent), expected === REFUSED, what);
      if (expected === REFUSED) {
        await db.execute(sql`UPDATE campaign_contacts SET status = 'completed' WHERE id = ${x.contact}`);
        assert.deepEqual(await remove(uid, agent), DELETED, `${what}: once ended`);
      }
    }
    // Any other agent, of any site that has some: deleted during a call, as before.
    for (const site of ["reception", "leads"]) {
      const them = await account(site);
      const agent = await plainAgent(them);
      const x = await campaign(them, agent);
      await db.execute(sql`UPDATE campaign_contacts SET status = 'calling', call_state = 'in_call', call_state_at = now() WHERE id = ${x.contact}`);
      assert.deepEqual(await remove(them, agent), DELETED, site);
      assert.deepEqual((await rows(sql`SELECT agent_id, status FROM campaigns WHERE id = ${x.c}`))[0], { agent_id: null, status: "running" });
    }
    // A vox account has no such agent: its own session is answered 404 by the routes that make and delete one.
    const vox = await account("vox");
    g.__delacctSession = { user: { id: vox, email: mail(vox) } };
    const agents = await import("../../app/api/dashboard/outbound-agents/route");
    assert.equal((await agents.POST(new NextRequest("http://localhost/x", { method: "POST", body: "{}" }))).status, 404);
    assert.equal((await agentRoute.DELETE(new NextRequest("http://localhost/x", { method: "DELETE" }), { params: Promise.resolve({ id: id(1) }) })).status, 404);
    // What the screen says.
    const words = (l: string) => JSON.parse(readFileSync(`messages/${l}.json`, "utf8")).DashboardCampaigns.deleteAgentOnCall;
    assert.equal(words("fr"), "Cet agent est en communication. Réessayez quand l'appel sera terminé.");
    assert.equal(words("en"), "This agent is on a call. Try again when the call ends.");
    assert.ok(words("he"));
    console.log("ok: 3. an agent of the app is deleted at any time but during one of its calls; any other agent as before");
  }

  // ── 4. An agent's deletion and a call, in both orders ─────────────────
  const conflicts = async () => {
    await db.execute(sql`SELECT pg_stat_force_next_flush()`);
    await new Promise((r) => setTimeout(r, 1200));
    return Number((await rows(sql`SELECT deadlocks FROM pg_stat_database WHERE datname = current_database()`))[0]!.deadlocks);
  };
  const before = await conflicts();
  const second = postgres(url!, { max: 1, prepare: false });
  {
    // The call first: the deletion waits for the mark, then sees it.
    const uid = await account("leads");
    const agent = await appAgent(uid);
    const x = await campaign(uid, agent);
    let call: ReturnType<typeof dispatch> | undefined;
    await db.execute(sql.raw(`
      CREATE FUNCTION mock_wait() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(1.5); RETURN NEW; END $$;
      CREATE TRIGGER mock_wait BEFORE UPDATE ON campaign_contacts FOR EACH ROW WHEN (NEW.status = 'calling') EXECUTE FUNCTION mock_wait()`));
    // Claimed too long ago to count: only the mark refuses the deletion.
    call = dispatch(x.c, async (...a) => {
      const jobs = await claimCampaignJobs(...a);
      await db.execute(sql`UPDATE campaign_contacts SET claimed_at = now() - interval '11 minutes' WHERE id = ${x.contact}`);
      return jobs;
    });
    await until("marking", async () => (await rows(sql`SELECT 1 FROM pg_stat_activity WHERE wait_event = 'PgSleep'`)).length > 0);
    const deletion = settle(remove(uid, agent));
    assert.equal((await call).dials, 1);
    assert.deepEqual((await deletion).v, REFUSED);
    assert.equal(await exists("outbound_agents", agent), true);
    await db.execute(sql.raw("DROP TRIGGER mock_wait ON campaign_contacts"));

    // The deletion first: the check waits for it, then finds no agent.
    const y = await campaign(uid, agent);
    await db.execute(sql`UPDATE campaign_contacts SET status = 'completed' WHERE id = ${x.contact}`);
    await second.begin(async (tx) => {
      await tx`SELECT id FROM outbound_agents WHERE id = ${agent} FOR UPDATE`;
      call = dispatch(y.c);
      await blocked();
      await tx`DELETE FROM outbound_agents WHERE id = ${agent}`;
    });
    assert.deepEqual(await call, { claimed: 1, dialed: 0, failed: 0, dials: 0 });
    assert.deepEqual([await contactRow(y.contact), await statusOf(y.c)], [WAITING, "paused"]);
    console.log("ok: 4. an agent's deletion and a call: whichever comes second sees the other");
  }

  // ── 5. An account's deletion ──────────────────────────────────────────
  {
    const del = async (uid: string) => {
      g.__delacctSession = { user: { id: uid, email: mail(uid) } };
      return (
        await deleteAccount.POST(
          new NextRequest("http://localhost/x", { method: "POST", body: JSON.stringify({ confirmEmail: mail(uid) }), headers: { "content-type": "application/json" } }),
        )
      ).status;
    };
    // During a call: never refused.
    const busy = await account("leads");
    const b = await campaign(busy, await appAgent(busy));
    assert.equal((await dispatch(b.c)).dials, 1);
    assert.equal(await del(busy), 200);
    assert.equal(await exists("users", busy), false);

    // The deletion first: it holds the account, the check waits, then there is nobody to call for.
    const first = await account("leads");
    const x = await campaign(first, await appAgent(first));
    let call: ReturnType<typeof dispatch> | undefined;
    await second.begin(async (tx) => {
      await tx`SELECT id FROM users WHERE id = ${first} FOR UPDATE`;
      call = dispatch(x.c);
      await blocked();
      await tx`DELETE FROM users WHERE id = ${first}`;
    });
    assert.deepEqual(await call, { claimed: 1, dialed: 0, failed: 0, dials: 0 });

    const { markIfAllowed } = await import("../../lib/call-centres-api/dial-check");
    assert.deepEqual(await markIfAllowed(first, x.c, async () => []), { ok: false, refusal: "account_gone" });

    // The call first: the deletion does not wait for the request.
    const last = await account("leads");
    const z = await campaign(last, await appAgent(last));
    g.__campgateDialHook = async () => assert.equal(await del(last), 200);
    assert.equal((await dispatch(z.c)).dials, 1);
    delete g.__campgateDialHook;
    assert.equal(await exists("users", last), false);
    console.log("ok: 5. an account is deleted at any time; no call starts after it");
  }

  // ── 6. Everything at once ─────────────────────────────────────────────
  {
    for (let round = 0; round < 25; round++) {
      const uid = await account("leads");
      const agent = await appAgent(uid);
      const list = await Promise.all([campaign(uid, agent, 4), campaign(uid, agent, 4)]);
      const { setAside } = await import("../../lib/call-centres-api/dial-check");
      const turns = () => dispatchDueJobs(10, "cron", { env: { CAMPAIGN_DISPATCH: "on" } });
      await Promise.all([
        turns(),
        turns(),
        ...list.map(({ c }) => db.execute(sql`UPDATE campaigns SET status = 'paused' WHERE id = ${c}`)),
        ...list.map(({ c, contact }) => setAside(uid, c, contact)),
        settle(remove(uid, agent)),
        round % 2 ? second`DELETE FROM users WHERE id = ${uid}` : turns(),
      ]);
      await db.execute(sql`UPDATE campaigns SET status = 'paused' WHERE status = 'running'`);
    }
    assert.equal((await conflicts()) - before, 0, "no lock conflict");
    console.log("ok: 6. two turns, pauses, refusals and deletions together");
  }

  // ── 7. The database's connections lost around the request ─────────────
  {
    const { DialOutcomeUnknownError } = await import("../../lib/campaigns/dial-outcome");
    const uid = await account("leads");
    const agent = await appAgent(uid);
    const quiet = console.error;
    console.error = () => {};
    const lose = () => second`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE backend_type = 'client backend' AND pid <> pg_backend_pid()`;
    const pause = () => new Promise((r) => setTimeout(r, 150));
    /** Three more turns: how many calls in all. */
    const calls = async (c: string, contact: string, firstTurn: number) => {
      let n = firstTurn;
      for (let i = 0; i < 3; i++) {
        await db.execute(sql`UPDATE campaign_contacts SET next_attempt_at = NULL WHERE id = ${contact}`);
        n += (await dispatch(c)).dials;
      }
      return n;
    };
    // Before: lost after the claim, the check takes another connection.
    const x = await campaign(uid, agent);
    const early = await dispatch(x.c, async (...a) => {
      const jobs = await claimCampaignJobs(...a);
      await lose();
      await pause();
      return jobs;
    });
    assert.deepEqual([early.dials, await contactRow(x.contact)], [1, CALLING]);
    assert.equal(await calls(x.c, x.contact, 1), 1);
    // Before: the mark fails as it is saved. No request leaves; the contact is called later, once.
    await db.execute(sql.raw(`CREATE CONSTRAINT TRIGGER mock_late AFTER UPDATE ON campaign_contacts DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW WHEN (NEW.status = 'calling') EXECUTE FUNCTION mock_refuse()`));
    const w = await campaign(uid, agent);
    assert.equal((await dispatch(w.c)).dials, 0);
    await db.execute(sql.raw("DROP TRIGGER mock_late ON campaign_contacts"));
    assert.deepEqual(await contactRow(w.contact), WAITING);
    assert.equal(await calls(w.c, w.contact, 0), 1);
    // During, then once the answer came, as its event is written.
    await db.execute(sql.raw("CREATE TRIGGER mock_slow BEFORE INSERT ON events FOR EACH ROW WHEN (NEW.message LIKE '%mock_slow%' OR NEW.event = 'campaign_dial') EXECUTE FUNCTION mock_slow()"));
    await db.execute(sql.raw("ALTER TABLE events DISABLE TRIGGER mock_slow"));
    for (const when of ["during", "after"]) {
      for (const [what, error, left, all] of [
        ["placed", null, CALLING, 1],
        ["unknown", new DialOutcomeUnknownError(new Error("mock_slow")), CALLING, 1],
        ["not placed", new Error("mock_slow"), { ...WAITING, attempts: 1 }, 2],
      ] as const) {
        const y = await campaign(uid, agent);
        g.__campgateDialHook = async () => {
          if (when === "during") {
            await lose();
            await pause();
          }
          if (error) throw error;
        };
        if (when === "after") await db.execute(sql.raw("ALTER TABLE events ENABLE TRIGGER mock_slow"));
        const turn = dispatch(y.c);
        if (when === "after") {
          await until("writing the event", async () => (await second`SELECT 1 FROM pg_stat_activity WHERE wait_event = 'PgSleep'`).length > 0);
          await lose();
        }
        assert.equal((await turn).dials, 1);
        delete g.__campgateDialHook;
        await db.execute(sql.raw("ALTER TABLE events DISABLE TRIGGER mock_slow"));
        assert.deepEqual(await contactRow(y.contact), left, `${when}: ${what}`);
        assert.equal(await calls(y.c, y.contact, 1), all, `${when}: ${what}`);
      }
    }
    await db.execute(sql.raw("DROP TRIGGER mock_slow ON events"));
    // No transaction is open while a request is out, a turn's or a test call's.
    const y = await campaign(uid, agent);
    let open = -1;
    g.__campgateDialHook = async () => {
      open = (await second`SELECT 1 FROM pg_stat_activity WHERE state LIKE 'idle in transaction%'`).length;
    };
    assert.equal((await dispatch(y.c)).dials, 1);
    assert.equal(open, 0);
    // The route refuses a campaign that has an agent of the app: this one is given it as the call is checked.
    await number(uid, "+15550100023");
    const z = await campaign(uid, await plainAgent(uid), 0);
    let test: ReturnType<typeof place> | undefined;
    await second.begin(async (tx) => {
      await tx`SELECT id FROM users WHERE id = ${uid} FOR UPDATE`;
      test = place(uid, z.c);
      await blocked();
      await tx`UPDATE campaigns SET agent_id = ${agent} WHERE id = ${z.c}`;
    });
    open = -1;
    assert.deepEqual([await test, open], [[200, undefined, 1], 0]);
    delete g.__campgateDialHook;
    console.error = quiet;
    console.log("ok: 7. connections lost before, during and after the request: one call, unless it was clearly not placed");
  }
  await second.end();
  console.log("ALL CALL-CENTRES DIAL CHECK DB TESTS PASSED");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    say(e);
    process.exit(1);
  });
