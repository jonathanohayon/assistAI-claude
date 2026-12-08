// The admin OpenAI options BEFORE (origin/main 4f59e38) and AFTER this change
// (VP 2026-12-08: "gpt-realtime-2" leaves every admin picker). The difference
// must be EXACTLY:
//   - the gpt-realtime-2 option removed;
//   - the default option present (model null = the latest offered), its fr
//     label read from messages/fr.json;
//   - every other option (2.1, gemini, xai) unchanged (id, provider, model,
//     label, status);
// the vox admin pairs pinned; and the admin raw model select still offers the
// models main offered (mini, 1.5, …), only the legacy default id filtered.
// OpenAI ids of the live pairs are read from the catalogue, never typed.
// Run with:  npx tsx scripts/tests/admin-openai-options.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..", "..");

// BEFORE: origin/main 4f59e38, lib/realtime-provider.ts:85-88, verbatim.
const BEFORE = [
  { id: "openai-2", label: "OpenAI gpt-realtime-2 (default)", realtimeProvider: null, model: "gpt-realtime-2", status: "default" },
  { id: "openai-2.1", label: "OpenAI gpt-realtime-2.1", realtimeProvider: null, model: "gpt-realtime-2.1", status: "available" },
  { id: "gemini", label: "Gemini 3.8 Live (experimental)", realtimeProvider: "gemini", model: undefined, status: "experimental" },
  { id: "xai", label: "Grok Voice 3.0 (no Hebrew)", realtimeProvider: "xai", model: undefined, status: "available" },
] as const;

// The models the raw select's catalogue lists (the live OpenAI /v1/models, mocked):
// main's fallback list (lib/realtime.ts REALTIME_MODELS, the same catalogue main used)
// plus what the live endpoint adds (the legacy id, the latest), plus a non-realtime id.
type Catalog = { models: Array<{ id: string; provider: string; live: boolean }> };

async function main() {
  // The live path of /api/realtime/catalog: a key set BEFORE the module loads, fetch mocked.
  process.env.REALTIME_API_KEY = "mock-key";
  const { offeredModels } = await import("tamara-voice/catalogue");
  const { REALTIME_MODELS } = await import("../../lib/realtime");
  const { ADMIN_ENGINE_OPTIONS, REALTIME_PROVIDER_MODEL } = await import("../../lib/realtime-provider");
  const { LEGACY_DEFAULT_OPENAI_MODEL } = await import("../../lib/openai-latest-model");
  const { adminEnginePairs } = await import("../../lib/voice/engine-choice");

  // ── 1. BEFORE → AFTER: exactly one removal, one addition ──────────────
  const AFTER = ADMIN_ENGINE_OPTIONS as ReadonlyArray<{ id: string; label: string; realtimeProvider: string | null; model: string | null | undefined; status: string }>;
  const beforeIds: string[] = BEFORE.map((o) => o.id);
  const afterIds = AFTER.map((o) => o.id);
  const removed = BEFORE.filter((o) => !afterIds.includes(o.id));
  const added = AFTER.filter((o) => !beforeIds.includes(o.id));
  assert.deepEqual(removed.map((o) => o.id), ["openai-2"], "removed: exactly the gpt-realtime-2 option");
  assert.equal(removed[0].model, LEGACY_DEFAULT_OPENAI_MODEL, "the removed option was the legacy default id");
  assert.deepEqual(added.map((o) => o.id), ["openai-default"], "added: exactly the default option");
  assert.deepEqual(
    { realtimeProvider: added[0].realtimeProvider, model: added[0].model, status: added[0].status },
    { realtimeProvider: null, model: null, status: "default" },
    "the default option: OpenAI, model null (the latest offered), status default",
  );
  const fr = JSON.parse(readFileSync(path.join(ROOT, "messages/fr.json"), "utf8")) as { AdminEngine: Record<string, string> };
  assert.equal(fr.AdminEngine.optionOpenaiDefault, "OpenAI (dernier modèle, par défaut)", "the fr label, read from messages");
  for (const b of BEFORE.filter((o) => afterIds.includes(o.id))) {
    const a = AFTER.find((o) => o.id === b.id)!;
    assert.deepEqual(
      { id: a.id, realtimeProvider: a.realtimeProvider, model: a.model, label: a.label, status: a.status },
      { id: b.id, realtimeProvider: b.realtimeProvider, model: b.model, label: b.label, status: b.status },
      `${b.id}: unchanged`,
    );
  }
  assert.deepEqual(afterIds, ["openai-default", "openai-2.1", "gemini", "xai"], "the order: the default first, as before");
  console.log("ok: 1. admin options: openai-2 removed, openai-default added (fr label from messages), 2.1 / gemini / xai unchanged");

  // ── 2. The vox admin pairs, pinned ────────────────────────────────────
  const pairs = adminEnginePairs();
  assert.deepEqual(
    pairs,
    [
      { engine: "openai", model: offeredModels("openai")[0] },
      { engine: "gemini", model: REALTIME_PROVIDER_MODEL.gemini },
      { engine: "xai", model: REALTIME_PROVIDER_MODEL.xai },
    ],
    "the vox admin pairs, in order",
  );
  assert.equal(new Set(pairs.map((p) => `${p.engine}|${p.model}`)).size, pairs.length, "no duplicate");
  assert.ok(!pairs.some((p) => p.model === LEGACY_DEFAULT_OPENAI_MODEL), "never the legacy default id");
  console.log("ok: 2. vox admin pairs: openai (latest offered), gemini, xai");

  // ── 3. The raw model select: main's models, only the legacy id filtered ──
  const mainFallback = REALTIME_MODELS.filter((m) => m.provider === "openai").map((m) => m.id);
  assert.ok(mainFallback.includes("gpt-realtime-mini") && mainFallback.includes("gpt-realtime-1.5"), "main's catalogue lists mini and 1.5");
  const live = [...mainFallback, LEGACY_DEFAULT_OPENAI_MODEL, offeredModels("openai")[0], "whisper-1"];
  globalThis.fetch = (async (url: string | URL) => {
    assert.match(String(url), /\/models$/);
    return new Response(JSON.stringify({ data: live.map((id) => ({ id, object: "model" })) }), { status: 200 });
  }) as typeof fetch;
  // The catalogue logic behind the admin-only route (the route = requireAdmin + this call).
  const { realtimeCatalogResponse } = await import("../../lib/realtime-catalog");
  const body = (await (await realtimeCatalogResponse()).json()) as Catalog;
  const openai = body.models.filter((m) => m.provider === "openai").map((m) => m.id);
  // What main's route lists from the same response: every id containing "realtime".
  const mainLists = [...new Set(live.filter((id) => /realtime/i.test(id)))];
  assert.deepEqual([...openai].sort(), mainLists.filter((id) => id !== LEGACY_DEFAULT_OPENAI_MODEL).sort(), "main's list minus the legacy id, nothing else");
  for (const id of ["gpt-realtime-mini", "gpt-realtime-1.5", offeredModels("openai")[0]]) assert.ok(openai.includes(id), `the raw select still offers ${id}`);
  assert.ok(!openai.includes(LEGACY_DEFAULT_OPENAI_MODEL), "the legacy default id is filtered");
  console.log("ok: 3. raw model select: main's models (mini, 1.5, …), only the legacy id filtered");
  console.log("ALL ADMIN-OPENAI-OPTIONS TESTS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
