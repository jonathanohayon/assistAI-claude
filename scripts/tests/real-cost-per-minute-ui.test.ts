// ADMIN-ONLY "Coût réel par minute" tile (app/admin/finance/RealCostTable.tsx):
// render tests on mock rows (the rates label next to token-priced figures
// only, « échantillon faible », nulls → "—", « sans mesure »), the pure row
// mapping (lib/finance/real-cost.ts toRealCostRows: 19 vs 20 calls), where the
// rates label lives (ONE constant, read by the tile), the dashboard wiring
// (global view only) and the import guard (no tenant file reaches it).
// Run with:  npx tsx scripts/tests/real-cost-per-minute-ui.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import RealCostTable, { DASH } from "../../app/admin/finance/RealCostTable";
import { toRealCostRows } from "../../lib/finance/real-cost";
import {
  LOW_SAMPLE_LABEL,
  TOKEN_RATES_LABEL,
  isTokenPriced,
  type RealCostResponse,
  type RealCostRow,
} from "../../lib/finance/real-cost-policy";
import { REPO_ROOT, assertScanRead, scanSources } from "./helpers/source-scan";

const unescape = (h: string) => h.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const render = (data: RealCostResponse) => unescape(renderToStaticMarkup(createElement(RealCostTable, { data })));
const text = (h: string) => h.replace(/<[^>]+>/g, "");

function rowOf(h: string, key: string): string {
  const i = h.indexOf(`data-real-cost-row="${key}"`);
  assert.ok(i >= 0, `row ${key} rendered`);
  const next = h.indexOf("data-real-cost-row=", i + 10);
  return h.slice(i, next > 0 ? next : h.indexOf("</tbody>", i));
}
function cell(row: string, col: string): string {
  const m = row.match(new RegExp(`data-col="${col}"[^>]*>(.*?)</td>`));
  assert.ok(m, `cell ${col}`);
  return m[1]!;
}
const tags = (h: string, kind: string) => (h.match(new RegExp(`data-tag="${kind}"`, "g")) ?? []).length;

const base = (p: Partial<RealCostRow> & Pick<RealCostRow, "provider" | "model">): RealCostRow => ({
  calls: 25, unmeasured: 0, minutes: 50, costUsd: 2.5, costPerMinuteUsd: 0.05, meanPerCallUsd: 0.051,
  medianPerCallUsd: 0.049, p10PerCallUsd: 0.03, p90PerCallUsd: 0.08, lowSample: false,
  tokenPriced: isTokenPriced(p.provider), ...p,
});
const OPENAI = base({ provider: "openai", model: "gpt-realtime-2" });
const XAI = base({ provider: "xai", model: "grok-voice-3.0", calls: 4, lowSample: true, unmeasured: 2 });
const GEMINI = base({ provider: "gemini", model: "gemini-3.8-live" });
const EMPTY = base({
  provider: "openai", model: "gpt-realtime-1.5", calls: 0, unmeasured: 3, minutes: 0, costUsd: 0, costPerMinuteUsd: null,
  meanPerCallUsd: null, medianPerCallUsd: null, p10PerCallUsd: null, p90PerCallUsd: null, lowSample: true,
});
const data = (rows: RealCostRow[]): RealCostResponse => ({
  since: "2026-10-09T12:00:00.000Z", until: "2026-11-08T12:00:00.000Z", windowDays: 30, minCallSeconds: 20,
  rows, unmeasuredTotal: rows.reduce((s, r) => s + r.unmeasured, 0),
});

// ── 1. Rates label: next to OpenAI / Gemini figures, never next to xAI ────
{
  assert.equal(TOKEN_RATES_LABEL, "tarifs vérifiés le 08/12/2026");
  assert.equal(isTokenPriced("openai"), true);
  assert.equal(isTokenPriced("gemini"), true);
  assert.equal(isTokenPriced("xai"), false);
  const h = render(data([OPENAI, XAI, GEMINI, EMPTY]));
  for (const k of ["openai|gpt-realtime-2", "gemini|gemini-3.8-live"]) {
    const row = rowOf(h, k);
    assert.equal(tags(row, "rates"), 1, `${k}: one rates label`);
    assert.match(cell(row, "per-minute"), new RegExp(`data-tag="rates"[^>]*>${TOKEN_RATES_LABEL}<`));
  }
  assert.equal(tags(rowOf(h, "xai|grok-voice-3.0"), "rates"), 0, "xAI is per minute: no rates label");
  assert.equal(tags(rowOf(h, "openai|gpt-realtime-1.5"), "rates"), 0, "no figure → no label");
  // Engines side by side, named in French like the rest of the box.
  assert.match(rowOf(h, "xai|grok-voice-3.0"), />Grok \(xAI\)</);
  assert.match(rowOf(h, "openai|gpt-realtime-2"), />OpenAI</);
  assert.match(rowOf(h, "gemini|gemini-3.8-live"), />Gemini</);
  for (const th of ["Moteur", "Appels", "Minutes", "Coût/min", "Moyenne/appel", "Médiane/appel", "Écart p10–p90", "Sans mesure"])
    assert.ok(h.includes(`>${th}</th>`), th);
}

// ── 2. Figures, « échantillon faible », nulls, « sans mesure » ───────────
{
  const h = render(data([OPENAI, XAI, EMPTY]));
  const o = rowOf(h, "openai|gpt-realtime-2");
  assert.equal(text(cell(o, "per-minute")), `$0.05${TOKEN_RATES_LABEL}`);
  assert.equal(text(cell(o, "mean")), "$0.051");
  assert.equal(text(cell(o, "median")), "$0.049");
  assert.equal(text(cell(o, "spread")), "$0.03 – $0.08");
  assert.equal(text(cell(o, "calls")), "25");
  assert.equal(tags(o, "low-sample"), 0);
  const x = rowOf(h, "xai|grok-voice-3.0");
  assert.equal(text(cell(x, "calls")), `4${LOW_SAMPLE_LABEL}`);
  assert.equal(text(cell(x, "unmeasured")), "2");
  const e = rowOf(h, "openai|gpt-realtime-1.5");
  for (const c of ["per-minute", "mean", "median", "spread"]) assert.equal(text(cell(e, c)), DASH, `${c} null → —`);
  assert.equal(text(cell(e, "unmeasured")), "3");
  assert.match(text(h), /« Sans mesure » : appel sans coût remonté, exclu des calculs \(5 au total\)\./);
  assert.match(text(h), /Appels de 20 s ou plus, hors\s+tests, sur les 30 derniers jours\./);
  const none = render(data([]));
  assert.doesNotMatch(none, /<table/);
  assert.match(text(none), /Aucun appel de 20 s ou plus sur les 30 derniers jours\./);
}

// ── 3. Pure mapping: the 19 / 20 threshold, null figures, sort ────────────
{
  const raw = (provider: string, model: string | null, calls: number, extra: Record<string, unknown> = {}) => ({
    provider, model, calls, unmeasured: 0, cost_usd: calls * 0.05, seconds: calls * 60, mean: 0.05, median: 0.05, p10: 0.05, p90: 0.05, ...extra,
  });
  const rows = toRealCostRows([
    raw("gemini", "g", 1), raw("xai", "x", 20), raw("openai", "b", 19), raw("openai", "a", 19), raw("mistral", null, 2),
    raw("openai", "z", 0, { unmeasured: 4, cost_usd: 0, seconds: 0, mean: null, median: null, p10: null, p90: null }),
  ]);
  assert.deepEqual(rows.map((r) => [r.provider, r.model, r.calls, r.lowSample, r.tokenPriced]), [
    ["openai", "a", 19, true, true],
    ["openai", "b", 19, true, true],
    ["openai", "z", 0, true, true],
    ["xai", "x", 20, false, false],
    ["gemini", "g", 1, true, true],
    ["mistral", null, 2, true, false],
  ]);
  const z = rows.find((r) => r.model === "z")!;
  assert.deepEqual([z.costPerMinuteUsd, z.meanPerCallUsd, z.medianPerCallUsd, z.p10PerCallUsd, z.p90PerCallUsd], [null, null, null, null, null]);
  assert.equal(z.unmeasured, 4);
}

// ── 4. The rates label: ONE constant, the tile reads it ───────────────────
{
  const scan = scanSources(["app", "components", "lib", "i18n", "messages", "proxy.ts"], { ext: /\.(ts|tsx|mjs|js|json)$/ });
  assertScanRead(scan, "token-rates-label", {
    minFiles: 300,
    sentinels: ["lib/finance/real-cost-policy.ts", "app/admin/finance/RealCostTable.tsx", "app/admin/finance/FinanceDashboard.tsx"],
  });
  const literal = scan.files.filter((f) => (scan.text.get(f) ?? "").includes("tarifs vérifiés le 08/12/2026"));
  assert.deepEqual(literal, ["lib/finance/real-cost-policy.ts"], "the label's text lives in one place");
  const readers = scan.files.filter((f) => /\bTOKEN_RATES_LABEL\b/.test(scan.text.get(f) ?? ""));
  assert.deepEqual(readers, ["app/admin/finance/RealCostTable.tsx", "lib/finance/real-cost-policy.ts"]);
  const tile = readFileSync(join(REPO_ROOT, "app/admin/finance/RealCostTable.tsx"), "utf8");
  assert.match(tile, /import \{[^}]*\bTOKEN_RATES_LABEL\b[^}]*\} from "@\/lib\/finance\/real-cost-policy";/);
}

// ── 5. Wiring + import guard (admin only, nothing in a tenant bundle) ─────
{
  const dash = readFileSync(join(REPO_ROOT, "app/admin/finance/FinanceDashboard.tsx"), "utf8");
  assert.match(dash, /\{isGlobal \? <RealCostSection \/> : null\}/, "global finance view only");
  const section = readFileSync(join(REPO_ROOT, "app/admin/finance/RealCostSection.tsx"), "utf8");
  assert.match(section, /fetch\("\/api\/admin\/real-cost-per-minute"/);
  const routeSrc = readFileSync(join(REPO_ROOT, "app/api/admin/real-cost-per-minute/route.ts"), "utf8");
  assert.match(routeSrc, /const guard = await requireAdmin\(\);\s*if \(!guard\.ok\) return guard\.response;/);

  const scan = scanSources(["app", "components", "lib", "i18n", "proxy.ts"], { ext: /\.(ts|tsx|mjs|js)$/ });
  assertScanRead(scan, "real-cost-imports", {
    minFiles: 300,
    sentinels: ["app/admin/finance/FinanceDashboard.tsx", "lib/finance/real-cost.ts", "app/[locale]/dashboard/config-form.tsx"],
  });
  const importersOf = (re: RegExp) => scan.files.filter((f) => re.test(scan.text.get(f) ?? ""));
  assert.deepEqual(importersOf(/["'](?:[^"']*\/)?real-cost["']/), ["app/api/admin/real-cost-per-minute/route.ts"]);
  assert.deepEqual(importersOf(/["'](?:[^"']*\/)?real-cost-policy["']/), [
    "app/admin/finance/RealCostSection.tsx",
    "app/admin/finance/RealCostTable.tsx",
    "lib/finance/real-cost.ts",
  ]);
  assert.deepEqual(importersOf(/["'][^"']*\/RealCost(?:Table|Section)["']/), [
    "app/admin/finance/FinanceDashboard.tsx",
    "app/admin/finance/RealCostSection.tsx",
  ]);
  assert.deepEqual(importersOf(/["'`]\/api\/admin\/real-cost-per-minute/), ["app/admin/finance/RealCostSection.tsx"]);
}

console.log("ALL REAL COST PER MINUTE UI TESTS PASSED");
