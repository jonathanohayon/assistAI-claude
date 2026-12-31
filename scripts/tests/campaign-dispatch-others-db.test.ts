// The campaigns the call-centres app has nothing to do with, through the REAL
// dispatcher and claim against a THROWAWAY Postgres, with CAMPAIGN_DISPATCH
// off, dry and on. The dial is a double: it records its arguments, and refuses
// or loses some.
//   1. what is claimed, every row written (campaign_contacts, campaigns,
//      events, app_settings), the order and the calls asked for are those of
//      the recording (fixtures/campaign-dispatch-others.json), made with the
//      dispatcher as it was before it knew that app;
//   2. the database's connections lost before, during and after the request:
//      how many requests leave;
//   3. the app's contacts among them, all their checks passing: turn after
//      turn the same contacts are claimed and called as in the recording
//      (fixtures/campaign-dispatch-mixed.json, by the same dispatcher). Within
//      a turn, the other sites' are called first: the only difference.
// To record again: DISPATCH_OTHERS_RECORD=<file> (absolute; the second one
// goes to <file>.mixed). It also writes
// the claims in the order they came: the database promises none, so the
// dispatcher is given them by id here, and calls them in the order given.
// Run with:  bash scripts/campaign-dispatch-others-db.sh
// Skipped in a plain `npm test`. Mock data only (example.test, +1555 numbers).

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

import { sale } from "./lib/call-centres-agent-samples";

const url = process.env.DISPATCH_OTHERS_DB_URL;
if (!url) {
  console.log("SKIPPED campaign-dispatch-others-db (run bash scripts/campaign-dispatch-others-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND)/.test(k))) throw new Error("refusing to run with provider env set");
if (!(globalThis as { __campgateHooks?: boolean }).__campgateHooks) throw new Error("module hooks missing: run through scripts/campaign-dispatch-others-db.sh");
process.env.DATABASE_URL = url;
delete process.env.CAMPAIGN_DISPATCH;
globalThis.fetch = (async () => {
  throw new Error("network is disabled in this test");
}) as typeof fetch;

type Row = Record<string, unknown>;
const FIXTURE = new URL("./fixtures/campaign-dispatch-others.json", import.meta.url);
const MIXED = new URL("./fixtures/campaign-dispatch-mixed.json", import.meta.url);
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const num = (n: number) => `+1555010${String(n).padStart(4, "0")}`;
const REFUSED = num(9001);
const UNKNOWN = num(9002);

const RECEPTION = id(0xa1);
const VOX = id(0xa2);
const TRIAL = id(0xa3); // refused by the trial gate
const EXPIRED = id(0xa4); // refused by the expired gate
const OPEN = { timezone: "UTC", days: [0, 1, 2, 3, 4, 5, 6], startHour: 0, endHour: 24, respectDnc: true };

async function main() {
  const { sql } = await import("drizzle-orm");
  const { default: postgres } = await import("postgres");
  const { db } = await import("../../lib/db");
  const { alertClock } = await import("../../lib/alerts");
  const { claimCampaignJobs } = await import("../../lib/campaigns/claim");
  const { DialOutcomeUnknownError } = await import("../../lib/campaigns/dial-outcome");
  const { dispatchDueJobs } = await import("../../lib/campaigns/dispatch");
  alertClock.now = () => Date.parse("2026-12-29T12:00:00Z");
  const rows = async (q: ReturnType<typeof sql>) => (await db.execute(q)) as unknown as Row[];

  async function seed() {
    for (const table of ["events", "app_settings", "users"]) await db.execute(sql.raw(`DELETE FROM ${table}`));
    for (const [uid, site] of [[RECEPTION, "reception"], [VOX, "vox"], [TRIAL, "reception"], [EXPIRED, "vox"]] as const) {
      await db.execute(sql`INSERT INTO users (id, email, password_hash, subscription_plan, email_verified, site) VALUES (${uid}, ${`others-${uid.slice(-2)}@example.test`}, 'x', 'global', true, ${site})`);
    }
    await db.execute(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${RECEPTION}, ${num(1)})`);
    await db.execute(sql`INSERT INTO outbound_agents (id, user_id, name) VALUES (${id(0xe1)}, ${VOX}, 'Mock')`);
    const campaign = (n: number, uid: string, over: Row = {}) => {
      const c = { status: "running", from: "", concurrency: 10, agent: null, window: OPEN, ...over };
      return db.execute(sql`INSERT INTO campaigns (id, user_id, name, status, from_number, concurrency, agent_id, call_window, objective, goal_preset, created_at)
        VALUES (${id(n)}, ${uid}, ${`Mock ${n}`}, ${c.status}, ${c.from}, ${c.concurrency}, ${c.agent}, ${JSON.stringify(c.window)}::jsonb, 'Mock objective', 'custom', to_timestamp(1700000000 + ${n}::int))`);
    };
    await campaign(0xc1, RECEPTION, { from: num(1) }); // its own number
    await campaign(0xc2, VOX, { agent: id(0xe1), from: num(2) }); // not its number
    await campaign(0xc3, RECEPTION, { concurrency: 2 }); // fewer lines than contacts
    await campaign(0xc4, TRIAL);
    await campaign(0xc5, EXPIRED);
    await campaign(0xc6, VOX, { window: { ...OPEN, endHour: 0 } }); // closed
    await campaign(0xc7, VOX, { window: { ...OPEN, timezone: "Mock/Nowhere" } });
    await campaign(0xc8, RECEPTION, { status: "paused" });
    let k = 0x100;
    const contact = (c: number, uid: string, over: Row = {}) => {
      const x = { number: num(k), status: "queued", attempts: 0, due: null, claimed: null, state: "", vars: { ville: "Lyon" }, ...over };
      k++;
      // Dates in minutes from now; created in the reverse order of the ids.
      return db.execute(sql`INSERT INTO campaign_contacts (id, campaign_id, user_id, phone_number, contact_name, vars, status, attempts, next_attempt_at, claimed_at, call_state, created_at)
        VALUES (${id(k)}, ${id(c)}, ${uid}, ${x.number}, ${`Mock ${k}`}, ${JSON.stringify(x.vars)}::jsonb, ${x.status}, ${x.attempts},
          now() + make_interval(mins => ${x.due}::int), now() + make_interval(mins => ${x.claimed}::int), ${x.state}, to_timestamp(1700000000 - ${k}::int))`);
    };
    for (const [c, uid] of [[0xc1, RECEPTION], [0xc2, VOX]] as const) {
      await contact(c, uid);
      await contact(c, uid, { due: -5 });
      await contact(c, uid, { due: 60 }); // not yet
      await contact(c, uid, { attempts: 1, due: -30, state: "ended" }); // a retry
      await contact(c, uid, { number: REFUSED });
      await contact(c, uid, { number: REFUSED, attempts: 1, due: -1 });
      await contact(c, uid, { number: REFUSED, attempts: 2, due: -1 }); // its last try
      await contact(c, uid, { number: UNKNOWN });
      await contact(c, uid, { status: "claimed", attempts: 1, claimed: -20 }); // a claim that expired
      await contact(c, uid, { status: "claimed", attempts: 1, claimed: -2 });
      await contact(c, uid, { status: "calling", attempts: 1, state: "in_call" });
      await contact(c, uid, { status: "completed", attempts: 1, state: "ended" });
      await contact(c, uid, { vars: { __test: "true" } });
    }
    for (let i = 0; i < 5; i++) await contact(0xc3, RECEPTION, { due: [null, -9, null, -1, 5][i] });
    for (const [c, uid] of [[0xc4, TRIAL], [0xc5, EXPIRED], [0xc6, VOX], [0xc7, VOX], [0xc8, RECEPTION]] as const) {
      await contact(c, uid);
      await contact(c, uid, { due: -1, attempts: 1 });
    }
  }

  /** Every row of the four tables, a line each; a date as whole minutes from now. */
  const state = async () => {
    const minutes = (column: string) => sql.raw(`round(extract(epoch FROM ${column} - now()) / 60)::int`);
    const lines = async (table: string, q: ReturnType<typeof sql>) => (await rows(q)).map((row) => `${table} ${JSON.stringify(Object.values(row))}`);
    return [
      ...(await lines("contact", sql`SELECT right(id::text, 4) AS a, right(campaign_id::text, 2) AS b, status AS c, attempts AS d, call_state AS e, ${minutes("next_attempt_at")} AS f,
        ${minutes("claimed_at")} AS g, ${minutes("call_state_at")} AS h, contact_name AS i, phone_number AS j, vars::text AS k FROM campaign_contacts`)),
      ...(await lines("campaign", sql`SELECT (to_jsonb(c) - 'updated_at')::text AS a, ${minutes("updated_at")} AS b FROM campaigns c`)),
      ...(await lines("setting", sql`SELECT key AS a, regexp_replace(value, '"at":"[^"]+"', '"at":"now"', 'g') AS b FROM app_settings`)),
      ...(await lines("event", sql`SELECT source AS a, level AS b, event AS c, message AS d, user_id AS e, metadata::text AS f FROM events`)),
    ].toSorted();
  };
  /** The lines of `a` that `b` does not have, as many times as it lacks them. */
  const without = (a: string[], b: string[]) => {
    const left = [...b];
    return a.filter((line) => {
      const at = left.indexOf(line);
      if (at >= 0) left.splice(at, 1);
      return at < 0;
    });
  };

  // ── 1. The recording ──────────────────────────────────────────────────
  const recorded: Row = {};
  const inOrder: Row = {};
  const quiet = { error: console.error, log: console.log, warn: console.warn };
  for (const [what, mode, limit, source, campaignId] of [
    ["off", "off", 50, "cron", undefined],
    ["dry", "dry", 50, "cron", undefined],
    ["dry, a start", "dry", 3, "start", id(0xc1)],
    ["on", "on", 50, "cron", undefined],
    ["on, fewer than are due", "on", 7, "cron", undefined],
    ["on, a start", "on", 10, "start", id(0xc2)],
  ] as const) {
    await seed();
    const turns: Row[] = [];
    const orders: Row[] = [];
    // The second turn a while later, then one right after it.
    for (const turn of [1, 2, 3]) {
      if (turn === 2) await db.execute(sql`UPDATE campaign_contacts SET next_attempt_at = next_attempt_at - interval '6 minutes'`);
      const before = await state();
      const order: string[] = [];
      const claims: Row[] = [];
      const calls: Row[] = [];
      Object.assign(console, { error: () => {}, log: () => {}, warn: () => {} });
      const result = await dispatchDueJobs(
        limit,
        source,
        {
          env: { CAMPAIGN_DISPATCH: mode },
          claim: async (...a) => {
            const jobs = await claimCampaignJobs(...a);
            order.push(...jobs.map((job) => job.contactId));
            jobs.sort((x, y) => x.contactId.localeCompare(y.contactId));
            for (const { site, putBehind, ...job } of jobs as ((typeof jobs)[number] & { site?: string; putBehind?: number })[]) {
              // Not in the recording: the owner's site, and the place of the app's own contacts.
              if (!process.env.DISPATCH_OTHERS_RECORD) assert.deepEqual([site, putBehind], [[VOX, EXPIRED].includes(job.userId) ? "vox" : "reception", 0]);
              claims.push(job);
            }
            return jobs;
          },
          dial: async (o) => {
            calls.push({ ...o });
            if (o.phoneNumber === REFUSED) throw new Error("mock refusal");
            if (o.phoneNumber === UNKNOWN) throw new DialOutcomeUnknownError(new Error("mock timeout"));
            return { roomName: o.roomName, participantId: "PA_mock" };
          },
          salesTrialGate: async (uid) => (uid === TRIAL ? "sales_trial_ended" : null),
          expiredGate: async (uid) => uid === EXPIRED,
        },
        campaignId ? { campaignId } : {},
      ).finally(() => Object.assign(console, quiet));
      const after = await state();
      const lines = (list: Row[]) => list.map((x) => JSON.stringify(x)).toSorted();
      turns.push({ result, claims: lines(claims), calls: calls.map((x) => JSON.stringify(x)), gone: without(before, after), written: without(after, before) });
      orders.push({ order });
    }
    recorded[what] = turns;
    inOrder[what] = orders;
  }
  if (process.env.DISPATCH_OTHERS_RECORD) {
    writeFileSync(process.env.DISPATCH_OTHERS_RECORD, `${JSON.stringify(recorded, null, 1)}\n`);
    writeFileSync(`${process.env.DISPATCH_OTHERS_RECORD}.order`, `${JSON.stringify(inOrder, null, 1)}\n`);
    console.log("recorded");
  } else {
    const fixture = JSON.parse(readFileSync(FIXTURE, "utf8")) as Record<string, Row[]>;
    assert.deepEqual(Object.keys(recorded), Object.keys(fixture));
    for (const [what, turns] of Object.entries(JSON.parse(JSON.stringify(recorded)) as Record<string, Row[]>)) {
      for (const [i, turn] of turns.entries()) for (const part of Object.keys(turn)) assert.deepEqual(turn[part], fixture[what]![i]![part], `${what}, turn ${i + 1}: ${part}`);
    }
    // The recording holds what it is there for.
    const on = fixture.on![0] as { calls: string[]; claims: string[]; result: Row };
    assert.ok(on.calls.length >= 14 && on.claims.length > on.calls.length && Number(on.result.failed) === 8);
    console.log("ok: 1. off, dry and on: claims, rows, order and calls are those of the recording");
  }

  // ── 2. The database's connections lost around the request ─────────────
  {
    const second = postgres(url!, { max: 1, prepare: false });
    const lose = () => second`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE backend_type = 'client backend' AND pid <> pg_backend_pid()`;
    const pause = () => new Promise((r) => setTimeout(r, 150));
    await seed();
    await db.execute(sql`DELETE FROM campaign_contacts`);
    await db.execute(sql.raw(`
      CREATE FUNCTION mock_refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'mock'; END $$;
      CREATE FUNCTION mock_slow() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(1); RETURN NEW; END $$;
      CREATE CONSTRAINT TRIGGER mock_late AFTER UPDATE ON campaign_contacts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.status = 'calling') EXECUTE FUNCTION mock_refuse();
      ALTER TABLE campaign_contacts DISABLE TRIGGER mock_late;
      CREATE TRIGGER mock_slow BEFORE INSERT ON events FOR EACH ROW WHEN (NEW.event IN ('campaign_dial', 'campaign_dial_failed')) EXECUTE FUNCTION mock_slow();
      ALTER TABLE events DISABLE TRIGGER mock_slow;`));
    let k = 0x900;
    for (const [when, answer, first, all, left] of [
      ["before the mark", "placed", 1, 1, "calling"],
      ["as the mark is saved", "placed", 0, 1, "queued"],
      ["during", "placed", 1, 1, "calling"],
      ["during", "unknown", 1, 1, "calling"],
      ["during", "refused", 1, 3, "queued"],
      ["after", "placed", 1, 1, "calling"],
      ["after", "unknown", 1, 1, "calling"],
      ["after", "refused", 1, 3, "queued"],
    ] as const) {
      const x = id(++k);
      await db.execute(sql`INSERT INTO campaign_contacts (id, campaign_id, user_id, phone_number) VALUES (${x}, ${id(0xc1)}, ${RECEPTION}, ${num(1)})`);
      let requests = 0;
      const turn = (lost: string) =>
        dispatchDueJobs(10, "cron", {
          env: { CAMPAIGN_DISPATCH: "on" },
          claim: async (...a) => {
            const jobs = await claimCampaignJobs(...a);
            if (lost === "before the mark") await lose().then(pause);
            return jobs;
          },
          dial: async (o) => {
            assert.equal(o.contactId, x);
            requests++;
            if (lost === "during") await lose().then(pause);
            if (answer === "refused") throw new Error("mock refusal");
            if (answer === "unknown") throw new DialOutcomeUnknownError(new Error("mock timeout"));
            return { roomName: o.roomName, participantId: "PA_mock" };
          },
          salesTrialGate: async () => null,
          expiredGate: async () => false,
        });
      console.error = () => {};
      const set = (table: string, trigger: string, on: boolean) => db.execute(sql.raw(`ALTER TABLE ${table} ${on ? "ENABLE" : "DISABLE"} TRIGGER ${trigger}`));
      if (when === "as the mark is saved") await set("campaign_contacts", "mock_late", true);
      if (when === "after") await set("events", "mock_slow", true);
      const going = turn(when);
      if (when === "after") {
        for (let i = 0; (await second`SELECT 1 FROM pg_stat_activity WHERE wait_event = 'PgSleep'`).length === 0; i++) {
          assert.ok(i < 400, "test: the event is never written");
          await new Promise((r) => setTimeout(r, 10));
        }
        await lose();
      }
      await going;
      await set("campaign_contacts", "mock_late", false);
      await set("events", "mock_slow", false);
      const what = `${when}, ${answer}`;
      assert.equal(requests, first, what);
      assert.equal((await rows(sql`SELECT status FROM campaign_contacts WHERE id = ${x}`))[0]!.status, left, what);
      for (let i = 0; i < 4; i++) {
        await db.execute(sql`UPDATE campaign_contacts SET next_attempt_at = NULL WHERE id = ${x}`);
        await turn("");
      }
      console.error = quiet.error;
      assert.equal(requests, all, `${what}: in all`);
      await db.execute(sql`DELETE FROM campaign_contacts`);
    }
    await second.end();
    console.log("ok: 2. connections lost before, during and after the request: one request, unless it was clearly refused");
  }

  // ── 3. The app's contacts among the others ────────────────────────────
  {
    const { saveAgent } = await import("../../lib/call-centres-api/agent");
    const { checkAgentInput } = await import("../../lib/call-centres-api/agent-input");
    const input = checkAgentInput(sale());
    assert.ok(input.ok);
    for (const table of ["events", "app_settings", "users"]) await db.execute(sql.raw(`DELETE FROM ${table}`));
    // Four accounts, two campaigns each; the contacts are created one campaign after the other, again and again.
    const LIMIT = 10;
    const ours = new Set<string>();
    const lists: { c: string; uid: string; site: string }[] = [];
    for (const [a, site] of ["leads", "reception", "leads", "vox"].entries()) {
      const uid = id(0xb1 + a);
      await db.execute(sql`INSERT INTO users (id, email, password_hash, subscription_plan, subscription_status, email_verified, locale, site)
        VALUES (${uid}, ${`mixed-${a}@example.test`}, 'x', 'premium', 'active', true, 'fr', ${site})`);
      const agent = site === "leads" ? (await saveAgent(uid, input.value))!.id : null;
      for (const lines of [2, 4]) {
        const c = id(0xd0 + lists.length);
        await db.execute(sql`INSERT INTO campaigns (id, user_id, name, status, concurrency, agent_id, call_window) VALUES (${c}, ${uid}, 'Mock', 'running', ${lines}, ${agent}, ${JSON.stringify(OPEN)}::jsonb)`);
        lists.push({ c, uid, site });
      }
    }
    const contacts: string[] = [];
    for (let i = 0; i < 72; i++) {
      const { c, uid, site } = lists[(i * 3) % 8]!;
      const x = id(0xa00 + i);
      contacts.push(x);
      if (site === "leads") ours.add(x);
      // Some wait after an earlier call, due by now.
      await db.execute(sql`INSERT INTO campaign_contacts (id, campaign_id, user_id, phone_number, attempts, next_attempt_at, created_at)
        VALUES (${x}, ${c}, ${uid}, ${num(i)}, ${i % 5 === 0 ? 1 : 0}, ${i % 5 === 0 ? sql`now() - interval '1 minute'` : null}, to_timestamp(1700000000 + ${i}::int))`);
    }

    const turns: Row[] = [];
    const since = new Map<string, number>();
    const again = new Set<string>();
    for (let n = 1; n <= 40; n++) {
      // A call lasts one turn or two; one contact in seven is then queued again, once.
      for (const [x, began] of since) {
        const i = contacts.indexOf(x);
        if (n - began < 1 + (i % 2)) continue;
        since.delete(x);
        const retry = i % 7 === 0 && !again.has(x);
        if (retry) again.add(x);
        await db.execute(sql`UPDATE campaign_contacts SET status = ${retry ? "queued" : "completed"}, call_state = 'ended', next_attempt_at = ${retry ? sql`now() - interval '1 second'` : null} WHERE id = ${x}`);
      }
      const claimed: string[] = [];
      const called: string[] = [];
      Object.assign(console, { error: () => {}, log: () => {}, warn: () => {} });
      await dispatchDueJobs(LIMIT, "cron", {
        env: { CAMPAIGN_DISPATCH: "on" },
        claim: async (...a) => {
          const jobs = await claimCampaignJobs(...a);
          claimed.push(...jobs.map((job) => job.contactId));
          return jobs;
        },
        dial: async (o) => {
          called.push(o.contactId);
          since.set(o.contactId, n);
          return { roomName: o.roomName, participantId: "PA_mock" };
        },
        salesTrialGate: async () => null,
        expiredGate: async () => false,
      }).finally(() => Object.assign(console, quiet));
      if (claimed.length === 0 && since.size === 0) break;
      if (!process.env.DISPATCH_OTHERS_RECORD) {
        // The others first, in the order the claim gave them; then the app's.
        const others = claimed.filter((x) => !ours.has(x));
        assert.deepEqual(called.slice(0, others.length), others, `turn ${n}: the others, as claimed`);
      }
      const left = await rows(sql`SELECT right(id::text, 4) AS id, status, attempts FROM campaign_contacts ORDER BY id`);
      turns.push({ claimed: claimed.toSorted(), called: called.toSorted(), contacts: left.map((x) => `${x.id} ${x.status} ${x.attempts}`) });
    }
    if (process.env.DISPATCH_OTHERS_RECORD) {
      writeFileSync(`${process.env.DISPATCH_OTHERS_RECORD}.mixed`, `[\n${turns.map((turn) => JSON.stringify(turn)).join(",\n")}\n]\n`);
    } else {
      const fixture = JSON.parse(readFileSync(MIXED, "utf8")) as { claimed: string[]; called: string[]; contacts: string[] }[];
      for (const [i, turn] of turns.entries()) for (const part of ["claimed", "called", "contacts"] as const) assert.deepEqual(turn[part], fixture[i]?.[part], `turn ${i + 1}: ${part}`);
      assert.equal(turns.length, fixture.length);
      // The recording holds what it is there for: full turns, of both, and everybody called.
      const full = fixture.filter((turn) => turn.called.length === LIMIT && turn.called.some((x) => ours.has(x)) && turn.called.some((x) => !ours.has(x)));
      assert.ok(full.length >= 3, `${full.length}`);
      assert.deepEqual([...new Set(fixture.flatMap((turn) => turn.called))].toSorted(), contacts);
      console.log("ok: 3. the app's contacts among the others: claimed and called in the same turns as in the recording");
    }
  }
  console.log("ALL OTHER CAMPAIGNS DISPATCH DB TESTS PASSED");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
