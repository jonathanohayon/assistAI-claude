// The site is replaced by a new version while one of its turns checks or
// places a call of the call-centres app, against a THROWAWAY Postgres, through
// the REAL dispatcher. The old version is a process of its own: asked to stop,
// it goes on, then it is killed.
//   1. in a check, a statement running;
//   2. in a check, and the database is not told that the process is gone;
//   3. just after a mark, the dial asked for.
// Each time: its connection ends, its locks with it; the new version calls the
// others, nobody twice. A contact marked waits for the release of stuck calls.
// Plain `npm test` skips it. Run it with:  bash scripts/call-centres-release-db.sh
// Mock data only (example.test, +1555 numbers).

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

import { sale } from "./lib/call-centres-agent-samples";
import { holdingProxy } from "./lib/holding-db-proxy";

const url = process.env.CALL_CENTRES_RELEASE_DB_URL;
if (!url) {
  console.log("skip: call-centres release DB part (no CALL_CENTRES_RELEASE_DB_URL — see scripts/call-centres-release-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /HYP|^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|CAMPAIGN_/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
if (!(globalThis as { __lockOrderHooks?: boolean }).__lockOrderHooks) throw new Error("module hooks missing: run through scripts/call-centres-release-db.sh");
process.env.DATABASE_URL = url;
globalThis.fetch = (async () => {
  throw new Error("network is disabled in this test");
}) as typeof fetch;

type Row = Record<string, unknown>;
const g = globalThis as { __campgateDials?: { contactId: string }[] };
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const OLD = "old_version";
const started = new Set<ReturnType<typeof spawn>>();

async function main() {
  const port = Number(new URL(url!).port);
  const proxy = await holdingProxy(port);
  const { sql } = await import("drizzle-orm");
  const { drizzle } = await import("drizzle-orm/postgres-js");
  const { default: postgres } = await import("postgres");
  const { saveAgent } = await import("../../lib/call-centres-api/agent");
  const { checkAgentInput } = await import("../../lib/call-centres-api/agent-input");
  const { dispatchDueJobs } = await import("../../lib/campaigns/dispatch");
  const { runCampaignRelease, STUCK_CALL_RELEASE_MINUTES } = await import("../../lib/campaigns/release");

  const direct = drizzle(postgres(url!, { max: 2, prepare: false }));
  const run = async (q: ReturnType<typeof sql>) => (await direct.execute(q)) as unknown as Row[];
  const until = async (what: string, ms: number, ready: () => Promise<boolean> | boolean) => {
    for (const start = performance.now(); !(await ready()); ) {
      assert.ok(performance.now() - start < ms, `never ${what}`);
      await new Promise((r) => setTimeout(r, 20));
    }
  };

  const uid = id(1);
  await run(sql`INSERT INTO users (id, email, password_hash, subscription_plan, subscription_status, email_verified, locale, site)
    VALUES (${uid}, 'release@example.test', 'x', 'premium', 'active', true, 'fr', 'leads')`);
  const input = checkAgentInput(sale());
  assert.ok(input.ok);
  const agent = (await saveAgent(uid, input.value))!.id;
  let k = 0x1000;
  /** Three contacts, called in this order. */
  const campaign = async () => {
    const c = id(++k);
    await run(sql`INSERT INTO campaigns (id, user_id, name, status, agent_id, concurrency, call_window) VALUES
      (${c}, ${uid}, 'Mock', 'running', ${agent}, 50, '{"timezone":"UTC","days":[0,1,2,3,4,5,6],"startHour":0,"endHour":24,"respectDnc":true}'::jsonb)`);
    const ids = [id(++k), id(++k), id(++k)];
    for (const [i, x] of ids.entries()) {
      await run(sql`INSERT INTO campaign_contacts (id, campaign_id, user_id, phone_number, created_at) VALUES (${x}, ${c}, ${uid}, '+15550100001', to_timestamp(${1_700_000_000 + i}::int))`);
    }
    return ids;
  };
  const state = async (x: string) => {
    const [r] = await run(sql`SELECT status, attempts, call_state FROM campaign_contacts WHERE id = ${x}`);
    return `${r!.status} ${r!.attempts}${r!.call_state ? ` ${r!.call_state}` : ""}`;
  };
  const over = () => run(sql`UPDATE campaigns SET status = 'archived' WHERE status = 'running'`);
  /** Who the new version's turn called. */
  const turn = async () => {
    g.__campgateDials = [];
    await dispatchDueJobs(50, "cron", { env: { CAMPAIGN_DISPATCH: "on" } });
    return g.__campgateDials.map((o) => o.contactId);
  };
  const oldConnections = async () => (await run(sql`SELECT 1 FROM pg_stat_activity WHERE application_name = ${OLD}`)).length;

  /** The old version, in a turn. */
  const oldVersion = (at: number) => {
    const child = spawn(process.execPath, [...process.execArgv, fileURLToPath(new URL("./lib/one-dispatch-turn.ts", import.meta.url))], {
      env: { ...process.env, DATABASE_URL: url!.replace(/:\d+\//, `:${at}/`), PGAPPNAME: OLD },
      stdio: ["ignore", "pipe", "inherit"],
    });
    started.add(child);
    let output = "";
    child.stdout!.on("data", (x) => (output += x));
    const said = (word: string) => output.split("\n").includes(word);
    return {
      said,
      /** Asked to stop, it goes on; then it is killed. */
      stop: async () => {
        child.kill("SIGTERM");
        await until("asked to stop", 5_000, () => said("stopping"));
        assert.deepEqual([child.exitCode, child.signalCode], [null, null]);
        const gone = once(child, "exit");
        child.kill("SIGKILL");
        await gone;
        started.delete(child);
      },
    };
  };

  // ── 1. A check, its mark being written ────────────────────────────────
  {
    const ids = await campaign();
    await run(sql`CREATE FUNCTION mock_wait() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(1.9); RETURN NEW; END $$`);
    await run(sql.raw(`CREATE TRIGGER mock_wait BEFORE UPDATE ON campaign_contacts FOR EACH ROW WHEN (NEW.status = 'calling' AND NEW.id = '${ids[0]}') EXECUTE FUNCTION mock_wait()`));
    const old = oldVersion(port);
    await until("in its mark", 30_000, async () => (await run(sql`SELECT 1 FROM pg_stat_activity WHERE application_name = ${OLD} AND wait_event = 'PgSleep'`)).length === 1);
    await old.stop();
    // At once: the campaign may still be locked for a moment.
    const first = await turn();
    await until("closed", 4_000, async () => (await oldConnections()) === 0);
    assert.equal(old.said("dial"), false);
    assert.equal(await state(ids[0]!), "claimed 1", "its mark was undone");
    assert.deepEqual([...first, ...(await turn())].toSorted(), ids.slice(1), "the others, once each");
    assert.equal(await state(ids[0]!), "claimed 1");
    // As any claim nobody ended: taken back after 10 minutes, then called.
    await run(sql`DROP TRIGGER mock_wait ON campaign_contacts`);
    await run(sql`UPDATE campaign_contacts SET claimed_at = now() - interval '11 minutes' WHERE id = ${ids[0]}`);
    assert.deepEqual([...(await turn()), ...(await turn())], [ids[0]]);
    assert.deepEqual(await turn(), []);
    await over();
    console.log("ok: 1. stopped in a check: undone with its locks; the others are called, then its contact, once each");
  }

  // ── 2. The same, and the database is not told ─────────────────────────
  // It limits a whole transaction from version 17 on.
  if (Number((await run(sql`SHOW server_version_num`))[0]!.server_version_num) < 170_000) console.log("skip: 2. (PostgreSQL 17 or later)");
  else {
    const ids = await campaign();
    // Everything is locked and marked, and the end of the transaction never comes.
    let marked = false;
    void proxy.hold(`update "campaign_contacts" set "status" = $1, "call_state"`, "answer").then(() => (marked = true));
    const old = oldVersion(proxy.port);
    await until("marked", 30_000, () => marked);
    await old.stop();
    proxy.lose();
    const held = async () => (await run(sql`SELECT 1 FROM pg_stat_activity WHERE application_name = ${OLD} AND xact_start IS NOT NULL`)).length;
    await until("in its transaction", 2_000, async () => (await held()) === 1);
    assert.deepEqual(await turn(), [], "the campaign is locked: nobody is called");
    assert.deepEqual(await Promise.all(ids.map(state)), ["claimed 1", "queued 0", "queued 0"], "and nobody loses an attempt");
    await until("given back by the database", 11_000, async () => (await held()) === 0);
    assert.deepEqual((await turn()).toSorted(), ids.slice(1));
    assert.deepEqual([await turn(), await state(ids[0]!)], [[], "claimed 1"]);
    await over();
    console.log("ok: 2. the database not told: it ends the transaction itself, then the others are called");
  }

  // ── 3. Just after a mark ──────────────────────────────────────────────
  {
    const ids = await campaign();
    const old = oldVersion(port);
    await until("dialling", 30_000, () => old.said("dial"));
    // The site's own, and the check's, still open.
    assert.ok((await oldConnections()) >= 2);
    assert.equal(await state(ids[0]!), "calling 1 dialing");
    await old.stop();
    assert.deepEqual((await turn()).toSorted(), ids.slice(1), "nothing is held: the others are called at once");
    await until("closed", 2_000, async () => (await oldConnections()) === 0);
    // Its call may have been placed: neither a turn nor the claim's 10 minutes take it back.
    const minutesAgo = (n: number) => run(sql`UPDATE campaign_contacts SET claimed_at = now() - make_interval(mins => ${n}::int), call_state_at = now() - make_interval(mins => ${n}::int) WHERE id = ${ids[0]}`);
    await minutesAgo(STUCK_CALL_RELEASE_MINUTES - 2);
    await runCampaignRelease({ mode: "on" });
    assert.deepEqual([await turn(), await state(ids[0]!)], [[], "calling 1 dialing"]);
    await minutesAgo(STUCK_CALL_RELEASE_MINUTES + 1);
    await runCampaignRelease({ mode: "on" });
    assert.deepEqual([await turn(), await state(ids[0]!)], [[], "failed 1 ended"]);
    await over();
    console.log("ok: 3. stopped after a mark: its contact is never called again, and ends with the release of stuck calls");
  }

  console.log("ALL CALL-CENTRES RELEASE DB TESTS PASSED");
}

const end = (code: number) => {
  for (const child of started) child.kill("SIGKILL");
  process.exit(code);
};
main().then(
  () => end(0),
  (e) => {
    console.error(e);
    end(1);
  },
);
