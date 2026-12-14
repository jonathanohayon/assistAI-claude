// Issue #670: each option of the ADMIN engine picker (VoiceAdminFields, the
// « Moteur vocal » select) shows our per-minute COST next to its name, read
// from ONE source (lib/finance/rates.ts), never typed in the UI.
//   1. LABEL per kind (fr / en / he): normal « 0,08 $US / min »; token-priced
//      « ≈ … / min »; placeholder « ≈ … / min · estimation »; unknown
//      « prix inconnu » (no number).
//   2. TODAY's options: each one's kind and figure == rates.ts
//      (enginePricePerMinute over DEFAULT_COST_RATES); no GPT-Live row while
//      its option does not exist in code.
//   3. ONE SOURCE: the label's figure == the rate card's, formatted; changed
//      rates change every label (nothing typed); a typed price → RED; no
//      figure in the picker's sources or its price messages (mutant RED).
//   4. CUSTOMER pickers price-free: the vox EngineSelect and the reception
//      VoiceBrick (tenant), fr / en / he, hold no « ≈ », currency or
//      per-minute unit; presence control: the admin label trips the detector.
// Mock data only, no network, no DB.
// Run with:  npx tsx scripts/tests/admin-engine-prices.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createTranslator, NextIntlClientProvider } from "next-intl";
import {
  createElement,
  type ComponentType,
  type ReactElement,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  DEFAULT_COST_RATES,
  adminEngineOptionPrices,
  enginePricePerMinute,
  type CostRates,
  type EnginePrice,
} from "../../lib/finance/rates";
import { USD_PRECISE_FORMAT } from "../../lib/finance/usd-format";
import { ADMIN_ENGINE_OPTIONS } from "../../lib/realtime-provider";
import {
  enginePriceLabel,
  fetchEnginePrices,
  optionWithPrice,
  type PriceT,
} from "../../components/bricks/voice/engine-price";
import { EngineSelect } from "../../components/vox/EngineSelect";
import { servedNow } from "../../components/vox/engine-choice";
import { voxMessages } from "../../components/vox/i18n";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { VoiceBrick } from "../../components/bricks/voice/VoiceBrick";
import { hydrateVoice } from "../../components/bricks/voice/voice-ui";
import { tenantVoiceChoice } from "../../lib/voice/choice";
import { DEFAULT_VOICE } from "../../lib/voice/contract";
import {
  MOCK_BY_OPTION,
  MOCK_ENGINE_CHOICE,
} from "./fixtures/engine-choice-mock";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const LOCALES = ["fr", "en", "he"] as const;
type Locale = (typeof LOCALES)[number];
const messagesFor = (l: Locale) => JSON.parse(read(`messages/${l}.json`));
const tAdmin = (l: Locale): PriceT =>
  createTranslator({
    locale: l,
    messages: messagesFor(l),
    namespace: "AdminEngine" as never,
  }) as unknown as PriceT;
const usd = (l: Locale, n: number) =>
  new Intl.NumberFormat(l, USD_PRECISE_FORMAT).format(n);

let passed = 0;
const ok = (what: string) => {
  passed++;
  console.log(`  ✓ ${what}`);
};

// ── 1. The label per kind ──────────────────────────────────────────────
{
  const expected: Record<
    Locale,
    Record<EnginePrice["kind"], (p: string) => string>
  > = {
    fr: {
      normal: (p) => `${p} / min`,
      token: (p) => `≈ ${p} / min`,
      placeholder: (p) => `≈ ${p} / min · estimation`,
      unknown: () => "prix inconnu",
    },
    en: {
      normal: (p) => `${p} / min`,
      token: (p) => `≈ ${p} / min`,
      placeholder: (p) => `≈ ${p} / min · estimate`,
      unknown: () => "price unknown",
    },
    he: {
      normal: (p) => `${p} לדקה`,
      token: (p) => `≈ ${p} לדקה`,
      placeholder: (p) => `≈ ${p} לדקה · הערכה`,
      unknown: () => "מחיר לא ידוע",
    },
  };
  for (const l of LOCALES) {
    const t = tAdmin(l);
    for (const kind of ["normal", "token", "placeholder"] as const) {
      assert.equal(
        enginePriceLabel({ usdPerMin: 0.0725, kind }, l, t),
        expected[l][kind](usd(l, 0.0725)),
        `${l} ${kind}`,
      );
    }
    assert.equal(
      enginePriceLabel({ usdPerMin: null, kind: "unknown" }, l, t),
      expected[l].unknown(""),
      `${l} unknown`,
    );
    assert.doesNotMatch(
      enginePriceLabel({ usdPerMin: null, kind: "unknown" }, l, t)!,
      /\d|≈/,
      `${l} unknown: no number, no ≈`,
    );
    assert.equal(
      enginePriceLabel(undefined, l, t),
      null,
      `${l}: no row sent → no label`,
    );
    assert.equal(
      optionWithPrice("Grok", undefined, l, t),
      "Grok",
      `${l}: no price → the name alone`,
    );
    assert.equal(
      optionWithPrice("Grok", { usdPerMin: 0.08, kind: "normal" }, l, t),
      `Grok — ${expected[l].normal(usd(l, 0.08))}`,
      `${l}: name — price`,
    );
  }
  // The currency follows the locale (the Finance box's options, the viewer's locale).
  assert.equal(usd("en", 0.08), "$0.08");
  assert.match(usd("fr", 0.08), /^0,08\s\$US$/);
  ok(
    "label per kind × fr/en/he: normal « 0,08 $US / min », token « ≈ … », placeholder « ≈ … · estimation », unknown « prix inconnu » (no figure)",
  );
}

// ── 2. Today's options ─────────────────────────────────────────────────
const today = adminEngineOptionPrices(DEFAULT_COST_RATES);
{
  assert.deepEqual(
    Object.keys(today).sort(),
    ADMIN_ENGINE_OPTIONS.map((o) => o.id).sort(),
    "one row per option in code",
  );
  assert.ok(
    !Object.keys(today).some((id) => /live/i.test(id)),
    "no GPT-Live row: its option does not exist in code yet",
  );
  assert.deepEqual(today["openai-default"], {
    usdPerMin: DEFAULT_COST_RATES.openaiUsdPerMinute,
    kind: "placeholder",
  });
  assert.deepEqual(today["openai-2.1"], {
    usdPerMin: DEFAULT_COST_RATES.openaiUsdPerMinute,
    kind: "placeholder",
  });
  assert.deepEqual(
    today.gemini,
    { usdPerMin: null, kind: "unknown" },
    "Gemini: no per-minute figure anywhere → unknown",
  );
  assert.deepEqual(today.xai, {
    usdPerMin: DEFAULT_COST_RATES.perMinuteUsd.xai["*"],
    kind: "normal",
  });
  // A token-priced engine with its own per-minute entry → token (≈, no « estimation »).
  const withEntries: CostRates = {
    ...DEFAULT_COST_RATES,
    perMinuteUsd: {
      openai: { "gpt-realtime-2.1": 0.21 },
      gemini: { "*": 0.05 },
      xai: { "*": 0.08 },
    },
  };
  assert.deepEqual(
    enginePricePerMinute(withEntries, "openai", "gpt-realtime-2.1"),
    { usdPerMin: 0.21, kind: "token" },
  );
  assert.deepEqual(enginePricePerMinute(withEntries, "gemini", null), {
    usdPerMin: 0.05,
    kind: "token",
  });
  assert.deepEqual(enginePricePerMinute(withEntries, "openai", null), {
    usdPerMin: DEFAULT_COST_RATES.openaiUsdPerMinute,
    kind: "placeholder",
  });
  const fr = tAdmin("fr");
  const labels = Object.fromEntries(
    Object.entries(today).map(([id, p]) => [id, enginePriceLabel(p, "fr", fr)]),
  );
  console.log(`    fr today: ${JSON.stringify(labels)}`);
  ok(
    "today: OpenAI (both) ≈ placeholder, Gemini unknown, Grok normal; token-priced own entries → token; no Live row",
  );
}

// ── 3. One source ──────────────────────────────────────────────────────
/** The problem of a shown label against the rate card's figure for it (null = it is that figure, formatted). */
function sourceProblem(
  label: string,
  p: EnginePrice,
  l: Locale,
): string | null {
  if (p.usdPerMin === null)
    return /\d/.test(label)
      ? `a figure where the rate card has none: ${label}`
      : null;
  const want = usd(l, p.usdPerMin);
  return label.includes(want)
    ? null
    : `${JSON.stringify(label)} does not show the rate card's ${want}`;
}
{
  for (const l of LOCALES) {
    for (const [id, p] of Object.entries(today)) {
      assert.equal(
        sourceProblem(enginePriceLabel(p, l, tAdmin(l))!, p, l),
        null,
        `${l} ${id}`,
      );
    }
  }
  // Changed rates move every label: nothing is typed in the UI.
  const moved: CostRates = {
    ...DEFAULT_COST_RATES,
    openaiUsdPerMinute: 0.1234,
    perMinuteUsd: { openai: {}, gemini: {}, xai: { "*": 0.0567 } },
  };
  const after = adminEngineOptionPrices(moved);
  for (const l of LOCALES) {
    assert.ok(
      enginePriceLabel(after["openai-default"], l, tAdmin(l))!.includes(
        usd(l, 0.1234),
      ),
      `${l}: openai follows the rate card`,
    );
    assert.ok(
      enginePriceLabel(after.xai, l, tAdmin(l))!.includes(usd(l, 0.0567)),
      `${l}: grok follows the rate card`,
    );
  }
  // Mutant: a typed price → RED.
  assert.ok(
    sourceProblem(
      `≈ ${usd("fr", 0.25)} / min · estimation`,
      today["openai-default"],
      "fr",
    ),
    "RED: a typed price",
  );
  assert.ok(
    sourceProblem("0,10 $US / min", today.gemini, "fr"),
    "RED: a typed price where the rate card has none",
  );
  // No figure in the picker's sources nor in its price messages.
  const FIGURE =
    /\d+[.,]\d+\s*(?:\$|USD|US\$)|\$\s*\d|(?:usdPerMin|price)\s*[:=]\s*\d/;
  for (const f of [
    "components/bricks/voice/engine-price.ts",
    "components/bricks/voice/VoiceAdminFields.tsx",
    "app/api/admin/engine-prices/route.ts",
  ]) {
    const code = read(f)
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
    assert.doesNotMatch(code, FIGURE, `${f} types a figure`);
  }
  for (const l of LOCALES) {
    const m = messagesFor(l).AdminEngine as Record<string, string>;
    for (const k of [
      "optionWithPrice",
      "priceNormal",
      "priceToken",
      "pricePlaceholder",
      "priceUnknown",
    ]) {
      assert.ok(typeof m[k] === "string", `${l} AdminEngine.${k}`);
      assert.doesNotMatch(m[k]!, /\d/, `${l} AdminEngine.${k} holds a figure`);
    }
  }
  assert.match(
    'label: "OpenAI — 0.30 $"',
    FIGURE,
    "RED: a planted typed figure is caught by the source scan",
  );
  assert.match(
    "const usdPerMin = 0.3",
    FIGURE,
    "RED: a planted typed rate is caught by the source scan",
  );
  ok(
    "one source: every label == rates.ts's figure formatted (fr/en/he); moved rates move the labels; typed price RED; no figure in sources/messages (mutants RED)",
  );
}

// ── 3b. The fetch: the admin route's shape, else no price ──────────────
const fetchChecks = (async () => {
  const fake = (status: number, body: unknown) =>
    (async () =>
      new Response(JSON.stringify(body), {
        status,
      })) as unknown as typeof fetch;
  assert.deepEqual(
    await fetchEnginePrices(fake(200, { prices: today })),
    JSON.parse(JSON.stringify(today)),
  );
  assert.deepEqual(
    await fetchEnginePrices(fake(403, { error: "forbidden" })),
    {},
    "a tenant (403) → no price",
  );
  assert.deepEqual(
    await fetchEnginePrices((async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch),
    {},
  );
  const route = read("app/api/admin/engine-prices/route.ts");
  assert.match(
    route,
    /requireAdmin\(\)[\s\S]*if \(!guard\.ok\) return guard\.response;[\s\S]*adminEngineOptionPrices\(await getCostRates\(\)\)/,
    "the route: admin guard first, then the stored rates through rates.ts",
  );
  ok(
    "fetch: the route's prices pass through; 403 / offline → {} (names alone); the route guards admin then reads the rate card",
  );
})();

// ── 4. Customer pickers: price-free ────────────────────────────────────
/** What a price looks like on screen: « ≈ », a currency, a per-minute unit, an estimate word. */
const PRICE_ON_SCREEN =
  /≈|\$|US\$|USD|€|₪|\/\s*min\b|לדקה|\bestimation\b|\bestimate\b|הערכה/;
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"');
{
  const h = createElement as unknown as (
    type: unknown,
    props?: object | null,
    ...children: ReactNode[]
  ) => ReactElement;
  const Intl_ = NextIntlClientProvider as unknown as ComponentType<{
    locale: string;
    messages: unknown;
    timeZone?: string;
    children?: ReactNode;
  }>;
  let rendered = 0;
  for (const l of LOCALES) {
    // The vox « Moteur vocal » (EngineSelect): every option of the mock choice (vox: fr / en only).
    if ((VOX_LOCALES as readonly string[]).includes(l)) {
      const vox = renderToStaticMarkup(
        h(
          VoxIntlProvider,
          { locale: l as VoxLocale, messages: voxMessages(l as VoxLocale) },
          h(EngineSelect, {
            engineChoice: MOCK_ENGINE_CHOICE,
            value: "auto",
            onChange() {},
            servedNow: servedNow(MOCK_BY_OPTION, l),
          }),
        ),
      );
      assert.match(vox, /data-engine-select/, `${l}: the vox select rendered`);
      assert.ok(
        (vox.match(/<option/g) ?? []).length > 1,
        `${l}: the vox options rendered`,
      );
      assert.doesNotMatch(
        text(vox),
        PRICE_ON_SCREEN,
        `vox EngineSelect ${l} shows a price`,
      );
      rendered++;
    }
    // The reception voice brick as a tenant (isAdmin false), on each engine.
    for (const engine of ["openai", "gemini", "xai"] as const) {
      const html = renderToStaticMarkup(
        h(
          Intl_,
          { locale: l, messages: messagesFor(l), timeZone: "UTC" },
          h(VoiceBrick, {
            value: hydrateVoice(null),
            onChange() {},
            isAdmin: false,
            choice: tenantVoiceChoice(DEFAULT_VOICE, engine),
          }),
        ),
      );
      assert.match(
        html,
        /role="radio"/,
        `${l} ${engine}: the reception picker rendered`,
      );
      assert.doesNotMatch(
        text(html),
        PRICE_ON_SCREEN,
        `reception VoiceBrick ${l} ${engine} shows a price`,
      );
      assert.doesNotMatch(
        html,
        /engine-prices/,
        `reception VoiceBrick ${l} ${engine} names the price route`,
      );
      rendered++;
    }
  }
  // Presence control: the admin label trips the same detector, in every locale and kind.
  for (const l of LOCALES) {
    for (const p of Object.values(today)) {
      if (p.kind === "unknown") continue;
      assert.match(
        optionWithPrice("X", p, l, tAdmin(l)),
        PRICE_ON_SCREEN,
        `${l} ${p.kind}: the detector sees an admin price`,
      );
    }
  }
  ok(
    `customer pickers price-free: ${rendered} renders (vox EngineSelect fr/en + reception VoiceBrick × 3 engines fr/en/he); presence: the admin labels trip the detector`,
  );
}

fetchChecks.then(
  () =>
    console.log(
      `admin-engine-prices: all assertions passed (${passed} groups)`,
    ),
  (e: unknown) => {
    console.error(e);
    process.exit(1);
  },
);
