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
assert.equal(createHash("sha256").update(text).digest("hex"), "a76dadeffd30646a92ec65a209ad6f92cd3640c6fa587662b1edd916680136bb");
const SHARED = JSON.parse(text.toString("utf8")) as Shared;
assert.equal(SHARED.examples.length, 93);

const url = process.env.CALL_CENTRES_CAMPAIGNS_DB_URL;
if (!url) {
  console.log("skip: call-centres campaigns DB part (no CALL_CENTRES_CAMPAIGNS_DB_URL — see scripts/call-centres-campaigns-db.sh)");
  process.exit(0);
}
const ambient = mockEnv(url);

const HOURS = { timeZone: "Europe/Paris", days: [1, 2], windows: [{ startMinute: 600, endMinute: 780 }] };
/** Every one of them, with an address that names a campaign nobody has. */
const ROUTES = [["GET", "campaigns?limit=2"], ["GET", `campaigns/${id(1)}`], ["GET", `campaigns/${id(1)}/shared-contacts`]] as const;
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
  const { db, sql, call } = kit;
  const get = (path: string, account: string | null = ONE) => call("GET", path, account);
  const ids = async (path: string, account = ONE) => {
    const { status, json } = await get(path, account);
    assert.equal(status, 200, path);
    return { ids: (json.items as Row[]).map((c) => c.id), next: json.nextCursor, total: json.total };
  };
  const one = async (n: number) => (await get(`campaigns/${id(n)}`)).json.campaign as Row;

  // ── 1. The shared examples ─────────────────────────────────────────────
  console.log(`ok: ${await replay(kit, SHARED, (e) => e.request.method === "GET")} shared examples`);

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
      db.execute(sql`INSERT INTO campaign_contacts (campaign_id, user_id, phone_number, status, attempts, vars) VALUES (${id(1)}, ${ONE}, ${kit.newPhone()}, ${status}, ${attempts}, ${vars}::jsonb)`);
    for (const status of ["queued", "claimed", "calling", "completed", "failed", "no_answer", "voicemail", "busy"]) await add(status, status === "queued" ? 0 : 1);
    await add("queued", 1);
    await add("skipped", 0);
    await add("calling", 1, '{"__test":"true"}');
    assert.deepEqual((await one(1)).progress, { callableTotal: 10, called: 8, done: 6, remaining: 2, held: 0, inCall: 2 });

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
    assert.ok(!told.includes("brake") && !told.includes(RECEPTION), "who paused is not said");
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
