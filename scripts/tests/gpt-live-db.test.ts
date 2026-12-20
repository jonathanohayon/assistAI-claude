// #671 OpenAI GPT-Live against a THROWAWAY Postgres (the mission seed),
// through the real code:
//   1. switching an account (C: OpenAI, en) TO GPT-Live via the admin route
//      (after a neutral first save: main fills a NULL voice / persona contract
//      on any first save, #666):
//      its inbound payload differs from its OpenAI payload by ONE leaf,
//      realtimeProvider "openai" → "openai_live"; every stored voice byte is
//      unchanged; switching BACK leaves the row and the payload byte-identical
//      to before (presence: a switch to Grok does change the payload);
//   2. a tenant's voice save on a GPT-Live account keeps GPT-Live; an admin
//      who picks an engine in the voice block leaves it;
//   3. Hebrew: the admin save setting GPT-Live on a Hebrew account (B) → 409
//      engine_language_unsupported, nothing written; a TENANT who moves a
//      GPT-Live account to Hebrew is not refused, and its calls are served on
//      OpenAI (the call-time fallback);
//   4. the product override can't be GPT-Live (400), nothing written;
//   5. the admin engine route's `gptLive` state (on, servable, reason, cost);
//   6. Finance prices a GPT-Live usage row at the worker's own cost.
// The session is a test double (scripts/tests/fixtures/campaigns-plan-gate/hooks.mjs).
// Plain `npm test` skips it. Run it with:  bash scripts/gpt-live-db.sh
// Only a 127.0.0.1/localhost URL is accepted; mock data only (example.test).

import assert from "node:assert/strict";

const url = process.env.GPT_LIVE_DB_TEST_URL;
if (!url) {
  console.log("skip: GPT-Live DB part (no GPT_LIVE_DB_TEST_URL — see scripts/gpt-live-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|ADMIN_ALERT/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
if (!(globalThis as { __campgateHooks?: boolean }).__campgateHooks) throw new Error("module hooks missing: run through scripts/gpt-live-db.sh");
process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "mock-internal-secret";
// GPT-Live is served only with the site switch on (lib/gpt-live-switch.ts): on for this suite;
// section 1 also proves the switch OFF (unset) serves the OpenAI payload byte for byte.
process.env.GPT_LIVE_SERVED = "on";

const g = globalThis as { __campgateSession?: { user: { id: string } } | null };
const sid = (s: string) => `00000000-0000-0000-0000-${s.padStart(12, "0")}`; // the seed's ids
const ADMIN = "00000000-0000-4000-8000-0000000000ad";
const B = sid("b"); // OpenAI, he
const C = sid("c"); // OpenAI, en

let groups = 0;
const ok = (m: string) => {
  groups++;
  console.log(`  ok - ${m}`);
};

/** The leaves that differ between two JSON values: [path, a, b]. */
function leafDiff(a: unknown, b: unknown, path = ""): Array<[string, unknown, unknown]> {
  if (a && b && typeof a === "object" && typeof b === "object" && Array.isArray(a) === Array.isArray(b)) {
    const keys = new Set([...Object.keys(a as object), ...Object.keys(b as object)]);
    return [...keys].flatMap((k) => leafDiff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`));
  }
  return JSON.stringify(a) === JSON.stringify(b) ? [] : [[path, a, b]];
}

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { buildInboundConfig, LIVE_INBOUND_EFFECTS } = await import("../../lib/agent/session-config/inbound");
  const dashRoute = await import("../../app/api/dashboard/config/route");
  const adminRoute = await import("../../app/api/admin/configs/[userId]/route");
  const catalogueRoute = await import("../../app/api/admin/product-catalogue/route");
  const engineRoute = await import("../../app/api/admin/users/[userId]/engine/route");
  const financeRoute = await import("../../app/api/admin/finance-stats/route");

  const mask = (t: string) => t.replace(/"updatedAt":"[^"]+"/g, '"updatedAt":"*"');
  const inbound = async (userId: string) => mask(await (await buildInboundConfig(new URLSearchParams(`userId=${userId}`), { ...LIVE_INBOUND_EFFECTS })).text());
  type Res = { status: number; body: Record<string, unknown> };
  const adm = async (userId: string, body: unknown): Promise<Res> => {
    g.__campgateSession = { user: { id: ADMIN } };
    const res = await adminRoute.PUT(new NextRequest(`http://localhost/api/admin/configs/${userId}`, { method: "PUT", body: JSON.stringify(body), headers: { "content-type": "application/json" } }), { params: Promise.resolve({ userId }) });
    return { status: res.status, body: await res.json() };
  };
  const dash = async (as: string, body: unknown): Promise<Res> => {
    g.__campgateSession = { user: { id: as } };
    const res = await dashRoute.PUT(new NextRequest("http://localhost/api/dashboard/config", { method: "PUT", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
    return { status: res.status, body: await res.json() };
  };
  // The stored row, every column but the update stamp.
  const rowOf = async (userId: string) => {
    const [r] = (await db.execute(sql`SELECT to_jsonb(a) - 'updated_at' AS j FROM agent_configs a WHERE user_id = ${userId}`)) as unknown as Array<{ j: Record<string, unknown> }>;
    return r!.j;
  };
  const rp = async (userId: string) => (await rowOf(userId))["realtime_provider"] ?? null;

  await db.execute(sql`DELETE FROM users WHERE email LIKE '%@gptlive.example.test'`);
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified) VALUES (${ADMIN}, 'admin@gptlive.example.test', 'x', 'admin', true)`);
  await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, primary_language) VALUES (${ADMIN}, 'Mock.', '', 'fr')`);
  // Declared test data: the seed's accounts verified (the verified gate is another suite's subject).
  await db.execute(sql`UPDATE users SET email_verified = true WHERE email LIKE '%@example.test'`);

  // ── 1. To GPT-Live and back ────────────────────────────────────────────
  // Main's write-alongside (#666): the FIRST admin save of any field fills a NULL voice_config /
  // persona_config from the columns. A neutral save first (OpenAI → OpenAI), so the comparison
  // below sees only what the switch itself writes.
  const pristine = await rowOf(C);
  assert.equal(pristine["realtime_provider"] ?? null, null, "C starts on OpenAI's default");
  assert.equal((await adm(C, { realtimeProvider: "openai" })).status, 200);
  const rowBefore = await rowOf(C);
  assert.deepEqual(
    leafDiff(pristine, rowBefore).filter(([k]) => !k.startsWith(".voice_config") && !k.startsWith(".persona_config")),
    [],
    "the neutral save writes only the documented contract fill",
  );
  const payloadBefore = await inbound(C);
  const on = await adm(C, { realtimeProvider: "openai_live" });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  const rowLive = await rowOf(C);
  assert.deepEqual(leafDiff(rowBefore, rowLive), [[".realtime_provider", null, "openai_live"]], "only the engine column is written");
  const payloadLive = await inbound(C);
  // Voice v2: the prompt's language rule names the SERVED engine's languages, so GPT-Live (fr / en) also
  // changes the rule's list (C speaks en: the call's language first): exactly « anglais, français, hébreu » →
  // « anglais, français », nothing else.
  const LIST_RE = /seulement vers : ([^.]+)\./;
  const pb = JSON.parse(payloadBefore) as Record<string, unknown>;
  const pl = JSON.parse(payloadLive) as Record<string, unknown>;
  assert.deepEqual([LIST_RE.exec(pb.instructions as string)?.[1], LIST_RE.exec(pl.instructions as string)?.[1]], ["anglais, français, hébreu", "anglais, français"], "the rule's list: OpenAI's → GPT-Live's");
  assert.deepEqual(
    leafDiff(pb, { ...pl, instructions: (pl.instructions as string).replace(LIST_RE, "seulement vers : anglais, français, hébreu.") }),
    [[".realtimeProvider", "openai", "openai_live"]],
    "the payload: ONE leaf (+ the rule's list, above)",
  );
  // The site switch OFF (unset): the stored GPT-Live account gets the OpenAI payload, byte for byte.
  delete process.env.GPT_LIVE_SERVED;
  assert.equal(await inbound(C), payloadBefore, "switch off: the OpenAI payload byte-identical");
  process.env.GPT_LIVE_SERVED = "on";
  assert.equal(await inbound(C), payloadLive, "switch back on: the GPT-Live payload");
  const off = await adm(C, { realtimeProvider: "openai" });
  assert.equal(off.status, 200);
  assert.deepEqual(await rowOf(C), rowBefore, "back: the row byte-identical");
  assert.equal(await inbound(C), payloadBefore, "back: the payload byte-identical");
  // Presence: a real engine switch changes the payload (the sensor works).
  assert.equal((await adm(C, { realtimeProvider: "xai" })).status, 200);
  assert.notEqual(await inbound(C), payloadBefore, "sensor: Grok changes the payload");
  await adm(C, { realtimeProvider: "openai" });
  ok("to GPT-Live: one column, one payload leaf; back: row + payload byte-identical (presence: Grok changes it)");

  // ── 2. The write guard ─────────────────────────────────────────────────
  assert.equal((await adm(C, { realtimeProvider: "openai_live" })).status, 200);
  const t = await dash(C, { voiceConfig: { pace: "fast" } });
  assert.equal(t.status, 200, JSON.stringify(t.body));
  assert.equal(await rp(C), "openai_live", "a tenant's voice save keeps GPT-Live");
  assert.equal(JSON.parse(await inbound(C)).realtimeProvider, "openai_live");
  const a = await adm(C, { voiceConfig: { engine: "xai" } });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(await rp(C), "xai", "an admin who picks an engine leaves GPT-Live");
  ok("write guard: a tenant voice save keeps GPT-Live (served); an admin engine pick leaves it");

  // ── 3. Hebrew ──────────────────────────────────────────────────────────
  const bBefore = await rowOf(B);
  const he = await adm(B, { realtimeProvider: "openai_live" });
  assert.deepEqual([he.status, he.body], [409, { error: "engine_language_unsupported", language: "he", engine: "openai_live", model: "gpt-live-1.1" }]);
  assert.deepEqual(await rowOf(B), bBefore, "nothing written");
  // A tenant moving a GPT-Live account to Hebrew: not refused; its calls run on OpenAI.
  await adm(C, { realtimeProvider: "openai" });
  assert.equal((await adm(C, { realtimeProvider: "openai_live" })).status, 200);
  const lang = await dash(C, { primaryLanguage: "he" });
  assert.equal(lang.status, 200, JSON.stringify(lang.body));
  assert.equal(await rp(C), "openai_live", "still stored");
  assert.equal(JSON.parse(await inbound(C)).realtimeProvider, "openai", "served on OpenAI (the call-time fallback)");
  await dash(C, { primaryLanguage: "en" });
  assert.equal(JSON.parse(await inbound(C)).realtimeProvider, "openai_live", "presence: back in English → GPT-Live");
  ok("Hebrew: the admin save → 409, nothing written; a tenant's move to Hebrew → served on OpenAI (presence: English → GPT-Live)");

  // ── 4. Never a product override ─────────────────────────────────────────
  g.__campgateSession = { user: { id: ADMIN } };
  const catBefore = await (await catalogueRoute.GET()).text();
  const put = await catalogueRoute.PUT(
    new NextRequest("http://localhost/api/admin/product-catalogue", {
      method: "PUT",
      body: JSON.stringify({ engineOverrides: { reception: { engine: "openai_live", model: null } } }),
      headers: { "content-type": "application/json" },
    }),
  );
  assert.equal(put.status, 400, await put.clone().text());
  assert.equal(await (await catalogueRoute.GET()).text(), catBefore, "nothing written");
  ok("product override: openai_live → 400, nothing written");

  // ── 5. The admin engine route's state ──────────────────────────────────
  const state = async (userId: string) => {
    g.__campgateSession = { user: { id: ADMIN } };
    const res = await engineRoute.GET(new Request(`http://localhost/api/admin/users/${userId}/engine`), { params: Promise.resolve({ userId }) });
    return ((await res.json()) as { gptLive: unknown }).gptLive;
  };
  const cost = { usdPerMinute: 0.05, source: "code", kind: "published" };
  assert.deepEqual(await state(C), { on: true, servable: true, cost });
  assert.deepEqual(await state(B), { on: false, servable: false, reason: "language", cost });
  await adm(C, { realtimeProvider: "openai" });
  assert.deepEqual(await state(C), { on: false, servable: true, cost });
  ok("engine route: gptLive { on, servable, reason, cost 0.05 published }");

  // ── 6. Finance ─────────────────────────────────────────────────────────
  const at = new Date(Date.now() - 86_400_000).toISOString();
  await db.execute(sql`INSERT INTO events (user_id, source, event, message, metadata, created_at)
    VALUES (${C}, 'agent', 'openai_usage', 'mock usage', ${JSON.stringify({ callId: "live-1", provider: "openai_live", model: "gpt-live-1.1", inputTokens: 900_000, outputTokens: 900_000, durationSeconds: 120, costUsd: 0.1 })}::jsonb, ${at})`);
  g.__campgateSession = { user: { id: ADMIN } };
  const from = new Date(Date.now() - 20 * 86_400_000).toISOString();
  const to = new Date(Date.now() + 86_400_000).toISOString();
  const fin = await financeRoute.GET(new NextRequest(`http://localhost/api/admin/finance-stats?granularity=month&from=${from}&to=${to}&userId=${C}`));
  const byEngine = ((await fin.json()) as { byEngine: Array<Record<string, unknown>> }).byEngine;
  const live = byEngine.find((e) => e.provider === "openai_live");
  assert.ok(live, JSON.stringify(byEngine));
  assert.equal(live.rateBasis, "worker-reported");
  assert.equal(live.costUsd, 0.1, "the worker's cost, never 1.8M tokens re-priced at OpenAI's rates");
  ok("Finance: a GPT-Live usage row at the worker's own cost (worker-reported)");

  console.log(`gpt-live-db: all assertions passed (${groups} groups)`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
