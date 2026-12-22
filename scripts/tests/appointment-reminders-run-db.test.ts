// The reminders job through its REAL route on a THROWAWAY local Postgres: one
// run at a time, its state stored only when it finishes, nobody reminded twice.
// Google and WhatsApp are doubles. Plain `npm test` skips it.
// Run with:  bash scripts/appointment-reminders-cap-db.sh

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as nodeModule from "node:module";

import { NextRequest } from "next/server";

import type { RunState } from "./fixtures/reminders-run/doubles";

// registerHooks (Node >= 22.15) is missing from the repo's @types/node.
type Resolve = (spec: string, ctx: { parentURL?: string }, next: (spec: string, ctx: unknown) => unknown) => unknown;
const { registerHooks } = nodeModule as unknown as { registerHooks: (hooks: { resolve: Resolve }) => void };

const PARIS = "00000000-0000-4000-8000-0000000000a1";
const ISRAEL = "00000000-0000-4000-8000-0000000000a2";

async function main(url: string) {
  const host = new URL(url).hostname;
  if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
  process.env.DATABASE_URL = url;
  process.env.INTERNAL_SECRET = "mock-secret";
  for (const k of Object.keys(process.env)) if (k.startsWith("TWILIO") || k.startsWith("WHATSAPP")) delete process.env[k];

  const doubles = new URL("./fixtures/reminders-run/doubles.ts", import.meta.url).href;
  registerHooks({ resolve: (spec, ctx, next) => (spec === "@/lib/google" || (spec === "@/lib/whatsapp" && ctx.parentURL?.includes("/cron/appointment-reminders/")) ? { url: doubles, shortCircuit: true } as never : next(spec, ctx)) });

  const RealDate = Date;
  let clock = 0;
  globalThis.Date = class extends RealDate {
    constructor(...a: unknown[]) {
      super(...((a.length ? a : [clock]) as [number]));
    }
    static now() {
      return clock;
    }
  } as DateConstructor;

  const { sql, eq } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { agentConfigs, appointmentReminders, appSettings, users } = await import("../../lib/db/schema");
  const { REMINDERS_STATE_KEY } = await import("../../lib/appointment-reminders-state");
  const { GET } = await import("../../app/api/cron/appointment-reminders/route");
  await db.execute(sql`DELETE FROM app_settings WHERE key LIKE 'rate_limit:%' OR key = ${REMINDERS_STATE_KEY}`);
  for (const [id, timeZone] of [[PARIS, "Europe/Paris"], [ISRAEL, null]] as const) {
    await db.insert(users).values({ id, email: `${id}@example.com`, passwordHash: "", timeZone, googleRefreshToken: "mock" });
    await db.insert(agentConfigs).values({ userId: id, reminderEnabled: true, primaryLanguage: "en", instructions: "", greetingInstructions: "" });
  }
  const state: RunState = { calendars: { [PARIS]: [{ id: "p1", phone: "+33600000001" }], [ISRAEL]: [{ id: "i1", phone: "0500000001" }] }, sent: [], onSend: async () => ({ ok: true }) };
  (globalThis as unknown as { __remindersRun: RunState }).__remindersRun = state;
  type Body = { busy?: boolean; notDue?: number; totalSent?: number };
  const run = async (iso: string) => {
    clock = RealDate.parse(iso);
    state.sent = [];
    const res = await GET(new NextRequest("http://test.local/api/cron/appointment-reminders", { headers: { authorization: "Bearer mock-secret", "x-internal-secret": "mock-secret" } }));
    assert.equal(res.status, 200);
    const body = (await res.json()) as Body;
    assert.ok(Object.values(body).every((v) => typeof v === "number" || v === true), "the answer holds counts only");
    return body;
  };
  const lines: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => (String(a[0]).startsWith("[cron:appointment-reminders]") ? lines.push(a.join(" ")) : log(...a));
  const error = console.error;
  console.error = (...a: unknown[]) => (String(a[0]).startsWith("[cron:appointment-reminders]") ? lines.push(a.join(" ")) : error(...a));
  const line = () => lines.at(-1)!.replace(/ ms=\d+$/, "");
  const stored = async () => {
    const [row] = await db.select().from(appSettings).where(eq(appSettings.key, REMINDERS_STATE_KEY));
    return row ? (JSON.parse(row.value) as { lastRun: number; done: Record<string, string> }) : null;
  };

  // The first call after the deploy, still daily: both reminded, as today.
  assert.equal((await run("2026-12-20T15:00:00Z")).totalSent, 2);
  assert.deepEqual(state.sent.sort(), ["+33600000001", "+972500000001"]);
  assert.deepEqual(await stored(), { lastRun: Date.parse("2026-12-20T15:00:00Z"), done: { [PARIS]: "2026-12-21", [ISRAEL]: "2026-12-21" }, told: {} });
  assert.equal(line(), "[cron:appointment-reminders] done accounts=2 due=2 sent=2 failed=0 skipped=0 capped=0 noCountry=0 noGoogle=0 unfinished=0");
  assert.match(lines[0], /\] start$/);
  // Then hourly: nothing more for that day, even for an appointment added since; nothing at night.
  state.calendars[PARIS] = [{ id: "p1", phone: "+33600000001" }, { id: "p2", phone: "+33600000002" }];
  for (const h of [16, 17, 18, 19, 20, 21, 22, 23]) assert.equal((await run(`2026-12-20T${h}:00:00Z`)).totalSent, 0, `${h}:00`);

  // Hourly, the next evening: Israel at 17:00 (15:00 UTC), Paris an hour later.
  state.calendars = { [PARIS]: [{ id: "p3", phone: "+33600000003" }], [ISRAEL]: "down" };
  for (let h = 0; h < 15; h++) assert.equal((await run(`2026-12-21T${String(h).padStart(2, "0")}:00:00Z`)).totalSent, 0, `${h}:00`);
  await run("2026-12-21T15:00:00Z");
  assert.deepEqual(state.sent, []);
  assert.match(line(), / due=1 sent=0 .* unfinished=1$/);
  assert.equal((await stored())!.done[ISRAEL], "2026-12-21", "still the day before: a calendar that can't be read is not done");
  state.calendars[ISRAEL] = [{ id: "i2", phone: "0500000002" }];

  // Two calls at once: one runs, the other does nothing.
  clock = Date.parse("2026-12-21T16:00:00Z");
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  let started = () => {};
  const sending = new Promise<void>((r) => (started = r));
  state.onSend = async () => (started(), await held, { ok: true });
  const first = run("2026-12-21T16:00:00Z");
  await sending;
  assert.deepEqual(await GET(new NextRequest("http://test.local/", { headers: { authorization: "Bearer mock-secret", "x-internal-secret": "mock-secret" } })).then((r) => r.json()), { ok: true, busy: true });
  assert.match(line(), /busy/);
  release();
  assert.equal((await first).totalSent, 2);
  assert.deepEqual(state.sent.sort(), ["+33600000003", "+972500000002"]);
  state.onSend = async () => ({ ok: true });

  // A run that dies after its first send: nothing stored; the next one reminds the others only.
  const before = await stored();
  state.calendars = { [PARIS]: [{ id: "p4", phone: "+33600000004" }], [ISRAEL]: [{ id: "i4", phone: "0500000004" }] };
  const { withRemindersRun } = await import("../../lib/appointment-reminders-state");
  const now = new Date("2026-12-22T16:00:00Z");
  await assert.rejects(
    withRemindersRun(now, async () => {
      await db.insert(appointmentReminders).values({ userId: PARIS, eventId: "p4", status: "sent", clientPhone: "+33600000004" });
      throw new Error("mock: the process died");
    }),
  );
  assert.deepEqual(await stored(), before, "an unfinished run stores nothing");
  assert.equal((await run("2026-12-22T17:00:00Z")).totalSent, 1);
  assert.deepEqual(state.sent, ["+972500000004"]);

  // A process killed in the middle of a run: "busy" until its 50 minutes are
  // over, then the next hourly run takes over by itself, nothing to clean.
  const { RUN_LEASE_MS } = await import("../../lib/appointment-reminders-state");
  assert.ok(RUN_LEASE_MS < 55 * 60_000, "over before the next hourly run");
  const at = (iso: string) => withRemindersRun(new Date(iso), async () => ({ result: "ran" as const, done: {}, told: {} }));
  const beforeKill = await stored();
  const child = spawn(process.execPath, ["--import", "tsx", "scripts/tests/fixtures/reminders-run/hold.ts", "2026-12-22T17:05:00Z"], { env: { ...process.env, DATABASE_URL: url }, stdio: ["ignore", "pipe", "inherit"] });
  await new Promise<void>((r) => child.stdout.once("data", () => r()));
  const gone = new Promise<void>((r) => child.once("exit", () => r()));
  child.kill("SIGKILL");
  await gone;
  assert.equal(await at("2026-12-22T17:54:00Z"), "busy");
  assert.deepEqual({ ...(await stored()), runningUntil: undefined }, { ...beforeKill, runningUntil: undefined }, "the killed run changed nothing");
  assert.equal(await at("2026-12-22T18:00:00Z"), "ran", "the next hourly run");
  // A hung run that ends after another one took over: stores nothing.
  let end = () => {};
  const hung = withRemindersRun(new Date("2026-12-22T18:01:00Z"), async () => (await new Promise<void>((r) => (end = r)), { result: "late", done: { [PARIS]: "2030-01-01" }, told: {} }));
  const late = assert.rejects(hung, /ReminderPlaceLost/);
  while ((await stored() as { runningUntil?: number }).runningUntil === undefined) await new Promise((r) => setTimeout(r, 20));
  assert.equal(await at("2026-12-22T19:00:00Z"), "ran");
  end();
  await late;
  assert.equal((await stored())!.done[PARIS], beforeKill!.done[PARIS]);

  // A run that fails as a whole says so, without the error's text, and stores nothing.
  const kept = await stored();
  clock = Date.parse("2026-12-22T18:00:00Z");
  await db.execute(sql`ALTER TABLE agent_configs RENAME TO agent_configs_away`);
  const failed = await GET(new NextRequest("http://test.local/", { headers: { authorization: "Bearer mock-secret", "x-internal-secret": "mock-secret" } }));
  await db.execute(sql`ALTER TABLE agent_configs_away RENAME TO agent_configs`);
  assert.equal(failed.status, 500);
  assert.match(lines.at(-2)!, /\] start$/);
  assert.match(lines.at(-1)!, /\] failed error=\w+ ms=\d+$/);
  assert.deepEqual(await stored(), kept);

  // A run that hangs in the middle of a send and wakes up after the next run
  // took over: the send that went out is recorded, and nothing more is sent.
  const call = () => GET(new NextRequest("http://test.local/", { headers: { authorization: "Bearer mock-secret", "x-internal-secret": "mock-secret" } }));
  const recorded = async () => (await db.select().from(appointmentReminders)).filter((r) => /^(p2|i2)[01]$/.test(r.eventId)).map((r) => `${r.eventId} ${r.status}`).sort();
  state.calendars = { [PARIS]: [{ id: "p20", phone: "+33600000020" }, { id: "p21", phone: "+33600000021" }], [ISRAEL]: [{ id: "i20", phone: "0500000020" }] };
  state.sent = [];
  let wake = () => {};
  let hanging = () => {};
  const isHanging = new Promise<void>((r) => (hanging = r));
  state.onSend = async () => (hanging(), await new Promise<void>((r) => (wake = r)), { ok: true });
  clock = Date.parse("2026-12-24T16:00:00Z");
  const sleeper = call();
  await isHanging;
  const [firstSent] = state.sent;
  clock = Date.parse("2026-12-24T17:00:00Z"); // its place is over; the next run hangs too, in its own first send
  let wakeNext = () => {};
  let nextHanging = () => {};
  const isNextHanging = new Promise<void>((r) => (nextHanging = r));
  state.calendars[firstSent.startsWith("+33") ? PARIS : ISRAEL] = "down"; // its message is still in flight: see the PR's limits
  state.onSend = async () => (nextHanging(), await new Promise<void>((r) => (wakeNext = r)), { ok: true });
  const next = call();
  await isNextHanging;
  assert.equal(state.sent.length, 2);
  wake();
  assert.equal((await sleeper).status, 500);
  assert.match(line(), /\] failed error=ReminderPlaceLost/);
  assert.equal(state.sent.length, 2, "the late run sends nothing beside the next one");
  assert.equal((await recorded()).length, 1, "what it had sent is recorded");
  assert.ok((await stored() as { runningUntil?: number }).runningUntil, "the next run keeps its place");
  state.onSend = async () => ({ ok: true });
  wakeNext();
  assert.equal((await next).status, 200);
  state.calendars = { [PARIS]: [{ id: "p20", phone: "+33600000020" }, { id: "p21", phone: "+33600000021" }], [ISRAEL]: [{ id: "i20", phone: "0500000020" }] };
  clock = Date.parse("2026-12-24T18:00:00Z");
  assert.equal((await call()).status, 200);
  assert.deepEqual(await recorded(), ["i20 sent", "p20 sent", "p21 sent"]);
  assert.equal(new Set(state.sent).size, 3);
  assert.equal(state.sent.length, 3, "each client once");

  // The owner changes the account's zone in the evening (PATCH /api/account/time-zone).
  const zone = (z: string | null) => db.update(users).set({ timeZone: z }).where(eq(users.id, ISRAEL));
  const tomorrows: [string, string] = ["i30", "i31"];
  state.onSend = async () => ({ ok: true });
  // Already reminded, then Israel -> Paris: never a second message.
  state.calendars = { [PARIS]: [], [ISRAEL]: [{ id: tomorrows[0], phone: "+972500000030" }] };
  await run("2026-12-25T15:00:00Z"); // 17:00 in Israel
  assert.equal(state.sent.length, 1);
  await zone("Europe/Paris");
  for (const h of [16, 17, 18, 19, 20]) {
    await run(`2026-12-25T${h}:00:00Z`);
    assert.deepEqual(state.sent, [], `${h}:00`);
  }
  // Not reminded yet: once, from 17:00 in the new zone.
  await zone(null);
  state.calendars[ISRAEL] = [{ id: tomorrows[1], phone: "+972500000031" }];
  for (const h of ["02", "08"]) await run(`2026-12-26T${h}:00:00Z`); // the schedule never stopped (no catch-up by day)
  await run("2026-12-26T14:00:00Z"); // 16:00 in Israel
  assert.deepEqual(state.sent, []);
  await zone("Europe/Paris");
  await run("2026-12-26T15:00:00Z"); // 16:00 in Paris
  assert.deepEqual(state.sent, []);
  await run("2026-12-26T16:00:00Z");
  assert.deepEqual(state.sent, ["+972500000031"]);
  // Far east in the afternoon: it is already night, then the next date, there. Skipped.
  await zone("Asia/Tokyo");
  state.calendars[ISRAEL] = [{ id: "i32", phone: "+972500000032" }];
  await run("2026-12-27T14:00:00Z"); // 23:00 in Tokyo
  assert.deepEqual(state.sent, []);
  await zone(null);

  // No time left: the accounts not started yet are for the next run.
  state.calendars = { [PARIS]: [{ id: "p10", phone: "+33600000010" }], [ISRAEL]: [{ id: "i10", phone: "0500000010" }] };
  state.onSend = async () => ((clock += 41 * 60_000), { ok: true });
  assert.equal((await run("2026-12-22T20:00:00Z")).totalSent, 0, "nobody is due any more that evening");
  await run("2026-12-28T16:00:00Z");
  assert.equal(state.sent.length, 1);
  assert.match(line(), / sent=1 .* unfinished=1$/);
  state.onSend = async () => ({ ok: true });
  await run("2026-12-28T17:00:00Z");
  assert.equal(state.sent.length, 1, "the other account, once");

  // An account that fails all evening: its owner is told once per day. Google
  // access gone is counted apart from what needs a look.
  const failures = async () => ((await db.execute(sql`SELECT 1 FROM events WHERE event = 'appointment_reminders_tenant_failed' AND user_id = ${PARIS}`)) as unknown as unknown[]).length;
  const f0 = await failures();
  state.calendars = { [PARIS]: "revoked", [ISRAEL]: [] };
  for (const h of [16, 17, 18, 19]) {
    await run(`2026-12-30T${h}:00:00Z`);
    assert.match(line(), / noGoogle=1 unfinished=0$/, `${h}:00`);
  }
  assert.equal(await failures(), f0 + 1, "told once");
  state.calendars[PARIS] = "down";
  await run("2026-12-31T16:00:00Z");
  assert.match(line(), / noGoogle=0 unfinished=1$/);
  assert.equal(await failures(), f0 + 2, "told again the next day");

  // A send that fails is recorded and not tried again (as before this change).
  state.calendars = { [PARIS]: [{ id: "p5", phone: "+33600000005" }], [ISRAEL]: [] };
  state.onSend = async () => ({ ok: false });
  await run("2027-01-02T16:00:00Z");
  assert.equal(state.sent.length, 1);
  await run("2027-01-02T17:00:00Z");
  assert.equal(state.sent.length, 0);

  // A number without its country (Paris): the owner is told once, the others are
  // reminded once, and a number corrected by 20:59 is reminded that evening.
  state.onSend = async () => ({ ok: true });
  const told = async () => (await db.execute(sql`SELECT metadata FROM events WHERE event = 'reminders_no_country_code' AND user_id = ${PARIS}`)) as unknown as { metadata: { count: number } }[];
  state.calendars[PARIS] = [{ id: "p6", phone: "0600000006" }, { id: "p7", phone: "+33600000007" }, { id: "p8", phone: "0600000008" }];
  await run("2027-01-03T16:00:00Z"); // 17:00 in Paris
  assert.deepEqual(state.sent, ["+33600000007"]);
  assert.match(line(), / sent=1 .* noCountry=2 /);
  await run("2027-01-03T17:00:00Z");
  assert.deepEqual(state.sent, []);
  assert.deepEqual((await told()).map((e) => e.metadata.count), [2], "once a day, not once an hour");
  state.calendars[PARIS][0].phone = "+33600000006";
  await run("2027-01-03T19:00:00Z"); // 20:00
  assert.deepEqual(state.sent, ["+33600000006"], "corrected in time");
  state.calendars[PARIS][2].phone = "+33600000008";
  await run("2027-01-03T20:00:00Z"); // 21:00
  assert.deepEqual(state.sent, [], "too late: never at night");
  state.calendars[PARIS] = [{ id: "p9", phone: "0600000009" }];
  await run("2027-01-04T16:00:00Z");
  assert.equal((await told()).length, 2, "told again for the next day");
  assert.ok(lines.every((l) => !/@|\+\d|0000-/.test(l)), "no email, number or account id in the logs");
  console.log("appointment-reminders-run-db: ok");
}

const url = process.env.REMINDERS_CAP_DB_TEST_URL;
if (!url) {
  console.log("SKIPPED appointment-reminders-run-db (set REMINDERS_CAP_DB_TEST_URL — see scripts/appointment-reminders-cap-db.sh)");
  process.exit(0);
}
// Two runs at once would wait for each other for ever.
setTimeout(() => {
  console.error("appointment-reminders-run-db: still running after 60 s");
  process.exit(1);
}, 60_000);
main(url).then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
