// The owner's site, read with the campaign: the calls of the accounts the
// call-centres app has nothing to do with stay as they were, through the REAL
// routes against a THROWAWAY Postgres. The dial is a double: it records.
//   1. a call's config: the same bytes at once while the owner's row is in use;
//      the campaign's query failing, the route fails with it;
//   2. a test call: as many queries as before; the campaign's query failing,
//      nothing is written nor dialled, for the app's accounts either.
// OWNER_SITE_RECORD=<file> (absolute) also writes the answers and the queries,
// to compare two versions of the code.
// Run with:  bash scripts/campaign-owner-site-db.sh
// Skipped in a plain `npm test`. Mock data only (example.test, +1555 numbers).

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";

const url = process.env.CAMPAIGN_OWNER_SITE_DB_URL;
if (!url) {
  console.log("SKIPPED campaign-owner-site-db (run bash scripts/campaign-owner-site-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (!(globalThis as { __lockOrderHooks?: boolean }).__lockOrderHooks) throw new Error("module hooks missing: run through scripts/campaign-owner-site-db.sh");
process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "mock-secret";
globalThis.fetch = (async () => {
  throw new Error("network is disabled in this test");
}) as typeof fetch;

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ADMIN = id(0xad);
const g = globalThis as { __delacctSession?: unknown; __campgateDials?: unknown[] };
/** The queries of a reception account's test call before the site was read with the campaign. */
const TEST_CALL_QUERIES = 15;

async function main() {
  const { NextRequest } = await import("next/server");
  const { default: postgres } = await import("postgres");
  const { db } = await import("../../lib/db");
  const config = await import("../../app/api/agent/campaign-config/route");
  const session = await import("../../app/api/agent/session-config/route");
  const testCall = await import("../../app/api/dashboard/campaigns/[id]/test-call/route");
  /** The test's own connections. */
  const own = postgres(url!, { max: 2, prepare: false });

  // Every query the site sends, by its one way to the driver.
  let sent: string[] = [];
  type Client = { unsafe: (text: string, ...rest: unknown[]) => unknown; begin: (...a: unknown[]) => unknown };
  const listen = (client: Client) => {
    const { unsafe } = client;
    client.unsafe = (text, ...rest) => {
      sent.push(text);
      return unsafe(text, ...rest);
    };
  };
  const client = (db as unknown as { session: { client: Client } }).session.client;
  listen(client);
  const { begin } = client;
  client.begin = (...a) => {
    const work = a.pop() as (tx: Client) => unknown;
    return begin(...a, (tx: Client) => {
      listen(tx);
      return work(tx);
    });
  };

  await own`INSERT INTO users (id, email, password_hash, role, email_verified) VALUES (${ADMIN}, 'admin@example.test', 'x', 'admin', true)`;
  g.__delacctSession = { user: { id: ADMIN } };
  const accounts = [];
  for (const [i, site] of ["reception", "vox", "leads"].entries()) {
    const [uid, agent, c, contact] = [1, 2, 3, 4].map((n) => id((i + 1) * 0x10 + n)) as [string, string, string, string];
    await own`INSERT INTO users (id, email, password_hash, subscription_plan, subscription_status, email_verified, locale, site)
      VALUES (${uid}, ${`${site}@example.test`}, 'x', 'premium', 'active', true, 'fr', ${site})`;
    await own`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${uid}, ${`+1555010010${i}`})`;
    await own`INSERT INTO outbound_agents (id, user_id, name) VALUES (${agent}, ${uid}, 'Mock')`;
    await own`INSERT INTO campaigns (id, user_id, name, status, agent_id, objective) VALUES (${c}, ${uid}, 'Mock', 'running', ${agent}, 'Mock objective')`;
    await own`INSERT INTO campaign_contacts (id, campaign_id, user_id, phone_number, status) VALUES (${contact}, ${c}, ${uid}, '+15550100001', 'calling')`;
    accounts.push({ site, uid, c, contact });
  }
  const [reception, , leads] = accounts as [(typeof accounts)[0], (typeof accounts)[0], (typeof accounts)[0]];
  const later = (ms: number) => new Promise<"waits">((r) => setTimeout(() => r("waits"), ms));
  /** While another transaction has the owner's row. */
  const inUse = <T>(uid: string, work: () => Promise<T>) =>
    own.begin(async (tx) => {
      await tx`SELECT 1 FROM users WHERE id = ${uid} FOR UPDATE`;
      return work();
    }) as Promise<T>;
  const unread = async <T>(work: () => Promise<T>) => {
    await own`ALTER TABLE campaigns RENAME COLUMN objective TO objective_away`;
    try {
      return await work();
    } finally {
      await own`ALTER TABLE campaigns RENAME COLUMN objective_away TO objective`;
    }
  };

  // ── 1. A call's config ────────────────────────────────────────────────
  const served: Record<string, unknown> = {};
  for (const { site, uid, c, contact } of accounts.slice(0, 2)) {
    for (const [route, GET, origin] of [["campaign-config", config.GET, ""], ["session-config", session.GET, "origin=campaign&"]] as const) {
      const ask = async () => {
        const res = await GET(new NextRequest(`http://localhost/x?${origin}campaignId=${c}&contactId=${contact}`, { headers: { "x-internal-secret": "mock-secret" } }));
        return [res.status, (await res.text()).replace(/"updatedAt":"[^"]+"/g, '"updatedAt":"*"')] as const;
      };
      const what = `${site}, ${route}`;
      const usual = await ask();
      assert.equal(usual[0], 200, what);
      assert.deepEqual(await inUse(uid, () => Promise.race([ask(), later(3_000)])), usual, `${what}: the owner's row in use`);
      await unread(() => assert.rejects(ask, /Failed query: select/, `${what}: the campaign can't be read`));
      served[what] = usual;
    }
  }
  console.log("ok: 1. a call's config: the same bytes while the owner's row is in use; no answer of its own when the campaign can't be read");

  // ── 2. A test call ────────────────────────────────────────────────────
  const place = async ({ uid, c }: { uid: string; c: string }) => {
    g.__campgateDials = [];
    const res = await testCall.POST(
      new NextRequest(`http://localhost/x?asUserId=${uid}`, { method: "POST", body: JSON.stringify({ phoneNumber: "+15550100009" }), headers: { "content-type": "application/json" } }),
      { params: Promise.resolve({ id: c }) },
    );
    return [res.status, ((await res.json()) as { error?: string }).error, g.__campgateDials.length];
  };
  const PLACED = [200, undefined, 1];
  const contacts = async () => (await own`SELECT 1 FROM campaign_contacts`).length;
  assert.deepEqual(await place(reception), PLACED);
  sent = [];
  assert.deepEqual(await place(reception), PLACED);
  const queries = sent;
  if (process.env.OWNER_SITE_RECORD) writeFileSync(process.env.OWNER_SITE_RECORD, JSON.stringify({ served, queries }, null, 1));
  assert.equal(queries.length, TEST_CALL_QUERIES, queries.join("\n"));

  const before = await contacts();
  for (const account of [reception, leads]) {
    await unread(() => assert.rejects(place(account), /Failed query: select/, account.site));
    assert.deepEqual([g.__campgateDials!.length, await contacts()], [0, before], account.site);
  }
  console.log("ok: 2. a test call: as many queries; nothing without the campaign and its owner's site");
  console.log("ALL CAMPAIGN OWNER SITE DB TESTS PASSED");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
