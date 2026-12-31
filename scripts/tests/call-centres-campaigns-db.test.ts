// The campaigns of the internal call-centres API on a THROWAWAY Postgres: the
// real exported handlers, sessions and storage. First the examples shared
// with the app, then what they do not say.
// Plain `npm test` skips it. Run it with:  bash scripts/call-centres-campaigns-db.sh
// Only a 127.0.0.1/localhost URL is accepted. Mock data only (example.com).

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { ADMIN, campaignsKit, id, mockEnv, ONE, RECEPTION, TWO, type Planted, type Row } from "./lib/call-centres-campaigns-kit";
import { plantGiven, replay, type Shared } from "./lib/call-centres-campaigns-replay";

// Checked without a database too: the examples are the app's own, unchanged.
const text = readFileSync(new URL("./fixtures/call-centres-campaigns.json", import.meta.url));
assert.equal(createHash("sha256").update(text).digest("hex"), "6e9a80a8df082f0904df9ca536794bb485301f96023f0862f0a319dccc59f2dc");
const SHARED = JSON.parse(text.toString("utf8")) as Shared;
assert.deepEqual([SHARED.examples.length, SHARED.later.length], [122, 11]);

const url = process.env.CALL_CENTRES_CAMPAIGNS_DB_URL;
if (!url) {
  console.log("skip: call-centres campaigns DB part (no CALL_CENTRES_CAMPAIGNS_DB_URL — see scripts/call-centres-campaigns-db.sh)");
  process.exit(0);
}
const ambient = mockEnv(url);

const HOURS = { timeZone: "Europe/Paris", days: [1, 2], windows: [{ startMinute: 600, endMinute: 780 }] };
/** Every one of them, with an address that names a campaign nobody has. */
const ROUTES = [
  ["GET", "campaigns?limit=2"], ["GET", `campaigns/${id(1)}`], ["GET", `campaigns/${id(1)}/shared-contacts`],
  ["POST", "campaigns"], ["POST", `campaigns/${id(1)}`], ["POST", `campaigns/${id(1)}/state`],
] as const;
const NONE = { callableTotal: 0, called: 0, done: 0, remaining: 0, held: 0, inCall: 0 };
const mock = (n: number, over: Partial<Planted> = {}): Planted => ({
  id: id(n), state: "draft", name: `Mock ${n}`, callingHours: HOURS, tries: 2, captureFields: [], progress: NONE, createdAt: "2026-11-02T10:00:00.000Z", ...over,
});
const refused = (error: string, status: number) => ({ status, json: { error } });
const quietly = async <T>(run: () => Promise<T>): Promise<T> => {
  const spoken = console.error;
  console.error = () => {};
  try {
    return await run();
  } finally {
    console.error = spoken;
  }
};

async function main() {
  const kit = await campaignsKit();
  const { newWindow } = await import("../../lib/call-centres-api/campaign-window");
  const { db, sql, call } = kit;
  const get = (path: string, account: string | null = ONE) => call("GET", path, account);
  const ids = async (path: string, account = ONE) => {
    const { status, json } = await get(path, account);
    assert.equal(status, 200, path);
    return { ids: (json.items as Row[]).map((c) => c.id), next: json.nextCursor, total: json.total };
  };
  const one = async (n: number) => (await get(`campaigns/${id(n)}`)).json.campaign as Row;

  // The end of a call, as the worker tells it.
  const resultRoute = (await import("../../app/api/agent/campaign-result/route")) as unknown as { POST: (req: Request) => Promise<Response> };
  const { NextRequest } = await import("next/server");
  process.env.INTERNAL_SECRET = "mock-internal-secret";
  const tell = async (contactId: string, outcome: string) => {
    const res = await resultRoute.POST(
      new NextRequest("https://app.example.com/x", {
        method: "POST",
        headers: { "x-internal-secret": "mock-internal-secret" },
        body: JSON.stringify({ campaignId: id(1), contactId, outcome, transcript: [], durationSeconds: 0 }),
      }),
    );
    assert.equal(res.status, 200);
  };

  // ── 1. The shared examples ─────────────────────────────────────────────
  console.log(`ok: ${await replay(kit, SHARED)} shared examples`);

  // ── The secret, the site, the session, the account: every route ────────
  for (const [method, path] of ROUTES) {
    for (const secret of ["", "wrong"]) assert.deepEqual(await call(method, path, ONE, {}, { "x-cc-secret": secret }), { status: 404, json: {} }, `${path}: secret`);
    process.env.SITES_LIVE = "";
    assert.deepEqual(await call(method, path, ONE, {}), refused("unavailable", 503), `${path}: closed site`);
    process.env.SITES_LIVE = "leads";
    for (const account of [null, RECEPTION, ADMIN]) assert.deepEqual(await call(method, path, account, {}, { "x-cc-expected-account": TWO }), refused("signed_out", 401), path);
    assert.deepEqual(await call(method, path, ONE, {}, { "x-cc-expected-account": TWO }), refused("account_changed", 409), path);
  }
  console.log(`ok: ${ROUTES.length} routes: 404, 503, 401, 409, before anything else`);

  // ── 2. Only the app's campaigns ────────────────────────────────────────
  {
    await plantGiven(kit, SHARED);
    const before = await ids("campaigns?limit=200");
    // The same account's, without the mark: newer, same numbers, in every state.
    const [{ phone_number: number }] = (await db.execute(sql`SELECT phone_number FROM campaign_contacts WHERE user_id = ${ONE} AND status = 'queued' LIMIT 1`)) as unknown as { phone_number: string }[];
    for (const [i, status] of ["draft", "running", "paused", "completed", "archived"].entries()) {
      await db.execute(sql`INSERT INTO campaigns (id, user_id, name, status, created_at) VALUES (${id(0x700 + i)}, ${ONE}, 'Unmarked', ${status}, '2026-12-28T10:00:00Z')`);
      await db.execute(sql`INSERT INTO campaign_contacts (campaign_id, user_id, phone_number) VALUES (${id(0x700 + i)}, ${ONE}, ${number})`);
      for (const path of [`campaigns/${id(0x700 + i)}`, `campaigns/${id(0x700 + i)}/shared-contacts`]) assert.deepEqual(await get(path), refused("not_found", 404), path);
      assert.deepEqual(await get(`campaigns?limit=2&cursor=${id(0x700 + i)}`), refused("invalid_request", 400));
    }
    assert.deepEqual(await ids("campaigns?limit=200"), before, "none of them is listed");
    for (const c of before.ids) for (const s of (await get(`campaigns/${c}/shared-contacts`)).json.sharedContacts as Row[]) assert.notEqual(s.name, "Unmarked");
    // Another mark is not this one.
    await db.execute(sql`UPDATE campaigns SET call_window = call_window || '{"app":"other"}' WHERE id = ${id(0x700)}`);
    assert.deepEqual(await get(`campaigns/${id(0x700)}`), refused("not_found", 404));
    assert.deepEqual((await ids("campaigns?limit=200", TWO)).total, SHARED.elsewhere.campaigns.length);
    assert.deepEqual(await get("campaigns?limit=200", RECEPTION), refused("signed_out", 401));
    console.log("ok: a campaign without the app's mark is not there");
  }

  // ── 3. Pages ───────────────────────────────────────────────────────────
  {
    await kit.wipe();
    // The same instant for three, microseconds apart for two others.
    for (const n of [3, 1, 2]) await kit.plant(ONE, mock(n));
    for (const n of [4, 5]) await kit.plant(ONE, mock(n));
    await db.execute(sql`UPDATE campaigns SET created_at = '2026-11-02T10:00:00.000002Z' WHERE id = ${id(4)}`);
    await db.execute(sql`UPDATE campaigns SET created_at = '2026-11-02T10:00:00.000001Z' WHERE id = ${id(5)}`);
    const newest = [4, 5, 3, 2, 1].map(id);
    for (const limit of [1, 2, 3, 5]) {
      const seen: unknown[] = [];
      let next: unknown = null;
      do {
        const page = await ids(`campaigns?limit=${limit}${next ? `&cursor=${next}` : ""}`);
        assert.equal(page.total, 5);
        seen.push(...page.ids);
        next = page.next;
      } while (next);
      assert.deepEqual(seen, newest, `pages of ${limit}`);
    }
    assert.deepEqual(await ids("campaigns?limit=2&from=1"), { ids: newest.slice(1, 3), next: newest[2], total: 5 });
    assert.deepEqual(await ids("campaigns?limit=2&from=9"), { ids: [], next: null, total: 5 });
    // A campaign that left the state asked for still says where the page starts.
    await db.execute(sql`UPDATE campaigns SET status = 'archived' WHERE id = ${id(5)}`);
    assert.deepEqual(await ids(`campaigns?limit=2&state=draft&cursor=${id(5)}`), { ids: [3, 2].map(id), next: id(2), total: 4 });
    assert.deepEqual((await ids("campaigns?limit=2&state=finished")).ids, [id(5)]);
    await kit.plant(TWO, mock(9));
    for (const query of [
      "", "limit=", "limit=-1", "limit=1.5", "limit=1e2", "limit= 2", "limit=2&limit=2", "limit=2&from=-1", "limit=2&from=1000001", "limit=2&from=x", "limit=2&from=1&from=1",
      "limit=2&state=", "limit=2&state=archived", "limit=2&state=draft&state=draft", "limit=2&cursor=", "limit=2&cursor=x", `limit=2&cursor=${id(8)}`, `limit=2&cursor=${id(9)}`,
      `limit=2&cursor=${id(1)}&cursor=${id(1)}`,
    ]) assert.deepEqual(await get(`campaigns?${query}`), refused("invalid_request", 400), query);
    // The longest page there is, and one more campaign.
    await kit.wipe();
    await db.execute(sql`INSERT INTO campaigns (id, user_id, name, status, call_window)
      SELECT ('00000000-0000-4000-a000-' || lpad(n::text, 12, '0'))::uuid, ${ONE}, 'Mock', 'paused', ${JSON.stringify(newWindow({ days: HOURS.days, windows: HOURS.windows }))}::jsonb FROM generate_series(1, 201) AS n`);
    const longest = await ids("campaigns?limit=200");
    assert.deepEqual([longest.ids.length, longest.total], [200, 201]);
    console.log("ok: pages of every size, in one order; what can't be asked for");
  }

  // ── 4. One campaign ────────────────────────────────────────────────────
  {
    await kit.wipe();
    await kit.setAgent(ONE, { successRule: "Celle de l’agent." });
    await kit.plant(ONE, mock(1, { state: "paused", successRule: "La sienne." }));
    for (const path of ["campaigns/x", `campaigns/${id(1)}x`, `campaigns/${id(1)}%0A`]) assert.deepEqual(await get(path), refused("not_found", 404), path);
    assert.deepEqual((await get(`campaigns/${id(1).toUpperCase()}`)).status, 200);

    // Contacts: the owner's own test calls are in no count.
    const add = (status: string, attempts: number, vars = "{}") =>
      db.execute(sql`INSERT INTO campaign_contacts (campaign_id, user_id, phone_number, status, attempts, vars, call_state, call_state_at)
        VALUES (${id(1)}, ${ONE}, ${kit.newPhone()}, ${status}, ${attempts}, ${vars}::jsonb, ${status === "calling" ? "ringing" : ""}, now())`);
    for (const status of ["queued", "claimed", "calling", "completed", "failed", "no_answer", "voicemail", "busy"]) await add(status, status === "queued" ? 0 : 1);
    await add("queued", 1);
    await add("skipped", 0);
    await add("calling", 1, '{"__test":"true"}');
    assert.deepEqual((await one(1)).progress, { callableTotal: 10, called: 7, done: 6, remaining: 3, held: 0, inCall: 1 });

    // Each reason, and which one is said when several hold.
    const window = (over: Row) => db.execute(sql`UPDATE campaigns SET call_window = (call_window - 'pausedBecause' - 'brake') || ${JSON.stringify(over)}::jsonb WHERE id = ${id(1)}`);
    const brake = { by: RECEPTION, at: "2026-12-03T09:00:00.000Z" };
    const because = async () => (await one(1)).pausedBecause;
    await kit.plant(ONE, mock(2, { state: "paused" }), { window: { brake } });
    await kit.setAgent(ONE, null);
    await window({ pausedBecause: "account_stopped", brake });
    assert.equal(await because(), "account_stopped");
    await window({ pausedBecause: "offer_changed", brake });
    assert.equal(await because(), "paused_by_tamara");
    await window({ pausedBecause: "offer_changed" });
    assert.equal(await because(), "another_paused_by_tamara");
    const told = JSON.stringify((await get("campaigns?limit=200")).json);
    assert.ok(!told.includes("brake") && !told.includes(RECEPTION));
    await db.execute(sql`DELETE FROM campaigns WHERE id = ${id(2)}`);
    await kit.plant(TWO, mock(2, { state: "paused" }), { window: { brake } }); // another account's changes nothing
    assert.equal(await because(), "agent_missing");
    await kit.setAgent(ONE, {});
    await kit.outdate(ONE);
    assert.equal(await because(), "agent_outdated");
    await kit.setAgent(ONE, {});
    assert.equal(await because(), "offer_changed");
    for (const agentReason of ["agent_missing", "agent_outdated"]) {
      await window({ pausedBecause: agentReason });
      assert.equal(await because(), null, `${agentReason} is read again, not kept`);
    }
    // Only a paused campaign has one.
    await window({ pausedBecause: "offer_changed", brake });
    for (const status of ["draft", "running", "completed", "archived"]) {
      await db.execute(sql`UPDATE campaigns SET status = ${status} WHERE id = ${id(1)}`);
      assert.equal(await because(), null, status);
    }

    // What this code did not write is not guessed.
    for (const broken of [{ hours: null }, { hours: { days: [1], windows: [{ startMinute: "600", endMinute: 780 }] } }, { hours: { days: [7], windows: [] } }, { pausedBecause: 1 }]) {
      await db.execute(sql`UPDATE campaigns SET call_window = call_window || ${JSON.stringify(broken)}::jsonb WHERE id = ${id(1)}`);
      assert.deepEqual(await quietly(() => get(`campaigns/${id(1)}`)), refused("unavailable", 503), JSON.stringify(broken));
      await db.execute(sql`UPDATE campaigns SET call_window = call_window || ${JSON.stringify({ hours: { days: [1], windows: [] }, pausedBecause: "x" })}::jsonb WHERE id = ${id(1)}`);
      assert.equal((await get(`campaigns/${id(1)}`)).status, 200);
    }
    console.log("ok: one campaign: its contacts, its reasons, a stored value that can't be read");
  }

  // ── A contact's calls, at the moment of the read ───────────────────────
  {
    const { NO_RESULT, noResultSql } = await import("../../lib/call-centres-api/contact-state");
    const { runCampaignRelease } = await import("../../lib/campaigns/release");
    assert.equal(NO_RESULT, "no_result");
    await kit.wipe();
    await kit.setAgent(ONE, {});
    let last = 0;
    const contact = async (over: { status: string; attempts?: number; state?: string; minutes?: number }) => {
      const cid = id(0x900 + ++last);
      await db.execute(sql`INSERT INTO campaign_contacts (id, campaign_id, user_id, phone_number, status, attempts, call_state, call_state_at) VALUES
        (${cid}, ${id(1)}, ${ONE}, ${kit.newPhone()}, ${over.status}, ${over.attempts ?? 1}, ${over.state ?? ""}, now() - make_interval(mins => ${over.minutes ?? 0}::int))`);
      return cid;
    };
    const withoutResult = async () =>
      ((await db.execute(sql`SELECT id FROM campaign_contacts WHERE ${noResultSql("campaign_contacts")} ORDER BY id`)) as unknown as { id: string }[]).map((c) => c.id);
    const agree = async (progress: Row) => {
      for (const c of [(await get("campaigns?limit=5")).json.items as Row[], [await one(1)]]) assert.deepEqual(c[0].progress, progress);
    };
    const release = () => runCampaignRelease({ mode: "on", log: () => {} });

    for (const state of ["running", "paused", "finished"] as const) {
      await kit.wipe();
      await kit.plant(ONE, mock(1, { state }));
      // Claimed: it still waits.
      await contact({ status: "claimed" });
      await agree({ callableTotal: 1, called: 0, done: 0, remaining: 1, held: 0, inCall: 0 });
      await contact({ status: "claimed", attempts: 2 });
      await agree({ callableTotal: 2, called: 1, done: 0, remaining: 2, held: 0, inCall: 0 });
      // In progress for 89 minutes, then for 91.
      const old = await contact({ status: "calling", state: "in_call", minutes: 89 });
      await agree({ callableTotal: 3, called: 2, done: 0, remaining: 2, held: 0, inCall: 1 });
      assert.deepEqual(await withoutResult(), []);
      await db.execute(sql`UPDATE campaign_contacts SET call_state_at = now() - interval '91 minutes' WHERE id = ${old}`);
      const after = { callableTotal: 3, called: 2, done: 1, remaining: 2, held: 0, inCall: 0 };
      await agree(after);
      assert.deepEqual(await withoutResult(), [old]);
      // The same once released.
      await release();
      assert.deepEqual((await db.execute(sql`SELECT status FROM campaign_contacts WHERE id = ${old}`))[0], { status: "failed" });
      await agree(after);
      assert.deepEqual(await withoutResult(), [old]);
    }

    // Beside it, each other way to end: none has this reason.
    await kit.wipe();
    await kit.plant(ONE, mock(1, { state: "running" }));
    const failed = await contact({ status: "calling", state: "ringing" });
    await tell(failed, "failed");
    await contact({ status: "failed" }); // without a call state
    await contact({ status: "failed", state: "not_placed" });
    for (const status of ["completed", "no_answer", "busy", "voicemail", "skipped"]) await contact({ status, state: "ended" });
    assert.deepEqual(await withoutResult(), []);
    // A first call nobody answered has its result; the second one has none.
    const second = await contact({ status: "calling", state: "ringing" });
    await tell(second, "no_answer");
    await db.execute(sql`UPDATE campaign_contacts SET status = 'calling', attempts = 2, call_state = 'dialing', call_state_at = now() - interval '91 minutes' WHERE id = ${second}`);
    await release();
    assert.deepEqual(await withoutResult(), [second]);
    // Its result comes after all: the reason goes.
    await tell(second, "failed");
    assert.deepEqual(await withoutResult(), []);
    console.log("ok: in a call, waiting, or without a result: the same at every read, released or not");
  }

  // ── 5. A creation ──────────────────────────────────────────────────────
  const settings = { name: "Mock", callingHours: HOURS, tries: 2, captureFields: [{ key: "surface", label: "Surface", type: "number", options: [], required: true }] };
  const post = (path: string, body: unknown, account = ONE) => call("POST", path, account, body);
  const count = async () => Number((await db.execute(sql`SELECT count(*)::int AS n FROM campaigns`))[0].n);
  {
    await kit.wipe();
    await kit.setAgent(ONE, { objective: "", successRule: "Un rendez-vous." });
    // The same request twice at once, then several, each with its own settings.
    for (const [n, times] of [[1, 2], [2, 8]] as const) {
      const answers = await Promise.all(Array.from({ length: times }, (_, i) => post("campaigns", { campaign: { ...settings, name: `Mock ${i}` }, requestId: i % 2 ? id(n) : id(n).toUpperCase() })));
      assert.deepEqual(answers.map((a) => a.status), Array(times).fill(200));
      for (const a of answers) assert.deepEqual(a.json, answers[0].json, "one campaign, the same for all");
      assert.equal(await count(), n);
    }
    // Two accounts with the same id at once: one makes it, the other is told what a wrong id is told.
    const both = await Promise.all([ONE, TWO].map((account) => post("campaigns", { campaign: settings, requestId: id(3) }, account)));
    assert.deepEqual(both.map((a) => a.status).sort(), [200, 400]);
    assert.deepEqual(both.find((a) => a.status === 400), refused("invalid_request", 400));

    const [row] = await db.execute(sql`SELECT * FROM campaigns WHERE id = ${id(1)}`);
    assert.deepEqual(row.call_window, {
      timezone: "Europe/Paris", days: [], startHour: 0, endHour: 0, respectDnc: true, app: "call-centres", hours: { days: HOURS.days, windows: HOURS.windows },
    });
    assert.deepEqual([row.status, row.started_at, row.goal_preset, row.success_criteria, row.from_number], ["draft", null, "custom", "Un rendez-vous.", ""]);
    assert.ok(String(row.objective).startsWith("Présenter notre offre"), "the agent's objective, or the one by default");

    // Sent again after changes, or with settings that would be refused: as it now is, nothing saved.
    const before = await kit.storedRow(id(1));
    const again = await post("campaigns", { campaign: { name: "" }, requestId: id(1) });
    assert.deepEqual(again, await get(`campaigns/${id(1)}`));
    assert.equal(await kit.storedRow(id(1)), before);
    // The id of a campaign of the account that is not the app's.
    await db.execute(sql`INSERT INTO campaigns (id, user_id, name) VALUES (${id(4)}, ${ONE}, 'Unmarked')`);
    const unmarked = await kit.storedRow(id(4));
    assert.deepEqual(await post("campaigns", { campaign: settings, requestId: id(4) }), refused("invalid_request", 400));
    assert.deepEqual(await post(`campaigns/${id(4)}`, { campaign: settings }), refused("not_found", 404));
    for (const action of ["start", "pause", "resume", "confirm", "finish"]) assert.deepEqual(await post(`campaigns/${id(4)}/state`, { action }), refused("not_found", 404));
    assert.equal(await kit.storedRow(id(4)), unmarked);
    console.log("ok: one creation per id, whoever asks and however often; what its row holds");
  }

  // ── The success rule, through the routes ───────────────────────────────
  {
    const long = "L’appel est réussi quand la personne a répondu aux questions et se dit intéressée.";
    const short = "L’appel est réussi quand la personne se dit intéressée.";
    const rule = async (questions: unknown[]) => ((await post(`campaigns/${id(1)}`, { campaign: { ...settings, captureFields: questions } })).json.campaign as Row).successRule;
    const kept = async () => (await db.execute(sql`SELECT success_criteria FROM campaigns WHERE id = ${id(1)}`))[0].success_criteria;
    await kit.wipe();
    await kit.setAgent(ONE, { successRule: "", questions: [] });
    const made = await post("campaigns", { campaign: { ...settings, captureFields: [] }, requestId: id(1) });
    assert.deepEqual([(made.json.campaign as Row).successRule, await kept()], [short, long], "the agent's text is kept, the rule is worked out");
    for (const status of ["draft", "paused"]) {
      await db.execute(sql`UPDATE campaigns SET status = ${status} WHERE id = ${id(1)}`);
      assert.deepEqual([await rule(settings.captureFields), await rule([])], [long, short], `${status}: as soon as the questions change`);
    }
    // The agent's new words show in a draft only.
    await kit.setAgent(ONE, { successRule: "Un rendez-vous.", questions: [] });
    for (const [status, says] of [["paused", short], ["running", short], ["completed", short], ["draft", "Un rendez-vous."]]) {
      await db.execute(sql`UPDATE campaigns SET status = ${status} WHERE id = ${id(1)}`);
      assert.equal((await one(1)).successRule, says, status);
    }
    assert.equal(await kept(), long);
    console.log("ok: the success rule follows the campaign's questions");
  }

  // ── 6. What settings are refused, for a new one and for a change ───────
  {
    const hours = (over: Row) => ({ ...settings, callingHours: { ...HOURS, ...over } });
    const w = (...pairs: [unknown, unknown][]) => hours({ windows: pairs.map(([startMinute, endMinute]) => ({ startMinute, endMinute })) });
    const field = (over: Row) => ({ ...settings, captureFields: [{ ...settings.captureFields[0], ...over }] });
    const cases: [string, unknown][] = [
      ["invalid_request", null], ["invalid_request", []], ["invalid_request", "x"],
      ...[
        {}, { ...settings, name: undefined }, { ...settings, name: 3 }, { ...settings, name: "x".repeat(161) }, { ...settings, name: "a\0b" }, { ...settings, name: "\ud800" },
        ...[0, 5, 1.5, "2", null].map((tries) => ({ ...settings, tries })),
        { ...settings, callingHours: null }, { ...settings, captureFields: null },
        ...[null, [1, 1], [7], ["1"], []].map((days) => hours({ days })),
        ...[null, [], [null], "x"].map((windows) => hours({ windows })),
        w([700, 700]), w([700, 600]), w([-1, 700]), w([600, 1441]), w([600.5, 700]), w([600, 700], [690, 780]), w([840, 900], [600, 700]), w([600, 650], [700, 780]), w([600, 650], [840, 900], [910, 920]),
        ...[{ key: undefined }, { key: "" }, { key: "É" }, { label: " " }, { label: "x".repeat(121) }, { type: "date" }, { options: null }, { required: "yes" }, { type: "choice", options: [] }, { type: "choice", options: ["a", "a"] }].map(field),
        { ...settings, captureFields: [settings.captureFields[0], settings.captureFields[0]] },
      ].map((bad): [string, unknown] => ["invalid_campaign", bad]),
      ...["Europe/Madrid", "UTC", "europe/paris", "", null].map((timeZone): [string, unknown] => ["invalid_time_zone", hours({ timeZone })]),
      ["outside_legal_hours", hours({ days: [0, 1] })], ["outside_legal_hours", w([599, 700])], ["outside_legal_hours", w([700, 850])], ["outside_legal_hours", w([1100, 1201])],
      ["too_many_fields", { ...settings, captureFields: Array(21).fill(null) }],
    ];
    const held = await kit.storedRow(id(1));
    const n = await count();
    for (const [code, campaign] of cases) {
      assert.deepEqual(await post("campaigns", { campaign, requestId: id(0x50) }), refused(code, 400), `new: ${JSON.stringify(campaign)}`);
      assert.deepEqual(await post(`campaigns/${id(1)}`, { campaign }), refused(code, 400), `change: ${JSON.stringify(campaign)}`);
    }
    for (const path of ["campaigns", `campaigns/${id(1)}`]) {
      assert.deepEqual(await post(path, "{"), refused("invalid_request", 400));
      assert.deepEqual(await post(path, { campaign: settings, requestId: id(0x50), more: "x".repeat(256 * 1024) }), refused("invalid_request", 400), "too large");
    }
    assert.deepEqual([await kit.storedRow(id(1)), await count()], [held, n], "nothing was saved");

    // The longest one passes, and reads back as sent.
    const option = (i: number) => "\u0001".repeat(58) + String(i).padStart(2, "0");
    const longest = {
      ...settings, name: "é".repeat(160),
      captureFields: Array.from({ length: 20 }, (_, i) => ({ key: `k${i}`.padEnd(60, "x"), label: "é".repeat(120), type: "choice", options: Array.from({ length: 20 }, (_, j) => option(j)), required: false })),
    };
    const kept = await post("campaigns", { campaign: longest, requestId: id(5) });
    assert.equal(kept.status, 200);
    const { name, tries, callingHours, captureFields } = kept.json.campaign as Row;
    assert.deepEqual({ name, tries, callingHours, captureFields }, longest);

    // A name is counted as it is sent, by its length in JavaScript: 160 pass, one more is refused.
    const change = (sent: string) => post(`campaigns/${id(5)}`, { campaign: { ...longest, name: sent } });
    for (const [i, sent] of [` ${"x".repeat(158)} `, " ".repeat(159) + "x", "\u{1f642}".repeat(80)].entries()) {
      const made = await post("campaigns", { campaign: { ...settings, name: sent }, requestId: id(0x51 + i) });
      for (const { status, json } of [made, await change(sent)]) assert.deepEqual([status, (json.campaign as Row).name], [200, sent]);
      const before = [await kit.storedRow(id(5)), await count()];
      for (const more of [`${sent} `, ` ${sent}`]) {
        assert.equal(more.length, 161);
        assert.deepEqual(await post("campaigns", { campaign: { ...settings, name: more }, requestId: id(0x50) }), refused("invalid_campaign", 400));
        assert.deepEqual(await change(more), refused("invalid_campaign", 400));
      }
      assert.deepEqual([await kit.storedRow(id(5)), await count()], before);
    }
    for (const blank of ["", " ", "\n\t "]) assert.deepEqual(await change(blank), refused("invalid_campaign", 400));
    console.log("ok: a name of 160 as it is sent, no more");
    console.log(`ok: ${cases.length} settings refused, for a new one and for a change; the longest one kept`);
  }

  // ── 7. A change, by state ──────────────────────────────────────────────
  {
    const change = (over: Row) => post(`campaigns/${id(1)}`, { campaign: { ...settings, ...over } });
    const moved = { ...HOURS, days: [2, 3] };
    for (const [state, status, allowed, refusal] of [
      ["draft", "draft", ["name", "callingHours", "tries", "captureFields"], ""],
      ["paused", "paused", ["name", "callingHours", "tries", "captureFields"], ""],
      ["running", "running", ["name", "callingHours"], "pause_to_edit"],
      ["finished", "completed", ["name"], "not_editable"],
      ["finished", "archived", ["name"], "not_editable"],
    ] as const) {
      for (const [setting, value] of Object.entries({ name: "Autre", callingHours: moved, tries: 3, captureFields: [] })) {
        await kit.wipe();
        await kit.plant(ONE, mock(1, { ...(settings as unknown as Planted), id: id(1), state }), { window: { pausedBecause: "offer_changed", brake: { by: RECEPTION, at: "2026-12-03T09:00:00.000Z" } } });
        await db.execute(sql`UPDATE campaigns SET status = ${status} WHERE id = ${id(1)}`);
        const before = await kit.storedRow(id(1));
        assert.equal((await change({ callingHours: { ...HOURS, days: [2, 1] } })).status, 200, "the same settings, days in another order");
        assert.equal(await kit.storedRow(id(1)), before, "are not a change");
        const got = await change({ [setting]: value });
        if ((allowed as readonly string[]).includes(setting)) {
          assert.equal(got.status, 200, `${status}: ${setting}`);
          assert.deepEqual((got.json.campaign as Row)[setting], value);
          const [{ call_window: window }] = (await db.execute(sql`SELECT call_window FROM campaigns WHERE id = ${id(1)}`)) as unknown as { call_window: Row }[];
          assert.ok(window.brake && window.pausedBecause === "offer_changed" && window.app === "call-centres", "the other keys stay");
        } else {
          assert.deepEqual(got, refused(refusal, 409), `${status}: ${setting}`);
          // Along with one that may change: neither is.
          assert.deepEqual(await change({ [setting]: value, name: "Encore" }), refused(refusal, 409));
          assert.equal(await kit.storedRow(id(1)), before);
        }
      }
    }
    // Stored with no hours left, a finished campaign is still renamed; others are asked for some.
    await db.execute(sql`UPDATE campaigns SET call_window = jsonb_set(call_window, '{hours}', '{"days":[],"windows":[]}') WHERE id = ${id(1)}`);
    const empty = { ...HOURS, days: [], windows: [] };
    assert.equal((await change({ name: "Sans heures", callingHours: empty })).status, 200);
    await db.execute(sql`UPDATE campaigns SET status = 'paused' WHERE id = ${id(1)}`);
    assert.deepEqual(await change({ callingHours: empty }), refused("invalid_campaign", 400));
    // More tries than the most there can be now: read as the most, and left as they are.
    await db.execute(sql`UPDATE campaigns SET retry_rules = jsonb_set(retry_rules, '{maxAttempts}', '5') WHERE id = ${id(1)}`);
    assert.equal(((await change({ tries: 4 })).json.campaign as Row).tries, 4);
    assert.equal((await db.execute(sql`SELECT retry_rules ->> 'maxAttempts' AS n FROM campaigns WHERE id = ${id(1)}`))[0].n, "5");
    console.log("ok: a change in each state, and what it leaves alone");
  }

  // ── 8. The actions ─────────────────────────────────────────────────────
  {
    const FROM = { start: "draft", resume: "paused", confirm: "running", pause: "running", finish: "paused" } as const;
    for (const state of ["draft", "running", "paused", "finished"] as const) {
      for (const [action, from] of Object.entries(FROM)) {
        await kit.wipe();
        // Nothing else is looked at: no agent, and paused from the dashboard.
        await kit.setAgent(ONE, null);
        await kit.plant(ONE, mock(1, { state }), { window: { brake: { by: RECEPTION, at: "2026-12-03T09:00:00.000Z" } } });
        const before = await kit.storedRow(id(1));
        const got = await post(`campaigns/${id(1)}/state`, { action });
        if ((action === "pause" || action === "finish") && state === from) {
          assert.deepEqual([got.status, (got.json.campaign as Row).state], [200, action === "pause" ? "paused" : "finished"]);
          continue;
        }
        assert.deepEqual(got, refused(state === from ? "activation_needed" : "invalid_transition", 409), `${action} from ${state}`);
        assert.equal(await kit.storedRow(id(1)), before);
      }
    }
    for (const action of [undefined, null, "", "START", "lift", "toString", ["start"]]) assert.deepEqual(await post(`campaigns/${id(1)}/state`, { action }), refused("invalid_request", 400));
    console.log("ok: each action from each state");

    // Ended by its owner, whatever was kept beside its hours.
    await kit.wipe();
    await db.execute(sql`DELETE FROM events`);
    const kept = { pausedBecause: "account_stopped", wrongTexts: ["x"], slowChecks: [["y", 1, true]] };
    await kit.plant(ONE, mock(1, { state: "paused", startedAt: "2026-11-03T10:00:00.000Z" }), { window: kept });
    const [before] = await db.execute(sql`SELECT * FROM campaigns WHERE id = ${id(1)}`);
    // Several at once: it ends once.
    const answers = await Promise.all(Array.from({ length: 4 }, () => post(`campaigns/${id(1)}/state`, { action: "finish" })));
    assert.deepEqual(answers.map((a) => a.status).sort(), [200, 409, 409, 409]);
    for (const a of answers) if (a.status === 409) assert.deepEqual(a, refused("invalid_transition", 409));
    const [after] = await db.execute(sql`SELECT * FROM campaigns WHERE id = ${id(1)}`);
    const ended = answers.find((a) => a.status === 200)!.json.campaign as Row;
    assert.deepEqual([ended.state, ended.endedBecause, ended.pausedBecause, ended.finishedAt], ["finished", "owner", null, new Date(String(after.completed_at)).toISOString()]);
    assert.ok(Math.abs(Date.now() - Date.parse(String(ended.finishedAt))) < 60_000);
    assert.deepEqual(after, { ...before, status: "completed", completed_at: after.completed_at, updated_at: after.updated_at, call_window: { ...(before.call_window as Row), endedBecause: "owner" } });
    assert.deepEqual((await db.execute(sql`SELECT event, metadata FROM events WHERE event LIKE 'campaign_%'`)).map((e) => [e.event, e.metadata]), [
      ["campaign_complete", { campaignId: id(1), action: "complete", status: "completed" }],
    ]);
    // Renamed, it stays so; one that ended by itself has no reason.
    assert.equal(((await post(`campaigns/${id(1)}`, { campaign: { ...settings, captureFields: [], name: "Autre" } })).json.campaign as Row).endedBecause, "owner");
    await kit.plant(ONE, mock(2, { state: "finished" }));
    assert.equal((await one(2)).endedBecause, null);
    console.log("ok: a paused campaign ended by its owner");

    // Ended during a call: it ends as any other, and the campaign stays ended.
    await kit.wipe();
    await kit.plant(ONE, mock(1, { state: "paused", progress: { ...NONE, callableTotal: 2, called: 1, remaining: 1, inCall: 1 } }));
    const during = (await post(`campaigns/${id(1)}/state`, { action: "finish" })).json.campaign as Row;
    assert.deepEqual(during.progress, { callableTotal: 2, called: 1, done: 0, remaining: 1, held: 0, inCall: 1 });
    const [{ id: called }] = (await db.execute(sql`SELECT id FROM campaign_contacts WHERE status = 'calling'`)) as unknown as { id: string }[];
    await tell(called, "no_answer");
    const over = await one(1);
    assert.deepEqual([over.state, over.endedBecause, over.finishedAt, over.progress], ["finished", "owner", during.finishedAt, { callableTotal: 2, called: 1, done: 0, remaining: 2, held: 0, inCall: 0 }]);
  }

  // A page's campaigns are the only list of ids there is.
  assert.ok(kit.values.queries > 1_000);
  assert.ok(kit.values.most >= 200 && kit.values.most < 250, `${kit.values.most} values`);
  console.log(`ok: ${kit.values.queries} queries, none with an undefined value, ${kit.values.most} values at most in one`);
  assert.deepEqual(ambient.reads, [], "the browser session and the ambient headers are not read");
  console.log("ALL CALL-CENTRES CAMPAIGNS DB TESTS PASSED");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
