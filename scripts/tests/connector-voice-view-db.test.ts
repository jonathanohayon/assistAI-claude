// The « Voix et style » read (lib/voice/connector-voice-view.ts) on REAL rows,
// against a THROWAWAY Postgres, with its default deps (the real connector and
// account readers, the real engine decision and language table):
//   1. a live connector of the account → a view, a switched-off
//      (enabled = false) one included; deleted / another account's /
//      unknown → null;
//   2. the engine: the account's (NULL = OpenAI → speed only for a tenant;
//      Grok → no control), a connector pinned to its own engine;
//   3. ifMatch: unchanged by a name / number edit, changed by a voice edit,
//      NULL voice_config → the constant.
// Plain `npm test` skips it. Run it with:  bash scripts/connector-voice-view-db.sh
// Only a 127.0.0.1/localhost URL; mock data only.

import assert from "node:assert/strict";

const url = process.env.CONNECTOR_VOICE_VIEW_DB_TEST_URL;
if (!url) {
  console.log("skip: connector voice view DB part (no CONNECTOR_VOICE_VIEW_DB_TEST_URL — see scripts/connector-voice-view-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
process.env.DATABASE_URL = url;

// Nothing leaves the process.
globalThis.fetch = (async () => {
  throw new Error("test: no network");
}) as typeof fetch;

const A = "00000000-0000-0000-0000-00000000000a";
const B = "00000000-0000-0000-0000-00000000000b";
const C_OWN = "00000000-0000-4000-8000-0000000c0001";
const C_NULL = "00000000-0000-4000-8000-0000000c0002";
const C_PINNED = "00000000-0000-4000-8000-0000000c0003";
const C_DELETED = "00000000-0000-4000-8000-0000000c0004";
const C_B = "00000000-0000-4000-8000-0000000c0005";
const C_UNKNOWN = "00000000-0000-4000-8000-0000000c00ff";
const C_OFF = "00000000-0000-4000-8000-0000000c0006";

async function main() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { DEFAULT_VOICE } = await import("../../lib/voice/contract");
  const { choiceEngineDeps } = await import("../../lib/voice/choice-load");
  const { loadConnectorVoiceView, NULL_VOICE_CONFIG_IF_MATCH } = await import("../../lib/voice/connector-voice-view");
  // The decision's fail-open alert is never sent from a test.
  choiceEngineDeps.alert = async () => true;

  const voice = (patch: Record<string, unknown> = {}) => JSON.stringify({ ...DEFAULT_VOICE, ...patch });
  await db.execute(sql`UPDATE agent_configs SET realtime_provider = NULL, primary_language = 'fr' WHERE user_id IN (${A}, ${B})`);
  await db.execute(sql`INSERT INTO connectors (id, user_id, name, url, mode, voice_config, deleted_at) VALUES
    (${C_OWN}, ${A}, 'Mock bot', 'https://agent.example.com/hook', 'voice', ${voice()}::jsonb, NULL),
    (${C_NULL}, ${A}, 'Mock bot 2', 'https://agent.example.com/hook', 'voice', NULL, NULL),
    (${C_PINNED}, ${A}, 'Mock pinned', 'https://agent.example.com/hook', 'voice', ${voice({ engine: "gemini" })}::jsonb, NULL),
    (${C_DELETED}, ${A}, 'Mock gone', 'https://agent.example.com/hook', 'voice', ${voice()}::jsonb, now()),
    (${C_B}, ${B}, 'Mock theirs', 'https://agent.example.com/hook', 'voice', ${voice()}::jsonb, NULL)`);
  // Switched off by its owner (enabled = false), NOT deleted.
  await db.execute(sql`INSERT INTO connectors (id, user_id, name, url, mode, voice_config, enabled) VALUES
    (${C_OFF}, ${A}, 'Mock off', 'https://agent.example.com/hook', 'voice', ${voice({ style: "calm" })}::jsonb, false)`);

  // ── 1. Live rows only ─────────────────────────────────────────────────
  const own = await loadConnectorVoiceView(A, C_OWN, "tenant");
  assert.ok(own, "a live connector of the account");
  assert.equal(await loadConnectorVoiceView(A, C_DELETED, "tenant"), null, "deleted");
  assert.equal(await loadConnectorVoiceView(A, C_B, "tenant"), null, "another account's");
  assert.equal(await loadConnectorVoiceView(B, C_OWN, "admin"), null, "the id of another account");
  assert.equal(await loadConnectorVoiceView(A, C_UNKNOWN, "tenant"), null, "unknown");
  assert.equal(await loadConnectorVoiceView(A, "not-a-uuid", "tenant"), null, "malformed");
  // A switched-off, non-deleted agent → a FULL view (tenant and admin).
  for (const viewer of ["tenant", "admin"] as const) {
    const off = await loadConnectorVoiceView(A, C_OFF, viewer);
    assert.ok(off, `${viewer}: a switched-off agent still has a view`);
    assert.equal(off.engine, "openai");
    assert.equal(off.profile?.voiceId, "marin");
    assert.deepEqual(off.display.controls.map((c) => c.key), viewer === "tenant" ? ["speed"] : ["speed", "warmth", "emotion"]);
    assert.ok(off.display.controls.every((c) => c.fromPreset), "its calm preset shows");
    assert.deepEqual(off.display.languages.map((l) => l.code), ["fr", "en", "he"]);
  }
  console.log("ok: 1. live rows only; a switched-off agent → a full view");

  // ── 2. The engine ─────────────────────────────────────────────────────
  assert.equal(own.engine, "openai", "NULL provider = OpenAI");
  assert.deepEqual(own.display.controls.map((c) => c.key), ["speed"]);
  assert.deepEqual(own.display.languages.map((l) => l.code), ["fr", "en", "he"]);
  assert.equal((await loadConnectorVoiceView(A, C_PINNED, "tenant"))?.engine, "gemini", "a pinned connector: its engine");
  await db.execute(sql`UPDATE agent_configs SET realtime_provider = 'xai' WHERE user_id = ${A}`);
  for (const id of [C_OWN, C_NULL]) {
    const v = await loadConnectorVoiceView(A, id, "tenant");
    assert.equal(v?.engine, "xai", `${id}: the account's Grok`);
    // Voice v2 (tamara-voice 0.6.0, VP): the speed control on Grok; warmth / emotion stay hidden to a tenant.
    assert.deepEqual(v?.display.controls.map((c) => c.key), ["speed"], `${id}: a tenant on Grok sees the speed control only`);
    const adm = await loadConnectorVoiceView(A, id, "admin");
    assert.deepEqual(adm?.display.controls.map((c) => [c.key, c.inTest]), [["speed", false], ["warmth", true], ["emotion", true]]);
  }
  console.log("ok: 2. engine from the real rows");

  // ── 3. ifMatch ────────────────────────────────────────────────────────
  const before = (await loadConnectorVoiceView(A, C_OWN, "tenant"))!.ifMatch;
  await db.execute(sql`UPDATE connectors SET name = 'Mock renamed', url = 'https://agent.example.com/other', updated_at = now() WHERE id = ${C_OWN}`);
  assert.equal((await loadConnectorVoiceView(A, C_OWN, "tenant"))!.ifMatch, before, "name / url edit: unchanged");
  const num = await db.execute(sql`UPDATE connectors SET phone_number_id = (SELECT id FROM phone_numbers WHERE user_id = ${A} LIMIT 1) WHERE id = ${C_OWN} RETURNING phone_number_id`);
  assert.ok((num as unknown as { rows?: unknown[] }).rows?.length ?? (num as unknown as unknown[]).length, "a number attached");
  assert.equal((await loadConnectorVoiceView(A, C_OWN, "tenant"))!.ifMatch, before, "number edit: unchanged");
  await db.execute(sql`UPDATE connectors SET voice_config = ${voice({ voiceId: "cedar" })}::jsonb WHERE id = ${C_OWN}`);
  assert.notEqual((await loadConnectorVoiceView(A, C_OWN, "tenant"))!.ifMatch, before, "voice edit: changed");
  assert.equal((await loadConnectorVoiceView(A, C_NULL, "tenant"))!.ifMatch, NULL_VOICE_CONFIG_IF_MATCH, "NULL → the constant");
  console.log("ok: 3. ifMatch on real rows");

  console.log("ALL CONNECTOR-VOICE-VIEW DB TESTS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
