// How long the check before a call may take, against a THROWAWAY Postgres,
// through the REAL dispatcher. The dial is a double: it records, with the time.
//   1. a check without an answer in time: no call, and the others of the turn
//      were all placed before it;
//   2. an answer around the limit; a mark saved after it;
//   3. the checks of a whole turn: two timeouts in a row, then the time spent;
//   4. a contact whose check always times out;
//   5. what follows a check is limited too;
//   6. two turns, a start and a change of the hours at once: every count kept;
//   7. a turn that throws gives back the contacts it checked;
//   8. the checks have a connection of their own, closed when unused;
//   9. their connection cut, or refused: the next check has another, an admin
//      is told;
//  10. the contacts of the other sites are called whatever becomes of the checks.
// Provoked states (declared): rows seeded by SQL, triggers that wait, and a
// proxy that holds a connection.
// Plain `npm test` skips it. Run it with:  bash scripts/call-centres-check-limits-db.sh
// Mock data only (example.test, +1555 numbers).

import assert from "node:assert/strict";

import { sale } from "./lib/call-centres-agent-samples";
import { holdingProxy } from "./lib/holding-db-proxy";

const url = process.env.CALL_CENTRES_CHECK_LIMITS_DB_URL;
if (!url) {
  console.log("skip: call-centres check limits DB part (no CALL_CENTRES_CHECK_LIMITS_DB_URL — see scripts/call-centres-check-limits-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /HYP|^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|CAMPAIGN_/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
if (!(globalThis as { __lockOrderHooks?: boolean }).__lockOrderHooks) throw new Error("module hooks missing: run through scripts/call-centres-check-limits-db.sh");
globalThis.fetch = (async () => {
  throw new Error("network is disabled in this test");
}) as typeof fetch;

type Row = Record<string, unknown>;
const g = globalThis as {
  __campgateDials?: { contactId: string }[];
  __campgateDialHook?: (o: { contactId: string }) => Promise<void>;
  __delacctSession?: { user: { id: string; email?: string } } | null;
};
/** Kept: a test that fails while a turn runs silently is still told. */
const say = console.error;
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

/** What the transaction of a check begins with. */
const CHECK = "set_config(name";

async function main() {
  const proxy = await holdingProxy(Number(new URL(url!).port), CHECK);
  process.env.DATABASE_URL = url!.replace(/:\d+\//, `:${proxy.port}/`);
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { default: postgres } = await import("postgres");
  const { alertClock } = await import("../../lib/alerts");
  const { saveAgent } = await import("../../lib/call-centres-api/agent");
  const { checkAgentInput } = await import("../../lib/call-centres-api/agent-input");
  const { AFTERWARDS_MS, CHECK_MS, OPEN_MS, TURN_MS } = await import("../../lib/call-centres-api/check-limits");
  const { onOwnConnection } = await import("../../lib/call-centres-api/own-connection");
  const { db } = await import("../../lib/db");
  const { markIfAllowed } = await import("../../lib/call-centres-api/dial-check");
  const { countSlow } = await import("../../lib/call-centres-api/check-turn");
  const { UNREAD_SETTING } = await import("../../lib/call-centres-api/dial-check");
  const { dispatchDueJobs } = await import("../../lib/campaigns/dispatch");
  const claims = await import("../../lib/campaigns/claim");
  /** The claim gives its contacts in no order: here by date, ours before the others'. */
  const claimCampaignJobs: typeof claims.claimCampaignJobs = async (...a) => (await claims.claimCampaignJobs(...a)).sort((x, y) => x.contactId.localeCompare(y.contactId));
  const { runCampaignRelease, STUCK_CALL_RELEASE_MINUTES } = await import("../../lib/campaigns/release");
  const testCall = await import("../../app/api/dashboard/campaigns/[id]/test-call/route");
  alertClock.now = () => Date.parse("2026-12-29T12:00:00Z");

  // The test's own connection: straight to the database.
  const own = postgres(url!, { max: 4, prepare: false });
  const { drizzle } = await import("drizzle-orm/postgres-js");
  const direct = drizzle(own);
  const run = async (q: ReturnType<typeof sql>) => (await direct.execute(q)) as unknown as Row[];
  const raw = (text: string) => run(sql.raw(text));
  const until = async (what: string, ready: () => Promise<boolean>) => {
    for (let i = 0; !(await ready()); i++) {
      assert.ok(i < 800, `test: never ${what}`);
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  /** For what must come by itself: fails the test when it doesn't. */
  const comes = async <T>(what: string, p: Promise<T>): Promise<T> => {
    let timer: NodeJS.Timeout | undefined;
    const never = new Promise<never>((_, fail) => (timer = setTimeout(() => fail(new Error(`test: never ${what}`)), 60_000)));
    return Promise.race([p, never]).finally(() => clearTimeout(timer));
  };
  const silent = async <T>(work: () => Promise<T>) => {
    console.error = () => {};
    try {
      return await work();
    } finally {
      console.error = say;
    }
  };

  // ── Seeds ─────────────────────────────────────────────────────────────
  let k = 0x1000;
  const account = async (site: string) => {
    const uid = id(++k);
    await run(sql`INSERT INTO users (id, email, password_hash, subscription_plan, subscription_status, email_verified, locale, site)
      VALUES (${uid}, ${`limits-${k}@example.test`}, 'x', 'premium', 'active', true, 'fr', ${site})`);
    return uid;
  };
  const input = checkAgentInput(sale());
  assert.ok(input.ok);
  const uid = await account("leads");
  const agent = (await saveAgent(uid, input.value))!.id;
  const them = await account("reception");
  /** Contacts in the order given, open at any hour. */
  const campaign = async (owner: string, contacts: number) => {
    const c = id(++k);
    await run(sql`INSERT INTO campaigns (id, user_id, name, status, agent_id, concurrency, call_window) VALUES
      (${c}, ${owner}, 'Mock', 'running', ${owner === uid ? agent : null}, 50, '{"timezone":"UTC","days":[0,1,2,3,4,5,6],"startHour":0,"endHour":24,"respectDnc":true}'::jsonb)`);
    const ids: string[] = [];
    for (let i = 0; i < contacts; i++) ids.push(await contact(owner, c));
    return { c, ids };
  };
  const contact = async (owner: string, c: string) => {
    const x = id(++k);
    await run(sql`INSERT INTO campaign_contacts (id, campaign_id, user_id, phone_number, created_at) VALUES (${x}, ${c}, ${owner}, '+15550100001', to_timestamp(1700000000 + ${k}::int))`);
    return x;
  };
  const state = async (x: string) => {
    const [r] = await run(sql`SELECT status, attempts, call_state, extract(epoch FROM next_attempt_at)::float8 AS due FROM campaign_contacts WHERE id = ${x}`);
    // Behind the other sites' contacts: "behind" when it was not tried, else "last".
    const place = !r!.due || (r!.due as number) > 1e9 ? "" : (r!.due as number) < 1e5 ? " behind" : " last";
    return `${r!.status} ${r!.attempts}${r!.call_state ? ` ${r!.call_state}` : ""}${place}`;
  };
  const states = (ids: string[]) => Promise.all(ids.map(state));
  const slow = async (c: string) => (await run(sql`SELECT call_window -> 'slowChecks' AS list FROM campaigns WHERE id = ${c}`))[0]!.list;
  const statusOf = async (c: string) => (await run(sql`SELECT status FROM campaigns WHERE id = ${c}`))[0]!.status;
  const over = () => run(sql`UPDATE campaigns SET status = 'archived' WHERE status = 'running'`);

  /** One turn over every account: who was called, in order and when, in ms since it began. */
  const turn = async (limit = 50, claim = claimCampaignJobs, onCall: (contact: string) => void = () => {}) => {
    const start = performance.now();
    const at: [string, number][] = [];
    g.__campgateDialHook = async (o) => {
      at.push([o.contactId, performance.now() - start]);
      onCall(o.contactId);
    };
    const r = await comes("the end of a turn", silent(() => dispatchDueJobs(limit, "cron", { env: { CAMPAIGN_DISPATCH: "on" }, claim })));
    return { called: at.map(([x]) => x), at: Object.fromEntries(at), ms: performance.now() - start, ...r };
  };
  /** The others of the turn come after ours by date, and are called first, in their order, at once. */
  const othersFirst = (t: Awaited<ReturnType<typeof turn>>, others: string[], what: string) => {
    assert.deepEqual(t.called.slice(0, others.length), others, what);
    const last = Math.max(...others.map((x) => t.at[x]!));
    assert.ok(last < 1_000, `${what}: the last of the others after ${last} ms`);
  };
  await raw(`CREATE FUNCTION mock_wait() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(TG_ARGV[0]::numeric); RETURN NEW; END $$`);
  /** The mark of these contacts waits, in its statement or as it is saved. */
  const slowMark = async (ids: string[], seconds: number, atCommit = false) => {
    const when = `FOR EACH ROW WHEN (NEW.status = 'calling' AND OLD.status = 'claimed' AND NEW.id IN (${ids.map((x) => `'${x}'`).join(",")})) EXECUTE FUNCTION mock_wait(${seconds})`;
    await raw(atCommit ? `CREATE CONSTRAINT TRIGGER mock_wait AFTER UPDATE ON campaign_contacts DEFERRABLE INITIALLY DEFERRED ${when}` : `CREATE TRIGGER mock_wait BEFORE UPDATE ON campaign_contacts ${when}`);
  };
  const noWait = () => raw("DROP TRIGGER mock_wait ON campaign_contacts");

  // ── 1. A check without an answer in time ──────────────────────────────
  {
    // The connection never answers: before the check's transaction, or in it.
    for (const [what, text] of [
      ["a read before", `from "app_settings"`],
      ["the campaign's lock", "for no key update"],
    ] as const) {
      const ours = await campaign(uid, 2);
      const others = await campaign(them, 3);
      // Held once its first call is out: the reads that come before are everybody's.
      let held: Promise<void> | undefined;
      const t = await turn(50, claimCampaignJobs, (x) => {
        if (x === others.ids[2]) held = proxy.hold(text);
      });
      await comes(text, held!);
      othersFirst(t, others.ids, `no answer, ${what}`);
      assert.deepEqual(t.called.slice(3), [ours.ids[1]], `${what}: the next contact is checked and called`);
      assert.deepEqual([t.claimed, t.dialed, t.failed], [5, 4, 0]);
      assert.ok(t.ms >= CHECK_MS - 50 && t.ms < CHECK_MS + 1_500, `${what}: ${t.ms} ms`);
      assert.deepEqual(await states(ours.ids), ["queued 0 last", "calling 1 dialing"], `${what}: it waits behind the others, its attempt given back`);
      assert.deepEqual(await slow(ours.c), [[ours.ids[0], 1, false]]);
      // The answer comes at last: the check goes no further.
      proxy.release();
      await until("over", async () => (await run(sql`SELECT 1 FROM pg_stat_activity WHERE state LIKE 'idle in transaction%'`)).length === 0);
      assert.deepEqual(await states(ours.ids), ["queued 0 last", "calling 1 dialing"], what);
      assert.deepEqual((await turn()).called, [ours.ids[0]], `${what}: called at the next turn, once`);
      assert.deepEqual((await turn()).called, []);
      await over();
    }

    // The same later in its transaction, which the database then ends.
    {
      const ours = await campaign(uid, 3);
      const others = await campaign(them, 3);
      const going = turn(50, claimCampaignJobs, (x) => {
        if (x === others.ids[2]) void proxy.hold(`update "campaign_contacts" set "status" = $1, "call_state"`).then(() => proxy.lose());
      });
      const open = async () => (await run(sql`SELECT 1 FROM pg_stat_activity WHERE state = 'idle in transaction'`)).length;
      const start = performance.now();
      await until("in its transaction", async () => (await open()) === 1);
      const t = await going;
      othersFirst(t, others.ids, "no answer, the campaign locked");
      assert.deepEqual([t.called.length, await states(ours.ids)], [3, Array(3).fill("queued 0 last")]);
      while ((await open()) && performance.now() - start < 15_000) await new Promise((r) => setTimeout(r, 50));
      const freed = performance.now() - start;
      assert.ok(freed > 5_000 && freed < 12_000, `${freed}`);
      assert.deepEqual((await turn()).called.length, 3);
      await over();
    }

    // A row in use.
    for (const what of ["contact", "campaign", "agent"] as const) {
      const ours = await campaign(uid, 4);
      const others = await campaign(them, 3);
      let t: Awaited<ReturnType<typeof turn>> | undefined;
      await own.begin(async (tx) => {
        t = await turn(50, async (...a) => {
          const jobs = await claimCampaignJobs(...a);
          if (what === "contact") await tx`SELECT 1 FROM campaign_contacts WHERE id = ${ours.ids[0]!} FOR UPDATE`;
          if (what === "campaign") await tx`SELECT 1 FROM campaigns WHERE id = ${ours.c} FOR UPDATE`;
          if (what === "agent") await tx`SELECT 1 FROM outbound_agents WHERE id = ${agent} FOR UPDATE`;
          return jobs;
        });
      });
      othersFirst(t!, others.ids, `a held ${what}`);
      if (what === "contact") {
        assert.deepEqual(t!.called.slice(3), ours.ids.slice(1));
        assert.ok(t!.ms < 2_500, `${t!.ms}`);
        // Its row could not be written either: the claim's own return, after 10 minutes, takes it back.
        assert.deepEqual([await state(ours.ids[0]!), await slow(ours.c)], ["claimed 1", [[ours.ids[0], 1, false]]]);
        await run(sql`UPDATE campaign_contacts SET claimed_at = now() - interval '11 minutes' WHERE id = ${ours.ids[0]}`);
        await turn();
        assert.deepEqual((await turn()).called, [ours.ids[0]]);
      } else {
        // Two are tried, all of them wait behind the others.
        assert.equal(t!.called.length, 3);
        assert.ok(t!.ms < 4_500, `${t!.ms}`);
        assert.deepEqual(await states(ours.ids), Array(4).fill("queued 0 last"));
        assert.equal(await statusOf(ours.c), "running");
        assert.deepEqual((await turn()).called, [ours.ids[2], ours.ids[3], ours.ids[0], ours.ids[1]], "the two come last");
      }
      await over();
    }

    // A test call: the same limit, nothing dialled.
    const c = await campaign(uid, 0);
    await run(sql`INSERT INTO outbound_agents (id, user_id, name) VALUES (${id(2)}, ${uid}, 'Mock')`);
    await run(sql`UPDATE campaigns SET agent_id = ${id(2)} WHERE id = ${c.c}`);
    await run(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${uid}, '+15550100007')`);
    await run(sql`INSERT INTO users (id, email, password_hash, role, email_verified) VALUES (${id(3)}, 'admin@example.test', 'x', 'admin', true)`);
    g.__delacctSession = { user: { id: id(3) } };
    g.__campgateDials = [];
    void proxy.hold("for no key update");
    const body = JSON.stringify({ phoneNumber: "+15550100009" });
    const res = await silent(() =>
      testCall.POST(new NextRequest(`http://localhost/x?asUserId=${uid}`, { method: "POST", body, headers: { "content-type": "application/json" } }), { params: Promise.resolve({ id: c.c }) }),
    );
    assert.deepEqual([res.status, ((await res.json()) as Row).error, g.__campgateDials.length], [503, "dial_failed", 0]);
    assert.equal((await run(sql`SELECT 1 FROM app_settings WHERE key = ${UNREAD_SETTING}`)).length, 1, "counted like a check that can't be read");
    proxy.release();
    await until("over", async () => (await run(sql`SELECT 1 FROM pg_stat_activity WHERE state LIKE 'idle in transaction%'`)).length === 0);
    assert.equal((await run(sql`SELECT 1 FROM campaign_contacts WHERE campaign_id = ${c.c}`)).length, 0);
    await over();
    console.log("ok: 1. a check without an answer in time: no call, its contact waits behind the others; every other call of the turn was placed before it");
  }

  // ── 2. An answer around the limit ─────────────────────────────────────
  {
    // The mark is saved, and its answer comes this long after the check began.
    for (const [ms, called] of [[CHECK_MS - 300, true], [CHECK_MS + 1, false], [CHECK_MS + 30, false]] as const) {
      const ours = await campaign(uid, 1);
      let began = 0;
      const first = proxy.hold(`from "app_settings"`, "answer").then(() => {
        began = performance.now();
        proxy.release();
        return proxy.hold("commit", "answer");
      });
      const going = turn();
      await first;
      await new Promise((r) => setTimeout(r, began + ms - performance.now()));
      proxy.release();
      const t = await going;
      assert.deepEqual(t.called, called ? ours.ids : [], `an answer after ${ms} ms`);
      assert.deepEqual(await states(ours.ids), ["calling 1 dialing"], "the mark was saved");
      if (!called) {
        // Like any stuck call: no turn takes it, and the release ends it.
        assert.deepEqual((await turn()).called, []);
        await run(sql`UPDATE campaign_contacts SET call_state_at = now() - make_interval(mins => ${STUCK_CALL_RELEASE_MINUTES + 1}) WHERE id = ${ours.ids[0]}`);
        await runCampaignRelease({ mode: "on" });
        assert.deepEqual([await states(ours.ids), (await turn()).called], [["failed 1 ended"], []]);
      }
      await over();
    }

    // Each step under the database's limits, all of them over the code's: undone, and its contact given back.
    const w = await campaign(uid, 1);
    await run(sql`UPDATE campaigns SET call_window = call_window || '{"wrongTexts":["x"]}'::jsonb WHERE id = ${w.c}`);
    await raw(`CREATE TRIGGER mock_wait_c BEFORE UPDATE ON campaigns FOR EACH ROW EXECUTE FUNCTION mock_wait(1.7)`);
    await slowMark(w.ids, 1.8);
    let going: ReturnType<typeof turn> | undefined;
    await own.begin(async (tx) => {
      await tx`SELECT 1 FROM campaigns WHERE id = ${w.c} FOR UPDATE`;
      going = turn();
      await until("waiting for the campaign", async () => (await run(sql`SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock'`)).length > 0);
      await new Promise((r) => setTimeout(r, 850));
    });
    assert.deepEqual([(await going!).called, await state(w.ids[0]!), await slow(w.c)], [[], "queued 0 last", [[w.ids[0], 0, true]]]);
    await noWait();
    await raw("DROP TRIGGER mock_wait_c ON campaigns");
    await over();

    // Saved by the database itself after the limit.
    const ours = await campaign(uid, 2);
    const others = await campaign(them, 3);
    await slowMark([ours.ids[0]!], CHECK_MS / 1000 + 0.5, true);
    const t = await turn();
    othersFirst(t, others.ids, "a mark saved late");
    assert.deepEqual(t.called.slice(3), [ours.ids[1]]);
    await until("saved", async () => (await state(ours.ids[0]!)) === "calling 1 dialing");
    await noWait();
    assert.deepEqual((await turn()).called, [], "marked, never called");
    await over();
    console.log("ok: 2. an answer after the limit leads to no call, one just before does; a mark saved late is released like any stuck call");
  }

  // ── 3. The checks of a whole turn ─────────────────────────────────────
  {
    // Two timeouts, but not in a row: the turn goes on.
    const a = await campaign(uid, 7);
    await slowMark([a.ids[0]!, a.ids[2]!, a.ids[4]!, a.ids[5]!], 3);
    const t = await turn();
    assert.deepEqual(t.called, [a.ids[1], a.ids[3]], "the fifth and the sixth in a row end it");
    assert.deepEqual(await states(a.ids), ["queued 0 last", "calling 1 dialing", "queued 0 last", "calling 1 dialing", "queued 0 last", "queued 0 last", "queued 0 last"]);
    await noWait();
    await over();

    // The same two again and again, taken with the good ones: these come first the next time.
    const e = await campaign(uid, 4);
    await slowMark(e.ids.slice(0, 2), 3);
    assert.deepEqual((await turn()).called, []);
    assert.deepEqual((await turn()).called, e.ids.slice(2));
    assert.deepEqual(((await slow(e.c)) as unknown[][]).map(([, n]) => n), [2, 2]);
    await noWait();
    await over();

    // More of them than one turn tries: the good one doesn't wait behind them again and again.
    const f = await campaign(uid, 5);
    await slowMark(f.ids.slice(0, 4), 3);
    assert.deepEqual([(await turn()).called, (await turn()).called, (await turn()).called], [[], [], [f.ids[4]]]);
    await noWait();
    await over();

    // Each under its own limit: the time they may take together.
    const others = await campaign(them, 3);
    const b = await campaign(uid, 24);
    await slowMark(b.ids, 1.8);
    const long = await turn();
    othersFirst(long, others.ids, "many slow checks");
    const n = long.called.length - 3;
    assert.deepEqual(long.called.slice(3), b.ids.slice(0, n));
    assert.ok(n >= 14 && n <= 17, `${n} called`);
    assert.ok(long.ms > TURN_MS && long.ms < TURN_MS + CHECK_MS + AFTERWARDS_MS, `${long.ms}`);
    assert.deepEqual(await states(b.ids.slice(n)), Array(24 - n).fill("queued 0 behind"), "the others wait");
    assert.equal(await slow(b.c), null, "which counts for nobody");
    await noWait();
    assert.deepEqual((await turn()).called, b.ids.slice(n));
    await over();
    console.log("ok: 3. two timeouts in a row end the turn's checks, and so does the time they took together");
  }

  // ── 4. A contact whose check always times out ─────────────────────────
  {
    const alerts = async (key: string) => [...(await run(sql`SELECT metadata ->> 'key' AS key FROM events WHERE event = 'admin_alert_sent' AND metadata ->> 'key' LIKE ${`${key}%`}`))];
    const x = await campaign(uid, 1);
    const stuck = x.ids[0]!;
    await run(sql`UPDATE campaign_contacts SET contact_name = 'Mock Name' WHERE id = ${stuck}`);
    await slowMark([stuck], 3);
    // Alone, however often: our fault.
    for (let i = 0; i < 6; i++) {
      assert.deepEqual((await turn()).called, []);
      assert.deepEqual([await state(stuck), await slow(x.c), await statusOf(x.c)], ["queued 0 last", [[stuck, 0, true]], "running"]);
    }
    // Which is told like a check that can't be read, after 15 minutes.
    const [since] = await run(sql`SELECT value FROM app_settings WHERE key = ${UNREAD_SETTING}`);
    assert.ok(since);
    await run(sql`UPDATE app_settings SET value = ((extract(epoch FROM now()) - 16 * 60) * 1000)::bigint::text WHERE key = ${UNREAD_SETTING}`);
    await turn();
    assert.equal((await alerts(`${UNREAD_SETTING}:`)).length, 1);
    // Another one passes, in a turn without it: one timeout counts.
    await run(sql`UPDATE campaign_contacts SET next_attempt_at = now() + interval '1 hour' WHERE id = ${stuck}`);
    const good = await contact(uid, x.c);
    assert.deepEqual((await turn()).called, [good]);
    assert.deepEqual(await slow(x.c), [[stuck, 1, false]]);
    assert.equal((await run(sql`SELECT 1 FROM app_settings WHERE key = ${UNREAD_SETTING}`)).length, 0);
    await run(sql`UPDATE campaign_contacts SET next_attempt_at = NULL WHERE id = ${stuck}`);
    // Its own check passes: forgotten.
    await noWait();
    assert.deepEqual((await turn()).called, [stuck]);
    assert.equal(await slow(x.c), null);
    await run(sql`UPDATE campaign_contacts SET status = 'queued', attempts = 0, call_state = '' WHERE id = ${stuck}`);
    // From now on, one good contact each turn.
    await slowMark([stuck], 3);
    for (let i = 1; i <= 5; i++) {
      const next = await contact(uid, x.c);
      assert.deepEqual((await turn()).called, [next]);
      assert.deepEqual(await slow(x.c), i < 5 ? [[stuck, i, false]] : null);
      assert.equal(await state(stuck), i < 5 ? "queued 0 last" : "failed 0 not_placed");
      assert.equal((await alerts("call_check_timeout:")).length, i < 5 ? 0 : 1);
    }
    await noWait();
    const again = await contact(uid, x.c);
    assert.deepEqual((await turn()).called, [again], "no turn takes it again");
    assert.deepEqual([await statusOf(x.c), (await alerts("call_check_timeout:"))[0]!.key], ["running", `call_check_timeout:${stuck}`]);
    const said = await run(sql`SELECT user_id, metadata FROM events WHERE event = 'campaign_dial_skipped' AND metadata ->> 'contactId' = ${stuck}`);
    assert.deepEqual([...said].map((e) => ({ ...e })), [{ user_id: uid, metadata: { campaignId: x.c, contactId: stuck, reason: "check_timeout" } }]);
    // The attempts of the calls it did have stay.
    const y = await campaign(uid, 1);
    await run(sql`UPDATE campaign_contacts SET attempts = 4 WHERE id = ${y.ids[0]}`);
    await run(sql`INSERT INTO campaign_calls (campaign_id, contact_id, user_id, outcome) VALUES (${y.c}, ${y.ids[0]}, ${uid}, 'no_answer')`);
    for (let i = 0; i < 5; i++) await countSlow({ accountId: uid, campaignId: y.c, timedOut: [y.ids[0]!], passed: [id(1)] });
    assert.equal(await state(y.ids[0]!), "failed 1 not_placed");
    await over();
    console.log("ok: 4. a contact whose check always times out: last in the queue, set aside at the fifth counted, an admin told; when all of them do, nobody is");
  }

  // ── 5. What follows a check ───────────────────────────────────────────
  {
    // The reason can't be written, nor the contact given back.
    const others = await campaign(them, 3);
    const c = await campaign(uid, 1);
    await run(sql`UPDATE campaigns SET agent_id = NULL WHERE id = ${c.c}`);
    await raw(`CREATE TRIGGER mock_wait_c BEFORE UPDATE ON campaigns FOR EACH ROW EXECUTE FUNCTION mock_wait(20)`);
    await raw(`CREATE TRIGGER mock_wait_b BEFORE UPDATE ON campaign_contacts FOR EACH ROW WHEN (NEW.status = 'queued' AND OLD.status = 'claimed') EXECUTE FUNCTION mock_wait(20)`);
    const t = await turn();
    othersFirst(t, others.ids, "a pause that can't be written");
    assert.ok(t.ms < 2 * AFTERWARDS_MS, `${t.ms}`);
    assert.deepEqual([t.called.length, await state(c.ids[0]!), await statusOf(c.c)], [3, "claimed 1", "running"]);
    await over().catch(() => {});
    await raw("DROP TRIGGER mock_wait_c ON campaigns");
    await over();

    // A timeout, then nothing of the end of the turn can be written.
    const d = await campaign(uid, 1);
    await slowMark(d.ids, 3);
    let u: Awaited<ReturnType<typeof turn>> | undefined;
    await own.begin(async (tx) => {
      await tx`INSERT INTO app_settings (key, value) VALUES (${UNREAD_SETTING}, '0') ON CONFLICT (key) DO UPDATE SET value = '0'`;
      u = await turn();
      assert.equal((await run(sql`SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock'`)).length, 0, "nothing waits for the row any more");
    });
    assert.ok(u!.ms < 2_000 + AFTERWARDS_MS + 1_000, `${u!.ms}`);
    assert.deepEqual([u!.called, await state(d.ids[0]!)], [[], "claimed 1"]);
    await raw("DROP TRIGGER mock_wait_b ON campaign_contacts");
    await noWait();
    await over();
    // A timeout, then the connection of what follows never answers: the turn ends all the same.
    const e = await campaign(uid, 1);
    await slowMark(e.ids, 3);
    const stuck = proxy.hold("skip locked");
    const v = turn();
    await comes("skip locked", stuck);
    const freed = setTimeout(() => proxy.release(), 20_000);
    assert.ok((await v).ms < 2_000 + AFTERWARDS_MS + 1_000, `${(await v).ms}`);
    clearTimeout(freed);
    assert.deepEqual([(await v).called, await state(e.ids[0]!)], [[], "queued 0 last"], "written by the next connection");
    proxy.release();
    await until("over", async () => (await run(sql`SELECT 1 FROM pg_stat_activity WHERE state LIKE 'idle in transaction%'`)).length === 0);
    await noWait();
    await over();
    console.log("ok: 5. what follows a check is limited too");
  }

  // ── 6. Counts written at once ─────────────────────────────────────────
  {
    const waiting = (n: number) => until(`${n} waiting`, async () => (await run(sql`SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock'`)).length === n);
    // Two turns, a start and a change of the hours (which keeps the column's other keys), all at once.
    const c = await campaign(uid, 2);
    const hours = { days: [1], windows: [{ startMinute: 60, endMinute: 120 }] };
    await run(sql`UPDATE campaigns SET status = 'paused', call_window = call_window || '{"wrongTexts":["x"]}'::jsonb WHERE id = ${c.c}`);
    let all: Promise<unknown> | undefined;
    await own.begin(async (tx) => {
      await tx`SELECT 1 FROM campaigns WHERE id = ${c.c} FOR UPDATE`;
      all = Promise.all([
        countSlow({ accountId: uid, campaignId: c.c, timedOut: [c.ids[0]!], passed: [id(1)] }),
        countSlow({ accountId: uid, campaignId: c.c, timedOut: [c.ids[1]!], passed: [id(1)] }),
        own.begin(async (other) => {
          const [held] = await other`SELECT call_window FROM campaigns WHERE id = ${c.c} FOR NO KEY UPDATE`;
          await other`UPDATE campaigns SET call_window = ${JSON.stringify({ ...(held!.call_window as Row), hours })}::jsonb WHERE id = ${c.c}`;
        }),
        run(sql`UPDATE campaigns SET status = 'running', started_at = now() WHERE id = ${c.c}`),
      ]);
      // The two turns' go one after the other.
      await waiting(3);
    });
    await all;
    const [after] = await run(sql`SELECT status, call_window FROM campaigns WHERE id = ${c.c}`);
    const kept = after!.call_window as Row;
    assert.deepEqual([after!.status, kept.hours, kept.wrongTexts, kept.startHour, kept.endHour], ["running", hours, ["x"], 0, 24]);
    assert.deepEqual((kept.slowChecks as unknown[][]).toSorted(), [[c.ids[0], 1, false], [c.ids[1], 1, false]]);
    await over();

    // The same, by the dispatcher itself: a turn and a campaign's start, each with a contact that times out and one that passes.
    const d = await campaign(uid, 4);
    await slowMark([d.ids[0]!, d.ids[2]!], 3);
    const jobs = await claimCampaignJobs(50, { campaignId: d.c });
    assert.equal(jobs.length, 4);
    const share = (ids: string[]) => async () => jobs.filter((job) => ids.includes(job.contactId));
    g.__campgateDials = [];
    delete g.__campgateDialHook;
    const go = (source: "cron" | "start", ids: string[]) => dispatchDueJobs(50, source, { env: { CAMPAIGN_DISPATCH: "on" }, claim: share(ids) }, source === "start" ? { campaignId: d.c } : {});
    await silent(() => Promise.all([go("cron", d.ids.slice(0, 2)), go("start", d.ids.slice(2))]));
    assert.deepEqual(g.__campgateDials.map((o) => o.contactId).toSorted(), [d.ids[1], d.ids[3]]);
    assert.deepEqual(((await slow(d.c)) as unknown[][]).toSorted(), [[d.ids[0], 1, false], [d.ids[2], 1, false]]);
    assert.deepEqual(await states(d.ids), ["queued 0 last", "calling 1 dialing", "queued 0 last", "calling 1 dialing"]);
    await noWait();
    await over();
    console.log("ok: 6. two turns, a start and a change of the hours at once: every count is kept");
  }

  // ── 7. A turn that throws ─────────────────────────────────────────────
  {
    const late = await campaign(uid, 1);
    const wrong = await account("leads");
    const other = await campaign(uid, 1);
    await run(sql`UPDATE campaigns SET user_id = ${wrong} WHERE id = ${other.c}`);
    await run(sql`UPDATE campaign_contacts SET user_id = ${wrong} WHERE campaign_id = ${other.c}`);
    await slowMark(late.ids, 3);
    g.__campgateDialHook = async () => {};
    g.__campgateDials = [];
    const failure = new Error("mock gate");
    const expiredGate = async (userId: string) => {
      if (userId === wrong) throw failure;
      return false;
    };
    await run(sql`DELETE FROM app_settings WHERE key = ${UNREAD_SETTING}`);
    await assert.rejects(silent(() => dispatchDueJobs(50, "cron", { env: { CAMPAIGN_DISPATCH: "on" }, claim: claimCampaignJobs, expiredGate })), (e) => e === failure);
    assert.deepEqual([g.__campgateDials.length, await state(late.ids[0]!), await slow(late.c)], [0, "queued 0 last", [[late.ids[0], 0, true]]]);
    assert.equal((await run(sql`SELECT 1 FROM app_settings WHERE key = ${UNREAD_SETTING}`)).length, 1);
    assert.equal(await state(other.ids[0]!), "claimed 1", "not checked: the claim returns it, as any other");
    await noWait();
    await over();
    console.log("ok: 7. a turn that throws gives back the contacts it checked, and its error is the first one");
  }

  /** Their own connection is, once unused. */
  const closed = () => until("closed", async () => proxy.connections() === 0);

  // ── 8. Their own connection ───────────────────────────────────────────
  {
    // What the site's own client sends.
    const bySite: string[] = [];
    type Client = { unsafe: (text: string, ...rest: unknown[]) => unknown; begin: (work: (tx: Client) => unknown) => unknown };
    const listen = (client: Client) => {
      const { unsafe } = client;
      client.unsafe = (text, ...rest) => {
        bySite.push(text);
        return unsafe(text, ...rest);
      };
      return client;
    };
    const client = listen((db as unknown as { session: { client: Client } }).session.client);
    const { begin } = client;
    client.begin = (work) => begin((tx) => work(listen(tx)));
    /** The site's client answers, and sent nothing of a check. */
    const apart = async (what: string) => {
      await comes(`an answer to the site, ${what}`, db.execute(sql`SELECT 1`));
      assert.deepEqual(bySite.filter((text) => text.includes(CHECK) || text.includes("for no key update")), [], what);
    };
    await closed();

    // A turn with none of ours opens nothing.
    const others = await campaign(them, 1);
    let most = 0;
    assert.deepEqual((await turn(50, claimCampaignJobs, () => (most = Math.max(most, proxy.connections())))).called, others.ids);
    assert.deepEqual([most, proxy.connections(), bySite.length > 0], [0, 0, true]);
    await over();

    // A slow query.
    const a = await campaign(uid, 1);
    await slowMark(a.ids, 3);
    const slowTurn = turn();
    await until("asleep", async () => (await run(sql`SELECT 1 FROM pg_stat_activity WHERE wait_event = 'PgSleep'`)).length === 1);
    await apart("a slow query");
    assert.equal(proxy.connections(), 1);
    assert.deepEqual((await slowTurn).called, []);
    await noWait();
    await over();
    await closed();

    // Two checks and the end of the turn go silent, turn after turn.
    const b = await campaign(uid, 2);
    for (let i = 0; i < 3; i++) {
      const silentAt = async (text: string) => {
        await proxy.hold(text);
        await apart(`turn ${i}, no answer at ${text}`);
        assert.ok(proxy.connections() <= 1, `${proxy.connections()}`);
      };
      const seen = (async () => {
        await silentAt("for no key update");
        await silentAt("for no key update");
        await silentAt("skip locked");
      })();
      const [t] = await Promise.all([turn(), comes("the three silences", seen)]);
      await apart(`after turn ${i}`);
      assert.deepEqual([t.called, await states(b.ids)], [[], ["queued 0 last", "queued 0 last"]]);
      proxy.lose();
    }
    assert.deepEqual((await turn()).called.toSorted(), b.ids, "the next turn calls them");
    await over();
    await closed();

    // Two turns at once, the first one's check silent: the second waits for it, and its contact's check then passes.
    const c = await campaign(uid, 2);
    const jobs = await claimCampaignJobs(50, { campaignId: c.c });
    const go = (x: string) => dispatchDueJobs(50, "cron", { env: { CAMPAIGN_DISPATCH: "on" }, claim: async () => jobs.filter((job) => job.contactId === x) });
    g.__campgateDials = [];
    const held = proxy.hold("for no key update");
    const both = silent(async () => {
      const first = go(c.ids[0]!);
      await held;
      return Promise.all([first, go(c.ids[1]!)]);
    });
    await comes("the first one's check", held);
    await apart("two turns at once");
    await comes("the end of both", both);
    assert.deepEqual(g.__campgateDials.map((o) => o.contactId), [c.ids[1]]);
    assert.deepEqual([await states(c.ids), await slow(c.c)], [["queued 0 last", "calling 1 dialing"], [[c.ids[0], 0, true]]]);
    proxy.lose();
    await over();

    // Behind two silent ones, a check gives up its place untried: its contact waits, uncounted.
    const d = await campaign(uid, 2);
    const stuck = [proxy.hold("mock_silent_1")];
    const silentOnes = ["mock_silent_1", "mock_silent_2"].map((name) => onOwnConnection((tx) => tx.execute(sql.raw(`SELECT 1 AS ${name}`))).catch(() => {}));
    await comes("the first silent one", stuck[0]!);
    stuck.push(proxy.hold("mock_silent_2"));
    const t = await turn();
    assert.deepEqual([t.called, await states(d.ids), await slow(d.c)], [[], ["queued 0 behind", "queued 0 behind"], null]);
    await comes("the end of the silent ones", Promise.all([...stuck, ...silentOnes]));
    proxy.lose();
    assert.equal(await onOwnConnection(async () => "next"), "next", "the place given up holds nobody");
    await over();
    await closed();
    await apart("at the end");

    console.log("ok: 8. the checks have one connection, their own, closed soon after");

    // ── 9. Their connection cut, or refused ──
    // Cut in the middle of a check's transaction, as it reads or writes. Like the site's server, this process goes on after the driver's own error.
    const goOn = () => {};
    process.on("uncaughtException", goOn);
    const cuts = ["for no key update", `update "campaign_contacts" set "status" = $1, "call_state"`, "commit"].flatMap((at) => [[at, "cut"], [at, "reset"]] as const);
    for (const [at, side] of cuts) {
      const how = `${side} at ${at}`;
      const e = await campaign(uid, 2);
      let done: Promise<void> | undefined;
      const claim: typeof claimCampaignJobs = async (...a) => {
        const jobs = await claimCampaignJobs(...a);
        done = proxy.hold(at, side);
        return jobs;
      };
      assert.deepEqual((await turn(50, claim)).called, [e.ids[1]], `${how}: the next check has another connection`);
      await comes(how, done!);
      assert.equal(await state(e.ids[0]!), "queued 0 last");
      assert.deepEqual([(await turn()).called, (await turn()).called], [[e.ids[0]], []], how);
      await over();
    }

    // Cut between two statements of a check that goes on later, while a turn makes its own.
    for (const side of ["cut", "reset"] as const) {
      for (const end of ["ends", "throws"] as const) {
        const e = await campaign(uid, 3);
        const [mine, ...theirs] = e.ids;
        const jobs = await claimCampaignJobs(50, { campaignId: e.c });
        let goOn = () => {};
        const later = new Promise<void>((r) => (goOn = r));
        let wokenUp: Promise<string> | undefined;
        const marking = proxy.hold(`-- mine`, "follow");
        let began = () => {};
        const between = new Promise<void>((r) => (began = r));
        const first = markIfAllowed(uid, e.c, async (tx) => {
          const mark = () => tx.execute(sql`UPDATE campaign_contacts SET status = 'calling', call_state = 'dialing' WHERE id = ${mine} -- mine`);
          await mark();
          began();
          await later;
          wokenUp = mark().then(() => "written", () => "refused");
          await wokenUp;
          if (end === "throws") throw new Error("mock end");
          return [];
        });
        const what = `${side}, ${end}`;
        await comes(`the first mark: ${what}`, Promise.all([marking, between]));
        // The turn asks for the connection before the cut, and the old check goes on in the middle of the turn's mark.
        await slowMark([theirs[0]!], 0.6);
        const going = turn(50, async () => jobs.filter((job) => job.contactId !== mine));
        await new Promise((r) => setTimeout(r, 100));
        proxy.cut(side);
        await until("in its mark", async () => (await run(sql`SELECT 1 FROM pg_stat_activity WHERE wait_event = 'PgSleep'`)).length === 1);
        goOn();
        assert.deepEqual((await going).called, theirs, `${what}: each called once`);
        assert.deepEqual([await comes(`the late mark: ${what}`, wokenUp!), (await comes(`the end of its check: ${what}`, first)).ok], ["refused", false], what);
        assert.deepEqual(await states(e.ids), ["claimed 1", "calling 1 dialing", "calling 1 dialing"], `${what}: no mark lost, none added`);
        await noWait();
        await over();
      }
    }

    // Two turns at once, cut wherever they are: each contact is called once with its mark, or given back with its try, or marked without a call.
    for (let i = 0; i < 16; i++) {
      const e = await campaign(uid, 6);
      const jobs = await claimCampaignJobs(50, { campaignId: e.c });
      const at = ["begin", "set_config", `from "app_settings"`, "for key share", "for no key update", `update "campaign_contacts"`, "commit", "skip locked"][i % 8]!;
      g.__campgateDials = [];
      delete g.__campgateDialHook;
      const half = (n: number) => dispatchDueJobs(50, "cron", { env: { CAMPAIGN_DISPATCH: "on" }, claim: async () => jobs.filter((_, j) => j % 2 === n) });
      let hit = false;
      void proxy.hold(at, i < 8 ? "reset" : "cut").then(() => (hit = true));
      await comes(`the end of both, ${at}`, silent(() => Promise.all([half(0), half(1)])));
      if (at !== "skip locked") assert.ok(hit, at);
      const calls = g.__campgateDials.map((o) => o.contactId);
      assert.equal(new Set(calls).size, calls.length, `${at}: nobody twice`);
      for (const x of e.ids) {
        const s = await state(x);
        assert.ok(calls.includes(x) ? s === "calling 1 dialing" : /^queued 0|^calling 1 dialing$/.test(s), `${at}: ${s}, ${calls.includes(x) ? "called" : "not called"}`);
      }
      await over();
    }
    void proxy.hold("no such statement");
    process.off("uncaughtException", goOn);
    await closed();

    // Refused, ours alone: written by the site's.
    await run(sql`DELETE FROM app_settings WHERE key = ${UNREAD_SETTING}`);
    const told = async () => (await run(sql`SELECT 1 FROM events WHERE event = 'admin_alert_sent' AND metadata ->> 'key' LIKE ${`${UNREAD_SETTING}:%`}`)).length;
    const before = await told();
    const f = await campaign(uid, 2);
    proxy.refuse(true);
    for (let i = 0; i < 2; i++) {
      assert.deepEqual([(await turn()).called, await states(f.ids), await slow(f.c), (await told()) - before], [[], ["queued 0 behind", "queued 0 behind"], null, i]);
      await run(sql`UPDATE app_settings SET value = (value::bigint - 16 * 60000)::text WHERE key = ${UNREAD_SETTING}`);
    }
    proxy.refuse(false);
    assert.deepEqual([...(await turn(1)).called, ...(await turn(1)).called], f.ids, "in their order");
    assert.equal((await run(sql`SELECT 1 FROM app_settings WHERE key = ${UNREAD_SETTING}`)).length, 0);
    await over();
    await closed();

    // An opening without an answer: the check says so.
    const more: string[] = [];
    const note = (e: unknown) => void more.push(String(e));
    process.on("unhandledRejection", note).on("uncaughtException", note);
    const h = await campaign(uid, 1);
    proxy.refuse("once open");
    const asked = proxy.refused();
    for (let i = 0; i < 2; i++) {
      const checked = await comes("the check's answer", markIfAllowed(uid, h.c, async () => []));
      assert.deepEqual([checked.ok, "why" in checked && checked.why], [false, "closed"]);
    }
    assert.deepEqual([(await turn()).called, await states(h.ids), proxy.refused() - asked], [[], ["queued 0 behind"], 3]);
    proxy.refuse(false);
    await new Promise((r) => setTimeout(r, 100));
    process.off("unhandledRejection", note).off("uncaughtException", note);
    assert.deepEqual(more, [], "and nothing else");
    assert.deepEqual((await turn()).called, h.ids);
    await over();
    await closed();
    console.log("ok: 9. their connection cut or refused: the next check has another, the tries are given back and an admin is told");
  }

  // ── 10. The others are called whatever becomes of the checks ──────────
  {
    const LIMIT = 10;
    const vox = await account("vox");
    const newer = async () => [...(await campaign(them, 2)).ids, ...(await campaign(vox, 2)).ids];
    /** Turns until all of `contacts` were called, each once and nobody else; `each` sees every turn, and may add some. */
    const calledIn = async (contacts: string[], each: (n: number) => Promise<unknown> | void = () => {}) => {
      const called: string[] = [];
      let n = 0;
      while (called.length < contacts.length) {
        assert.ok(++n < 60, "test: never all called");
        called.push(...(await turn(LIMIT)).called);
        await each(n);
      }
      assert.deepEqual(called.toSorted(), contacts.toSorted());
      return n;
    };

    let tried = 0;
    const onceATurn = () => {
      assert.equal(proxy.refused() - tried, 1, "the connection is asked for once a turn");
      tried = proxy.refused();
    };
    const refuse = async (on: boolean) => {
      proxy.refuse(on);
      tried = proxy.refused();
    };
    const fail = (on: boolean) => raw(`ALTER TABLE outbound_agents RENAME COLUMN ${on ? "greeting TO greeting_away" : "greeting_away TO greeting"}`);
    for (const [what, broken, each, place] of [
      ["no connection for the checks", refuse, onceATurn, "behind"],
      ["checks that fail", fail, () => {}, "last"],
    ] as const) {
      // Ours are all older than the others.
      const mine = [];
      for (let i = 0; i < 4; i++) mine.push(await campaign(uid, 50));
      const ours = mine.flatMap((x) => x.ids);
      const [later] = (await campaign(uid, 1)).ids;
      await run(sql`UPDATE campaign_contacts SET next_attempt_at = now() + interval '1 day' WHERE id = ${later!}`);
      const chosen = async () => (await run(sql`SELECT next_attempt_at::text AS at, status, attempts FROM campaign_contacts WHERE id = ${later!}`))[0];
      const date = await chosen();
      const others = await newer();
      await broken(true);
      const turns = await calledIn(others, async (n) => {
        each();
        if (n === 10) others.push(...(await newer()));
      });
      // Each of ours was taken once before them, at most.
      assert.ok(others.length === 8 && turns <= ours.length / LIMIT + 1, `${what}: ${turns}`);
      // From then on, those who come are called at once.
      for (let i = 0; i < 2; i++) assert.equal(await calledIn(await newer(), each), 1, what);
      assert.deepEqual([...new Set(await states(ours))], [`queued 0 ${place}`], what);
      await silent(() => runCampaignRelease({ mode: "on" }));
      for (const x of mine) assert.deepEqual([await statusOf(x.c), await slow(x.c)], ["running", null], what);

      // Outside the call hours a contact put behind waits too.
      const days = (list: string) => run(sql`UPDATE campaigns SET call_window = call_window || jsonb_build_object('days', ${list}::jsonb) WHERE status = 'running'`);
      await days("[]");
      assert.equal((await turn(LIMIT)).claimed, 0);
      await days("[0,1,2,3,4,5,6]");

      // The checks can be made again: each is called, once.
      await broken(false);
      assert.equal(await calledIn(ours), ours.length / LIMIT, what);
      assert.deepEqual([...new Set(await states(ours))], [`calling 1 dialing ${place}`], what);
      assert.deepEqual(await chosen(), date, "a chosen date is left as it is");
      await over();
      await closed();
    }

    // A connection that never answers: asked for once too.
    const silentOnes = await campaign(uid, 3);
    tried = proxy.refused();
    proxy.refuse("silently");
    const t = await turn(LIMIT);
    proxy.refuse(false);
    onceATurn();
    assert.deepEqual([t.called, await states(silentOnes.ids)], [[], Array(3).fill("queued 0 behind")]);
    assert.ok(t.ms < OPEN_MS + 1_000, `${t.ms}`);
    await over();

    // One whose check always fails doesn't hold the place of the others of its campaign.
    const good = await campaign(uid, 4);
    await raw(`CREATE FUNCTION mock_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'mock'; END $$`);
    await raw(`CREATE TRIGGER mock_fail BEFORE UPDATE ON campaign_contacts FOR EACH ROW WHEN (NEW.status = 'calling' AND NEW.id = '${good.ids[0]}') EXECUTE FUNCTION mock_fail()`);
    const one = async () => (await turn(1)).called;
    assert.deepEqual([await one(), await one(), await one(), await one(), await one()], [[], ...good.ids.slice(1).map((x) => [x]), []]);
    await raw("DROP TRIGGER mock_fail ON campaign_contacts");
    assert.deepEqual(await one(), [good.ids[0]]);
    await over();

    // Campaigns' rows in use.
    const inUse = (list: { c: string }[], work: () => Promise<void>) =>
      own.begin(async (tx) => {
        for (const { c } of list) await tx`SELECT 1 FROM campaigns WHERE id = ${c} FOR UPDATE`;
        await work();
      });
    const held = await campaign(uid, 4 * LIMIT);
    const others = await newer();
    await inUse([held], async () => {
      assert.ok((await calledIn(others)) <= held.ids.length / LIMIT + 1);
    });
    // Not tried the next time, they don't move up.
    await closed();
    proxy.refuse(true);
    await turn(LIMIT);
    proxy.refuse(false);
    assert.deepEqual([...new Set(await states(held.ids))], ["queued 0 last"]);
    await over();

    // Another account of the app: its contact is called while they still are.
    const second = await account("leads");
    const itsAgent = (await saveAgent(second, input.value))!.id;
    for (const [campaigns, contacts] of [
      [1, 3],
      [1, 60],
      [2, 6],
    ] as const) {
      const list = [];
      for (let i = 0; i < campaigns; i++) list.push(await campaign(uid, contacts));
      const its = await campaign(second, 1);
      await run(sql`UPDATE campaigns SET agent_id = ${itsAgent} WHERE id = ${its.c}`);
      for (const { c } of list) await run(sql`UPDATE campaigns SET concurrency = 3 WHERE id = ${c}`);
      await inUse(list, async () => {
        const n = await calledIn([...its.ids]);
        assert.ok(n <= 3, `${campaigns} of ${contacts}: ${n}`);
      });
      await over();
    }
    console.log("ok: 10. the contacts of the other sites are called whatever becomes of the checks, ours once these can be made");
  }

  console.log("ALL CALL-CENTRES CHECK LIMITS DB TESTS PASSED");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    say(e);
    process.exit(1);
  });
