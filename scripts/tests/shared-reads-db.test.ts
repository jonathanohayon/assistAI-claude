// The shared reads that may be given a connection (getSetting,
// getCampaignGoalFramings, accountSheetForOutbound), against a THROWAWAY
// Postgres.
//   1. called without one, as reception, vox and the dashboard do: their
//      answers, read on the site's own connections;
//   2. given one: they read on it, and only on it.
// SHARED_READS_RECORD=<file> (absolute) also writes the answers of part 1, to
// compare two versions of the code.
// Run with:  bash scripts/shared-reads-db.sh
// Skipped in a plain `npm test`. Mock data only (example.test).

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";

const url = process.env.SHARED_READS_DB_URL;
if (!url) {
  console.log("SKIPPED shared-reads-db (run bash scripts/shared-reads-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (!(globalThis as { __lockOrderHooks?: boolean }).__lockOrderHooks) throw new Error("module hooks missing: run through scripts/shared-reads-db.sh");
process.env.DATABASE_URL = url;
globalThis.fetch = (async () => {
  throw new Error("network is disabled in this test");
}) as typeof fetch;

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const RECEPTION = id(1);
const VOX = id(2);
const ADMIN = id(3);

async function main() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { getSetting, getCampaignGoalFramings, setCampaignGoalFramings, setSetting, SETTING_KEYS } = await import("../../lib/settings");
  const { accountSheetForOutbound } = await import("../../lib/knowledge/outbound-sheet-load");
  const { loadOutboundTestInstructionsInput } = await import("../../lib/agent/session-instructions-load");
  const { DEFAULT_GOAL_FRAMINGS } = await import("../../lib/campaigns/prompt");
  const framingsRoute = await import("../../app/api/admin/campaign-framings/route");
  const KEY = SETTING_KEYS.CAMPAIGN_GOAL_FRAMINGS;

  for (const [uid, site, role] of [[RECEPTION, "reception", "user"], [VOX, "vox", "user"], [ADMIN, "reception", "admin"]] as const) {
    await db.execute(sql`INSERT INTO users (id, email, password_hash, subscription_plan, subscription_status, email_verified, locale, site, role)
      VALUES (${uid}, ${`${site}-${role}@example.test`}, 'x', 'premium', 'active', true, 'fr', ${site}, ${role})`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, business)
      VALUES (${uid}, '', '', jsonb_build_object('identity', jsonb_build_object('name', ${`Mock ${site}`}::text)))`);
  }
  for (const [n, uid] of [[0x11, RECEPTION], [0x12, VOX]] as const) await db.execute(sql`INSERT INTO outbound_agents (id, user_id, name) VALUES (${id(n)}, ${uid}, 'Mock')`);
  (globalThis as { __delacctSession?: unknown }).__delacctSession = { user: { id: ADMIN, role: "admin" } };

  // ── 1. Without a connection ───────────────────────────────────────────
  const answers = async () => ({
    settings: await Promise.all(["mock_setting", "mock_absent", KEY].map((key) => getSetting(key))),
    framings: await getCampaignGoalFramings(),
    sheets: await Promise.all([RECEPTION, VOX, id(9), "", null, undefined].map((uid) => accountSheetForOutbound(uid))),
    reception: await loadOutboundTestInstructionsInput(id(0x11), RECEPTION),
    vox: await loadOutboundTestInstructionsInput(id(0x12), VOX),
    dashboard: await framingsRoute.GET().then(async (r) => [r.status, await r.json()]),
  });
  const names = (a: Awaited<ReturnType<typeof answers>>) => a.sheets.map((sheet) => sheet?.identity.name ?? null);

  delete process.env.OUTBOUND_COMPANY_SHEET;
  const nothing = await answers();
  assert.deepEqual([nothing.settings, nothing.framings], [[null, null, null], DEFAULT_GOAL_FRAMINGS]);
  assert.deepEqual(names(nothing), Array(6).fill(null), "the sheet is off");

  await setSetting("mock_setting", "stored");
  await setCampaignGoalFramings({ sales: "Mock framing" });
  process.env.OUTBOUND_COMPANY_SHEET = "all";
  const stored = await answers();
  const framings = { ...DEFAULT_GOAL_FRAMINGS, sales: "Mock framing" };
  assert.deepEqual([stored.settings.slice(0, 2), stored.framings], [["stored", null], framings]);
  assert.deepEqual(stored.dashboard, [200, { framings, defaults: DEFAULT_GOAL_FRAMINGS }]);
  assert.deepEqual(names(stored), ["Mock reception", "Mock vox", null, null, null, null]);
  assert.ok(stored.reception?.knowledge.includes("Mock reception") && stored.vox?.knowledge.includes("Mock vox"));
  assert.deepEqual([stored.reception?.input.framings, stored.vox?.input.framings], [framings, framings]);

  process.env.OUTBOUND_COMPANY_SHEET = VOX;
  await setSetting(KEY, "{");
  const unreadable = await answers();
  assert.deepEqual([names(unreadable), unreadable.framings], [[null, "Mock vox", null, null, null, null], DEFAULT_GOAL_FRAMINGS]);
  if (process.env.SHARED_READS_RECORD) writeFileSync(process.env.SHARED_READS_RECORD, JSON.stringify({ nothing, stored, unreadable }, null, 1));

  // Read by the site's own client, and no other.
  let sent = 0;
  const client = (db as unknown as { session: { client: { unsafe: (...a: unknown[]) => unknown } } }).session.client;
  const { unsafe } = client;
  client.unsafe = (...a) => {
    sent++;
    return unsafe(...a);
  };
  for (const read of [() => getSetting("mock_setting"), () => getCampaignGoalFramings(), () => accountSheetForOutbound(VOX)]) {
    sent = 0;
    await read();
    assert.equal(sent, 1, String(read));
  }
  console.log("ok: 1. without a connection: the answers of reception, vox and the dashboard, on the site's own connections");

  // ── 2. Given one ──────────────────────────────────────────────────────
  await db.transaction(async (tx) => {
    // Seen by this transaction alone.
    await tx.execute(sql`UPDATE app_settings SET value = 'inside' WHERE key = 'mock_setting'`);
    await tx.execute(sql`UPDATE app_settings SET value = '{"sales":"Inside"}' WHERE key = ${KEY}`);
    await tx.execute(sql`UPDATE agent_configs SET business = '{"identity":{"name":"Inside"}}'::jsonb WHERE user_id = ${VOX}`);
    const read = async (on?: typeof tx) => [await getSetting("mock_setting", on), (await getCampaignGoalFramings(on)).sales, (await accountSheetForOutbound(VOX, on))?.identity.name];
    sent = 0;
    assert.deepEqual([await read(tx), sent], [["inside", "Inside", "Inside"], 0]);
    assert.deepEqual(await read(), ["stored", DEFAULT_GOAL_FRAMINGS.sales, "Mock vox"]);
  });
  console.log("ok: 2. given a connection: they read on it");
  console.log("ALL SHARED READS DB TESTS PASSED");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
