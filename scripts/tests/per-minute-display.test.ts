// The admin engine dropdown's per-minute figures (lib/finance/rates.ts
// perMinuteDisplay + PER_MINUTE_CODE_FIGURES):
//   1. the code figures: each from the supplier's own page (URL + read date),
//      a « floor » carries its derivation and the arithmetic holds;
//   2. the lookup, per key: no stored table → the code figure; a stored table
//      frozen equal to today's defaults → the stored value only for the keys
//      it defines, the code figure for the rest; a stored key that differs
//      wins; a model key beats "*"; an unknown model → null, NEVER the flat
//      OpenAI placeholder;
//   3. admin Finance is untouched: its cost functions read no perMinuteUsd,
//      so their output is identical whatever the per-engine table holds.
// Pure; mock figures only.
// Run with:  npx tsx scripts/tests/per-minute-display.test.ts
import assert from "node:assert/strict";

import { engineBreakdown, type EngineBucketUsage, type EngineUsageRow } from "../../lib/finance/by-engine";
import { openaiCostUsd } from "../../lib/finance/openai-cost";
import {
  DEFAULT_COST_RATES,
  DEFAULT_PER_MINUTE_USD,
  PER_MINUTE_CODE_FIGURES,
  perMinuteDisplay,
  perMinuteUsdFor,
  type CostRates,
  type PerMinuteUsd,
} from "../../lib/finance/rates";
import { REALTIME_PROVIDER_MODEL } from "../../lib/realtime-provider";

const OAI = "gpt-realtime-2.1";
const GEM = REALTIME_PROVIDER_MODEL.gemini;
const XAI = REALTIME_PROVIDER_MODEL.xai;

// ── 1. The code figures ─────────────────────────────────────────────────────
{
  const official = /^https:\/\/(developers\.openai\.com|platform\.openai\.com|aistudio\.google\.com|ai\.google\.dev|docs\.grok\.com|docs\.x\.ai)\//;
  for (const [engine, models] of Object.entries(PER_MINUTE_CODE_FIGURES)) {
    for (const [model, f] of Object.entries(models)) {
      const label = `${engine} ${model}`;
      for (const url of f.source.split(" + ")) assert.match(url, official, `${label}: a supplier's own page`);
      assert.match(f.readOn, /^\d{4}-\d{2}-\d{2}$/, `${label}: read date`);
      assert.ok(f.usd > 0, `${label}: a positive figure`);
      if (f.kind === "floor") assert.ok(f.assumption.length > 40 && /EXCLUDES/.test(f.assumption), `${label}: a floor states its derivation and what it excludes`);
      else assert.equal(f.assumption, "", `${label}: a published price needs no derivation`);
    }
  }
  // The models we actually run are the keys.
  assert.ok(PER_MINUTE_CODE_FIGURES.gemini[GEM], "the Gemini model we run");
  assert.ok(PER_MINUTE_CODE_FIGURES.xai[XAI], "the Grok model we run");
  // The arithmetic of each floor (the doc figures in its assumption).
  const oaiFloor = (300 * 32 + 600 * 64) / 1e6; // half a minute each side: 600 / 1,200 tokens per minute
  assert.equal(PER_MINUTE_CODE_FIGURES.openai[OAI]!.usd, Math.round(oaiFloor * 1000) / 1000, "OpenAI floor = 0.0096 + 0.0384");
  assert.equal(PER_MINUTE_CODE_FIGURES.gemini[GEM]!.usd, Math.round((0.005 + 0.5 * 0.018) * 1000) / 1000, "Gemini floor = 0.005 + 0.009");
  assert.equal(PER_MINUTE_CODE_FIGURES.openai[OAI]!.kind, "floor");
  assert.equal(PER_MINUTE_CODE_FIGURES.gemini[GEM]!.kind, "floor");
  assert.equal(PER_MINUTE_CODE_FIGURES.xai[XAI]!.kind, "published");
  assert.equal(PER_MINUTE_CODE_FIGURES.xai[XAI]!.usd, 0.08);
  console.log("ok: the code figures — supplier URLs, read dates, floors derived and bounded, the arithmetic");
}

// ── 2. The lookup ───────────────────────────────────────────────────────────
{
  // (a) No stored table → the code figures; an unknown model → null (never the flat 0.30).
  assert.deepEqual(perMinuteDisplay(null, "openai", OAI), { usdPerMinute: 0.048, source: "code", kind: "floor" });
  assert.deepEqual(perMinuteDisplay(null, "gemini", GEM), { usdPerMinute: 0.014, source: "code", kind: "floor" });
  assert.deepEqual(perMinuteDisplay(null, "xai", XAI), { usdPerMinute: 0.08, source: "code", kind: "published" });
  assert.equal(perMinuteDisplay(null, "openai", "gpt-realtime-mini"), null, "an OpenAI model without a figure: unknown, not the placeholder");
  assert.equal(perMinuteDisplay(null, "gemini", "mock-gemini-model"), null);
  // Contrast (sensor): the OLD lookup does fall back to the flat placeholder for that model.
  assert.equal(perMinuteUsdFor(DEFAULT_COST_RATES, "openai", "gpt-realtime-mini"), DEFAULT_COST_RATES.openaiUsdPerMinute);

  // (b) A stored table frozen equal to TODAY's defaults (an admin save writes them): the keys it
  //     defines are « stored », the others still show the code figures.
  const frozen: PerMinuteUsd = structuredClone(DEFAULT_PER_MINUTE_USD);
  assert.deepEqual(perMinuteDisplay(frozen, "xai", XAI), { usdPerMinute: 0.08, source: "stored" }, "xai '*' is in the frozen table");
  assert.deepEqual(perMinuteDisplay(frozen, "openai", OAI), { usdPerMinute: 0.048, source: "code", kind: "floor" }, "openai: not in the frozen table → code");
  assert.deepEqual(perMinuteDisplay(frozen, "gemini", GEM), { usdPerMinute: 0.014, source: "code", kind: "floor" }, "gemini: not in the frozen table → code");

  // (c) A stored key that differs WINS; a model key beats "*"; "*" beats the code figure.
  const custom: PerMinuteUsd = { openai: { [OAI]: 0.07 }, gemini: { "*": 0.02, [GEM]: 0.03 }, xai: {} };
  assert.deepEqual(perMinuteDisplay(custom, "openai", OAI), { usdPerMinute: 0.07, source: "stored" });
  assert.deepEqual(perMinuteDisplay(custom, "gemini", GEM), { usdPerMinute: 0.03, source: "stored" }, "model key beats *");
  assert.deepEqual(perMinuteDisplay(custom, "gemini", "mock-gemini-model"), { usdPerMinute: 0.02, source: "stored" }, "stored * beats unknown");
  assert.deepEqual(perMinuteDisplay(custom, "xai", XAI), { usdPerMinute: 0.08, source: "code", kind: "published" }, "an empty stored engine → code");
  console.log("ok: the lookup — no table → code; a frozen table → stored for its keys, code for the rest; a stored key wins; unknown → null");
}

// ── 3. Admin Finance is untouched ───────────────────────────────────────────
{
  const rows: EngineUsageRow[] = [
    { openaiRow: true, provider: "openai", model: OAI, calls: 3, seconds: 600, inputTokens: 120_000, outputTokens: 60_000, cachedTokens: 40_000, costUsd: 0 },
    { openaiRow: false, provider: "gemini", model: GEM, calls: 1, seconds: 120, inputTokens: 0, outputTokens: 0, cachedTokens: 0, costUsd: 0.21 },
    { openaiRow: false, provider: "xai", model: XAI, calls: 2, seconds: 300, inputTokens: 0, outputTokens: 0, cachedTokens: 0, costUsd: 0.4 },
  ];
  const buckets: EngineBucketUsage[] = [{ inboundSeconds: 1200, outboundSeconds: 0, openaiCoveredSeconds: 600 }];
  const usage = { inboundSeconds: 1200, outboundSeconds: 0, openaiInputTokens: 120_000, openaiOutputTokens: 60_000, openaiCachedTokens: 40_000, openaiCoveredSeconds: 600, otherEngineCostUsd: 0.61 };
  const variants: CostRates[] = [
    { ...DEFAULT_COST_RATES, perMinuteUsd: structuredClone(DEFAULT_PER_MINUTE_USD) },
    { ...DEFAULT_COST_RATES, perMinuteUsd: { openai: {}, gemini: {}, xai: {} } },
    { ...DEFAULT_COST_RATES, perMinuteUsd: { openai: { [OAI]: 9.99 }, gemini: { "*": 9.99 }, xai: { "*": 9.99 } } },
  ];
  const outs = variants.map((r) => JSON.stringify({ breakdown: engineBreakdown(rows, buckets, r), total: openaiCostUsd(usage, r) }));
  assert.ok(outs[0]!.length > 20, "sensor: Finance produced an output");
  assert.equal(outs[1], outs[0], "Finance identical without the per-engine table");
  assert.equal(outs[2], outs[0], "Finance identical with any per-engine figures");
  // Presence control: Finance DOES move with the rate it reads (the flat placeholder covers the unmetered seconds).
  const moved = JSON.stringify({ breakdown: engineBreakdown(rows, buckets, { ...variants[0]!, openaiUsdPerMinute: 0.5 }), total: openaiCostUsd(usage, { ...variants[0]!, openaiUsdPerMinute: 0.5 }) });
  assert.notEqual(moved, outs[0], "presence control: Finance moves with openaiUsdPerMinute");
  console.log("ok: admin Finance — identical whatever perMinuteUsd holds; it moves only with the rates it reads");
}

console.log("per-minute-display: all ok");
