// Calls are not open: no campaign of the call-centres app is started, resumed
// or called.
//   1. what the code may write: such a campaign is only ever paused or ended;
//   2. every action of the app and of the dashboard, for every kind of
//      account, whatever CAMPAIGN_DISPATCH says;
//   3. forced to run in the database: at every hour of a week, the real cron
//      and the dispatch of a start claim nobody and call nobody.
// 2 and 3 on a THROWAWAY Postgres. Plain `npm test` runs 1 only. Run it all
// with:  bash scripts/call-centres-calls-closed-db.sh
// Only a 127.0.0.1/localhost URL is accepted. Mock data only (example.com).

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { ADMIN, campaignsKit, id, mockEnv, ONE, RECEPTION, TWO, type Planted, type Row } from "./lib/call-centres-campaigns-kit";

const CLOSED = "calls are not open (scripts/tests/call-centres-calls-closed-db.test.ts)";
const codeOf = (file: string) => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

// ── 1. What the code may write ───────────────────────────────────────────
/** What is wrong in the writes to campaigns of `code`: any state given but these, and a running one wherever it is spelled. */
const MAY_WRITE = ['"paused"', '"completed"'];
function opens(code: string): string[] {
  const wrong: string[] = [];
  for (const [, verb, written] of code.matchAll(/\.(update|insert)\(\s*campaigns\s*\)([\s\S]*?)(?=\.where\(|\.returning\(|\.onConflict|;)/g)) {
    for (const [, state] of written.matchAll(/(?<![.\w])status\b\s*:?\s*([^,}\n]*)/g)) if (verb === "insert" || !MAY_WRITE.includes(state.trim())) wrong.push(`${verb}: ${state.trim()}`);
  }
  if (/\b(UPDATE|INTO)\s+("?campaigns"?|\$\{\s*campaigns\s*\})(?!\w)/i.test(code)) wrong.push("raw SQL");
  if (/(?<![.\w])status\b\s*:\s*["'`]running/.test(code)) wrong.push("running");
  return wrong;
}
for (const text of [
  'db.update(campaigns).set({ status: "archived" }).where(x)',
  "db.update(campaigns).set({ name, status: next }).where(x)",
  "db.update(campaigns).set({ status }).where(x)",
  'db.insert(campaigns).values({ status: "paused" }).returning()',
  "sql`UPDATE campaigns SET status = 'running'`",
  'const next = { status: "running" }; db.update(campaigns).set({ ...next }).where(x)',
]) assert.equal(opens(text).length, 1, text);
assert.deepEqual(opens('db.update(campaigns).set({ ...(a.status === "running" ? { status: "paused" } : {}) }).where(eq(campaigns.status, "running"))'), []);
{
  const roots = ["lib/call-centres-api", "app/api/internal/call-centres"];
  const files = roots.flatMap((root) => readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f)).map((f) => join(root, f)));
  const writers = files.filter((file) => /\.(update|insert)\(\s*campaigns\s*\)/.test(codeOf(file)));
  assert.ok(writers.length >= 3, "the writers are found");
  for (const file of [...files, "lib/campaigns/managed-campaign.ts"]) assert.deepEqual(opens(codeOf(file)), [], `${file}: ${CLOSED}`);
  console.log("ok: the app's campaigns are only ever paused or ended");
}

const url = process.env.CALL_CENTRES_CALLS_CLOSED_DB_URL;
if (!url) {
  console.log("skip: call-centres calls closed DB part (no CALL_CENTRES_CALLS_CLOSED_DB_URL — see scripts/call-centres-calls-closed-db.sh)");
  process.exit(0);
}
const ambient = mockEnv(url);
process.env.INTERNAL_SECRET = "mock-internal-secret-0123456789-abcdef";
const g = globalThis as { __campgateDials?: { campaignId: string }[] };

const MODES = ["off", "dry", "on"] as const;
const ALWAYS = { timeZone: "Europe/Paris" as const, days: [0, 1, 2, 3, 4, 5, 6], windows: [{ startMinute: 0, endMinute: 1440 }] };
const mock = (n: number, state: Planted["state"], waiting = 2): Planted => ({
  id: id(n), state, name: `Mock ${n}`, callingHours: ALWAYS, tries: 2, captureFields: [],
  progress: { callableTotal: waiting, called: 0, done: 0, remaining: waiting, held: 0, inCall: 0 },
});

async function main() {
  // The database's clock, moved by the test. Before the app opens a connection.
  const { default: postgres } = await import("postgres");
  const clock = postgres(url!, { max: 1, prepare: false, onnotice: () => {} });
  await clock.unsafe(`CREATE SCHEMA week_clock;
    CREATE TABLE week_clock.moved (by interval NOT NULL);
    INSERT INTO week_clock.moved VALUES ('0');
    CREATE FUNCTION week_clock.now() RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT pg_catalog.now() + by FROM week_clock.moved $$;
    ALTER DATABASE postgres SET search_path = "$user", public, week_clock, pg_catalog;`);
  const moveTo = (at: Date) => clock`UPDATE week_clock.moved SET by = ${at.toISOString()}::timestamptz - pg_catalog.now()`;
  await moveTo(new Date()); // this process's own time, itself moved by `--at`

  const { NextRequest } = await import("next/server");
  const kit = await campaignsKit();
  const { db, sql, call } = kit;
  const { dispatchDueJobs } = await import("../../lib/campaigns/dispatch");
  const cron = await import("../../app/api/cron/campaign-dispatch/route");
  type Handler = (req: InstanceType<typeof NextRequest>, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
  const one = (await import("../../app/api/dashboard/campaigns/[id]/route")) as unknown as Record<string, Handler>;
  const status = (await import("../../app/api/dashboard/campaigns/[id]/status/route")) as unknown as Record<string, Handler>;
  const testCall = (await import("../../app/api/dashboard/campaigns/[id]/test-call/route")) as unknown as Record<string, Handler>;

  // One account on its trial, one that pays.
  await db.execute(sql`INSERT INTO account_product_trials (user_id, product, started_at, ends_at, minutes_included) VALUES (${ONE}, 'sales', now() - interval '1 day', now() + interval '30 days', 30)`);
  await db.execute(sql`UPDATE users SET subscription_status = 'active', subscription_plan = 'sales', products = '["sales"]'::jsonb WHERE id = ${TWO}`);
  await kit.setAgent(ONE, {});
  await kit.setAgent(TWO, {});
  const dials = () => (g.__campgateDials ?? []).map((d) => d.campaignId);
  const stored = async (n: number) => (await db.execute(sql`SELECT status, call_window FROM campaigns WHERE id = ${id(n)}`))[0] as { status: string; call_window: Row } | undefined;

  // ── 2. Every action, every account, every setting ──────────────────────
  {
    const { name, callingHours, tries, captureFields } = mock(1, "draft");
    const settings = { name, callingHours, tries, captureFields };
    const shared = { timezone: "Europe/Paris", days: ALWAYS.days, startHour: 0, endHour: 24, respectDnc: true };
    let refused = 0;
    for (const mode of MODES) {
      process.env.CAMPAIGN_DISPATCH = mode;
      for (const account of [ONE, TWO]) {
        const dashboard = (viewer: string, route: Record<string, Handler>, method: string, body: unknown) => {
          ambient.session = { user: { id: viewer } };
          const target = new URL("https://app.example.com/x");
          if (viewer !== account) target.searchParams.set("asUserId", account);
          return route[method](new NextRequest(target, { method, body: JSON.stringify(body) }), { params: Promise.resolve({ id: id(1) }) });
        };
        const actions: [string, boolean, () => Promise<{ status: number }>][] = [
          ...["start", "resume", "confirm", "pause", "finish"].map((action) => [`app: ${action}`, !/pause|finish/.test(action), () => call("POST", `campaigns/${id(1)}/state`, account, { action })] as [string, boolean, () => Promise<{ status: number }>]),
          ["app: a change", false, () => call("POST", `campaigns/${id(1)}`, account, { campaign: settings })],
          ["app: a creation", false, () => call("POST", "campaigns", account, { campaign: settings, requestId: id(9) })],
          ...[account, ADMIN].flatMap((viewer) => {
            const who = viewer === ADMIN ? "admin" : "owner";
            return [
              ...["start", "resume", "confirm", "complete", "archive"].map((action) => [`${who}: ${action}`, true, () => dashboard(viewer, status, "POST", { action })]),
              [`${who}: call hours`, true, () => dashboard(viewer, one, "PATCH", { callWindow: shared })],
              [`${who}: state`, true, () => dashboard(viewer, one, "PATCH", { status: "running" })],
              [`${who}: a test call`, true, () => dashboard(viewer, testCall, "POST", { phoneNumber: "+33199000009" })],
              ...["pause", "lift"].map((action) => [`${who}: ${action}`, false, () => dashboard(viewer, status, "POST", { action })]),
            ] as [string, boolean, () => Promise<{ status: number }>][];
          }),
        ];
        for (const state of ["draft", "paused", "running", "finished"] as const) {
          for (const [what, mustRefuse, run] of actions) {
            await kit.wipe();
            await kit.plant(account, mock(1, state));
            const say = `${what}, ${state}, ${account === ONE ? "trial" : "active"}, dispatch ${mode}: ${CLOSED}`;
            const before = await stored(1);
            const answer = await run();
            if (mustRefuse) {
              assert.ok(answer.status >= 400 && answer.status < 500, `${say} (${answer.status})`);
              refused++;
              // Refused for what it is, not for who asks. The dashboard has no "resume" nor "confirm": there, "start" resumes.
              if (!what.startsWith("app") && !/resume|confirm/.test(what)) assert.equal(((await (answer as Response).json()) as Row).error, "managed_in_app", say);
            }
            for (const n of [1, 9]) {
              const now = await stored(n);
              if (!now) continue;
              assert.ok(now.status !== "running" || before!.status === "running", say);
              const { days, startHour, endHour } = now.call_window;
              assert.deepEqual([days, startHour, endHour], [[], 0, 0], say);
            }
          }
        }
        // The two that would open calls, by their own refusal.
        await kit.wipe();
        await kit.plant(account, mock(1, "draft"));
        await kit.plant(account, mock(2, "paused"));
        for (const [n, action] of [[1, "start"], [2, "resume"]] as const) {
          assert.deepEqual(await call("POST", `campaigns/${id(n)}/state`, account, { action }), { status: 409, json: { error: "activation_needed" } });
        }
      }
    }
    assert.deepEqual(dials(), [], CLOSED);
    console.log(`ok: ${refused} actions refused, for an account on trial, one that pays and an admin acting for either, dispatch off, dry and on`);
  }

  // ── 3. Forced to run, at every hour of a week ──────────────────────────
  {
    await kit.wipe();
    await kit.plant(ONE, mock(1, "running"));
    await kit.plant(TWO, mock(2, "running"));
    // Beside them, a campaign of the dashboard, always open: the week does go by.
    await db.execute(sql`INSERT INTO campaigns (id, user_id, name, status, call_window) VALUES
      (${id(3)}, ${RECEPTION}, 'Beside', 'running', '{"timezone":"Asia/Jerusalem","days":[0,1,2,3,4,5,6],"startHour":0,"endHour":24,"respectDnc":true}')`);
    await db.execute(sql`INSERT INTO campaign_contacts (campaign_id, user_id, phone_number) VALUES (${id(3)}, ${RECEPTION}, '+33199000001')`);
    const ours = async () => JSON.stringify(await db.execute(sql`SELECT cc.*, c.status AS state FROM campaign_contacts cc JOIN campaigns c ON c.id = cc.campaign_id WHERE c.id IN (${id(1)}, ${id(2)}) ORDER BY cc.id`));
    const before = await ours();
    const tick = async () => {
      const res = await cron.GET(new NextRequest("https://app.example.com/api/cron/campaign-dispatch", { headers: { "x-internal-secret": process.env.INTERNAL_SECRET! } }));
      assert.equal(res.status, 200);
      return (await res.json()) as Row & { wouldDial?: { contactsDue: number } };
    };
    const hours = new Set<string>();
    for (let hour = 0; hour < 168; hour++) {
      await moveTo(new Date(Date.UTC(2026, 10, 2, hour, 30)));
      const [{ at }] = (await db.execute(sql`SELECT to_char(now() AT TIME ZONE 'Europe/Paris', 'ID HH24') AS at`)) as unknown as { at: string }[];
      hours.add(at);
      for (const mode of MODES) {
        process.env.CAMPAIGN_DISPATCH = mode;
        const say = `${at}, dispatch ${mode}: ${CLOSED}`;
        g.__campgateDials = [];
        await db.execute(sql`UPDATE campaign_contacts SET status = 'queued', attempts = 0, next_attempt_at = NULL, call_state = '' WHERE campaign_id = ${id(3)}`);
        const turn = await tick();
        assert.deepEqual([turn.claimed, dials(), turn.wouldDial?.contactsDue], [mode === "on" ? 1 : 0, mode === "on" ? [id(3)] : [], mode === "dry" ? 1 : undefined], say);
        for (const n of [1, 2]) {
          const started = (await dispatchDueJobs(50, "start", {}, { campaignId: id(n) })) as { claimed: number; dialed: number; wouldDial?: { contactsDue: number } };
          assert.deepEqual([started.claimed, started.dialed, started.wouldDial?.contactsDue ?? 0], [0, 0, 0], say);
        }
        assert.equal(dials().length, mode === "on" ? 1 : 0, say);
      }
    }
    assert.equal(hours.size, 168);
    assert.equal(await ours(), before, CLOSED);
    await moveTo(new Date());
    console.log("ok: forced to run, nobody is claimed nor called at any of the week's 168 hours, dispatch off, dry and on");
  }
  await clock.end();
  console.log("ALL CALL-CENTRES CALLS CLOSED DB TESTS PASSED");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
