// Issue #670: each option of the ADMIN engine dropdowns (the catalogue
// « Moteur imposé » lines and the tenant banner's, both EngineChoiceRow, and
// the « Moteur vocal » select, VoiceAdminFields: ONE formatter,
// lib/admin-engine-cost.ts) shows its per-minute cost from ONE source: the server's `cost` field
// (tamaraVlad's PerMinuteDisplay, branch feat/per-minute-estimates), never a
// figure computed in the browser, never costPerMinUsd.
//   1. LABEL per kind (fr / en / he): stored « 0,08 $US / min · réglé dans la
//      grille de coûts » (STORED ALWAYS WINS, even a floor-kind row); code published « 0,08 $US / min »; code floor
//      « dès ≈ 0,05 $US / min · audio seul, hors contexte »; null / absent /
//      malformed « prix inconnu ». Mutants RED: a floor shown plain, a
//      published with ≈, a stored without its suffix, a stored floor shown
//      « dès ≈ », null as a number, costPerMinUsd used in a label.
//   2. RENDER: the dropdown options and the selected line read `cost`; the
//      « Moteur vocal » select the same (its `cost` source is pending: absent
//      → « prix inconnu »);
//      costPerMinUsd never reaches the screen; the line under the selects,
//      « Finance » linked to the account's Finance page on the banner.
//   3. ONE SOURCE (source scan): the admin dropdown files never import the
//      rate card nor compute with perMinuteUsdFor (mutants RED).
//   4. CUSTOMER pickers price-free: the vox EngineSelect (fr / en) and the
//      reception VoiceBrick (tenant) × 3 engines (fr / en / he): no « ≈ »,
//      currency, per-minute unit, nor the line; presence control: the admin
//      labels trip the detector.
// Mock data only, no network, no DB.
// Run with:  npx tsx scripts/tests/admin-engine-prices.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { NextIntlClientProvider } from "next-intl";
import {
  createElement,
  type ComponentType,
  type ReactElement,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { EngineChoiceRow } from "../../app/admin/engine-override/EngineChoiceRow";
import {
  PRICES_NOTE,
  costKind,
  engineCostLabel,
  formatUsdPerMinute,
  withCostLabel,
  type AdminLocale,
  type EngineCost,
  type EngineOption,
} from "../../app/admin/engine-override/engine-ui";
import { EngineSelect } from "../../components/vox/EngineSelect";
import { servedNow } from "../../components/vox/engine-choice";
import { voxMessages } from "../../components/vox/i18n";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { VoiceBrick } from "../../components/bricks/voice/VoiceBrick";
import { VoiceAdminFields } from "../../components/bricks/voice/VoiceAdminFields";
import { hydrateVoice } from "../../components/bricks/voice/voice-ui";
import { tenantVoiceChoice } from "../../lib/voice/choice";
import { DEFAULT_VOICE } from "../../lib/voice/contract";
import {
  MOCK_BY_OPTION,
  MOCK_ENGINE_CHOICE,
} from "./fixtures/engine-choice-mock";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const LOCALES: readonly AdminLocale[] = ["fr", "en", "he"];
const messagesFor = (l: string) => JSON.parse(read(`messages/${l}.json`));
const h = createElement as unknown as (
  type: unknown,
  props?: object | null,
  ...children: ReactNode[]
) => ReactElement;
const unescape = (s: string) =>
  s
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
const text = (html: string) => unescape(html.replace(/<[^>]+>/g, " "));

let passed = 0;
const ok = (what: string) => {
  passed++;
  console.log(`  ✓ ${what}`);
};

// The server's shapes (mock values: OpenAI 2.1 floor 0.048, Gemini 3.8 Live floor 0.014, Grok published 0.08).
const FLOOR: EngineCost = {
  usdPerMinute: 0.048,
  source: "code",
  kind: "floor",
};
const SMALL_FLOOR: EngineCost = {
  usdPerMinute: 0.014,
  source: "code",
  kind: "floor",
};
const PUBLISHED: EngineCost = {
  usdPerMinute: 0.08,
  source: "code",
  kind: "published",
};
const STORED: EngineCost = { usdPerMinute: 0.09, source: "stored" };
const STORED_FLOOR: EngineCost = {
  usdPerMinute: 0.05,
  source: "stored",
  kind: "floor",
};

const EXPECTED: Record<
  AdminLocale,
  {
    stored: (x: string) => string;
    published: (x: string) => string;
    floor: (x: string) => string;
    unknown: string;
  }
> = {
  fr: {
    stored: (x) => `${x} / min · réglé dans la grille de coûts`,
    published: (x) => `${x} / min`,
    floor: (x) => `dès ≈ ${x} / min · audio seul, hors contexte`,
    unknown: "prix inconnu",
  },
  en: {
    stored: (x) => `${x} / min · set in the cost grid`,
    published: (x) => `${x} / min`,
    floor: (x) => `from ≈ ${x} / min · audio only, no context`,
    unknown: "price unknown",
  },
  he: {
    stored: (x) => `${x} לדקה · נקבע בטבלת העלויות`,
    published: (x) => `${x} לדקה`,
    floor: (x) => `החל מ-≈ ${x} לדקה · אודיו בלבד, ללא הקשר`,
    unknown: "מחיר לא ידוע",
  },
};
const STORED_SUFFIX: Record<AdminLocale, string> = {
  fr: " · réglé dans la grille de coûts",
  en: " · set in the cost grid",
  he: " · נקבע בטבלת העלויות",
};

/** The rule's problems for a label shown for a server `cost` (empty = right). `costPerMinUsd`: the row's other figure, never to be shown. */
function labelProblems(
  cost: unknown,
  label: string,
  l: AdminLocale,
  costPerMinUsd: number | null = null,
): string[] {
  const out: string[] = [];
  const { kind, usd } = costKind(cost);
  if (usd === null) {
    if (/\d/.test(label)) out.push("null shown as a number");
    return out;
  }
  if (!label.includes(formatUsdPerMinute(usd, l)))
    out.push("not the server's figure");
  if (
    costPerMinUsd !== null &&
    costPerMinUsd !== usd &&
    label.includes(formatUsdPerMinute(costPerMinUsd, l))
  )
    out.push("costPerMinUsd used in a label");
  const approx = label.includes("≈");
  if (kind === "floor" && !approx) out.push("a floor shown plain");
  if (kind === "published" && approx) out.push("a published price with ≈");
  if (kind === "stored" && !label.endsWith(STORED_SUFFIX[l]))
    out.push("stored without its suffix");
  if (kind === "stored" && approx) out.push("a stored row shown with ≈");
  return out;
}

// ── 1. The label per kind + mutants ────────────────────────────────────
{
  for (const l of LOCALES) {
    const E = EXPECTED[l];
    const cases: Array<[unknown, string]> = [
      [STORED, E.stored(formatUsdPerMinute(0.09, l))],
      [STORED_FLOOR, E.stored(formatUsdPerMinute(0.05, l))],
      [PUBLISHED, E.published(formatUsdPerMinute(0.08, l))],
      [FLOOR, E.floor(formatUsdPerMinute(0.048, l))],
      [SMALL_FLOOR, E.floor(formatUsdPerMinute(0.014, l))],
      [null, E.unknown],
      [undefined, E.unknown],
      [
        { usdPerMinute: Number.NaN, source: "code", kind: "published" },
        E.unknown,
      ],
      [{ usdPerMinute: 0.1, source: "code", kind: "measured" }, E.unknown],
      [{ usdPerMinute: "0.08", source: "stored" }, E.unknown],
    ];
    for (const [cost, want] of cases) {
      const label = engineCostLabel(cost, l);
      assert.equal(label, want, `${l} ${JSON.stringify(cost)}`);
      assert.deepEqual(
        labelProblems(cost, label, l),
        [],
        `${l} ${JSON.stringify(cost)}: follows the rule`,
      );
    }
    assert.equal(
      withCostLabel("Grok (xAI)", PUBLISHED, l),
      `Grok (xAI) — ${E.published(formatUsdPerMinute(0.08, l))}`,
    );
    // Mutants → RED.
    const x = formatUsdPerMinute(0.048, l);
    assert.ok(
      labelProblems(FLOOR, E.published(x), l).includes("a floor shown plain"),
      `${l} RED: a floor shown plain`,
    );
    assert.ok(
      labelProblems(
        PUBLISHED,
        `≈ ${E.published(formatUsdPerMinute(0.08, l))}`,
        l,
      ).includes("a published price with ≈"),
      `${l} RED: published with ≈`,
    );
    assert.ok(
      labelProblems(
        STORED,
        E.published(formatUsdPerMinute(0.09, l)),
        l,
      ).includes("stored without its suffix"),
      `${l} RED: stored without its suffix`,
    );
    assert.ok(
      labelProblems(null, E.published(formatUsdPerMinute(0.3, l)), l).includes(
        "null shown as a number",
      ),
      `${l} RED: null as a number`,
    );
    assert.ok(
      labelProblems(
        STORED_FLOOR,
        E.floor(formatUsdPerMinute(0.05, l)),
        l,
      ).includes("a stored row shown with ≈"),
      `${l} RED: a stored floor shown « dès ≈ »`,
    );
    assert.ok(
      labelProblems(
        PUBLISHED,
        `${E.published(formatUsdPerMinute(0.08, l))} (${formatUsdPerMinute(0.3, l)})`,
        l,
        0.3,
      ).includes("costPerMinUsd used in a label"),
      `${l} RED: costPerMinUsd in a label`,
    );
  }
  // Formatting: the admin's locale; 0.048 → 0,05; a small floor keeps its figure.
  assert.match(formatUsdPerMinute(0.048, "fr"), /^0,05\s\$US$/);
  assert.match(formatUsdPerMinute(0.014, "fr"), /^0,014\s\$US$/);
  assert.equal(formatUsdPerMinute(0.08, "en"), "$0.08");
  ok(
    "label per kind × fr/en/he: stored « … · réglé dans la grille de coûts » (wins over a floor), published plain, floor « dès ≈ … · audio seul, hors contexte », null/absent/malformed « prix inconnu »; 6 mutants RED",
  );
}

// ── 2. Render: options + selected line read `cost`; the line under the selects ──
{
  const options: EngineOption[] = [
    {
      engine: "openai",
      model: null,
      honoured: true,
      languages: ["fr", "en", "he"],
      cost: null,
    },
    {
      engine: "openai",
      model: "gpt-realtime-2.1",
      honoured: true,
      languages: ["fr", "en", "he"],
      cost: FLOOR,
    },
    {
      engine: "gemini",
      model: null,
      honoured: true,
      languages: ["fr", "en"],
      cost: SMALL_FLOOR,
    },
    {
      engine: "xai",
      model: null,
      honoured: true,
      languages: ["fr", "en"],
      cost: PUBLISHED,
    },
  ];
  const row = (
    choice: {
      engine: "openai" | "gemini" | "xai";
      model: string | null;
    } | null,
    financeHref: string | null = null,
  ) =>
    unescape(
      renderToStaticMarkup(
        h(EngineChoiceRow, {
          label: "R",
          options,
          choice,
          onChange() {},
          warning: null,
          financeHref,
        }),
      ),
    );
  const optionTexts = (html: string) =>
    [...html.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((m) => m[1]!);
  const fr = EXPECTED.fr;
  const sel = row({ engine: "openai", model: "gpt-realtime-2.1" });
  const texts = optionTexts(sel);
  assert.ok(
    texts.includes(`OpenAI — ${fr.unknown}`),
    "OpenAI's engine option = its first honoured option (the default): no server cost → prix inconnu",
  );
  assert.ok(
    texts.includes(`Gemini — ${fr.floor(formatUsdPerMinute(0.014, "fr"))}`),
    "Gemini: floor",
  );
  assert.ok(
    texts.includes(
      `Grok (xAI) — ${fr.published(formatUsdPerMinute(0.08, "fr"))}`,
    ),
    "Grok: published, plain",
  );
  assert.ok(
    texts.includes(
      `gpt-realtime-2.1 — ${fr.floor(formatUsdPerMinute(0.048, "fr"))}`,
    ),
    "the 2.1 model option: floor ≈ 0,05",
  );
  const selected = /<p data-cost[^>]*>([^<]*)<\/p>/.exec(sel)?.[1];
  assert.equal(
    selected,
    fr.floor(formatUsdPerMinute(0.048, "fr")),
    "the selected line: the option's cost",
  );
  // The flat OpenAI placeholder never appears.
  assert.doesNotMatch(text(sel), /0,30|0,3\s/);
  // The line under the selects: plain « Finance » without an account, a link with one.
  const note = (html: string) =>
    /<p data-prices-note[^>]*>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? null;
  const plain = note(row(null))!;
  assert.equal(
    plain.replace(/<[^>]+>/g, ""),
    `${PRICES_NOTE.fr.before}${PRICES_NOTE.fr.finance}${PRICES_NOTE.fr.after}`,
  );
  assert.equal(
    PRICES_NOTE.fr.before + "Finance.",
    'Prix du moteur seul, hors téléphonie. "dès ≈" = audio seul : le coût réel dépend de la longueur des consignes et se lit dans Finance.',
  );
  assert.equal(
    PRICES_NOTE.en.before + "Finance.",
    'Engine price only, telephony excluded. "from ≈" = audio only: the real cost depends on the instructions\' length and is in Finance.',
  );
  assert.ok(
    PRICES_NOTE.he.before.length > 20,
    "he: present (flagged for review)",
  );
  assert.doesNotMatch(plain, /<a /);
  assert.match(
    note(row(null, "/admin/users/u1/finance"))!,
    /<a [^>]*href="\/admin\/users\/u1\/finance"[^>]*>Finance<\/a>\.$/,
  );
  ok(
    "render: each option « name — its server cost », the selected line reads `cost`, no 0,30; the line under the selects, « Finance » a link on the banner",
  );
}

// ── 2b. The « Moteur vocal » select (VoiceAdminFields): the same formatter ──
{
  const Intl_ = NextIntlClientProvider as unknown as ComponentType<{
    locale: string;
    messages: unknown;
    timeZone?: string;
    children?: ReactNode;
  }>;
  const render = (props: Record<string, unknown>) =>
    unescape(
      renderToStaticMarkup(
        h(
          Intl_,
          { locale: "fr", messages: messagesFor("fr"), timeZone: "UTC" },
          h(VoiceAdminFields, {
            value: DEFAULT_VOICE,
            onPatch() {},
            primaryLanguage: "fr",
            ...props,
          }),
        ),
      ),
    );
  const engineSelect = (html: string) => {
    const i = html.indexOf('value="openai-default"');
    assert.ok(i > 0, "the « Moteur vocal » select rendered");
    return html.slice(
      html.lastIndexOf("<select", i),
      html.indexOf("</select>", i),
    );
  };
  const fr = messagesFor("fr").AdminEngine as Record<string, string>;
  const texts = (html: string) =>
    [...engineSelect(html).matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map(
      (m) => m[1]!,
    );
  // Today (the endpoint's `cost` pending): every option « name — prix inconnu ».
  const pending = render({});
  assert.deepEqual(
    texts(pending),
    [
      fr.optionOpenaiDefault,
      fr.optionOpenai21,
      fr.optionGemini,
      fr.optionXai,
    ].map((n) => `${n} — ${EXPECTED.fr.unknown}`),
  );
  // With costs: the SAME labels as EngineChoiceRow (one formatter).
  const priced = render({
    engineCosts: {
      "openai-2.1": FLOOR,
      gemini: SMALL_FLOOR,
      xai: PUBLISHED,
      "openai-default": STORED_FLOOR,
    },
    asUserId: "u1",
  });
  assert.deepEqual(texts(priced), [
    withCostLabel(fr.optionOpenaiDefault!, STORED_FLOOR, "fr"),
    withCostLabel(fr.optionOpenai21!, FLOOR, "fr"),
    withCostLabel(fr.optionGemini!, SMALL_FLOOR, "fr"),
    withCostLabel(fr.optionXai!, PUBLISHED, "fr"),
  ]);
  assert.ok(
    texts(priced)[0]!.endsWith(
      EXPECTED.fr.stored(formatUsdPerMinute(0.05, "fr")),
    ),
    "stored wins in the select too",
  );
  // The line under it, « Finance » linked to the account.
  assert.match(
    priced,
    /<p data-prices-note[^>]*>Prix du moteur seul[^<]*<a [^>]*href="\/admin\/users\/u1\/finance"[^>]*>Finance<\/a>\.<\/p>/,
  );
  // One formatter, two callers: both import lib/admin-engine-cost.ts; the copy lives only there.
  const strip = (x: string) =>
    x.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
  assert.match(
    read("components/bricks/voice/VoiceAdminFields.tsx"),
    /from "@\/lib\/admin-engine-cost"/,
  );
  assert.match(
    read("app/admin/engine-override/engine-ui.ts"),
    /from "@\/lib\/admin-engine-cost"/,
  );
  const copyHomes = [
    "app/admin/engine-override/engine-ui.ts",
    "app/admin/engine-override/EngineChoiceRow.tsx",
    "components/bricks/voice/VoiceAdminFields.tsx",
    "lib/admin-engine-cost.ts",
  ].filter((f) => strip(read(f)).includes("réglé dans la grille de coûts"));
  assert.deepEqual(
    copyHomes,
    ["lib/admin-engine-cost.ts"],
    "the label copy lives in one module",
  );
  ok(
    "« Moteur vocal » select: each option « name — cost » through the same formatter (pending source → « prix inconnu »), stored wins; the line + Finance link; the copy in ONE module",
  );
}

// ── 3. One source: the dropdown files never compute a price ───────────
{
  const FILES = [
    "app/admin/engine-override/engine-ui.ts",
    "app/admin/engine-override/EngineChoiceRow.tsx",
    "app/admin/engine-override/ProductCatalogueForm.tsx",
    "app/admin/users/[userId]/EngineOverrideLine.tsx",
    "lib/admin-engine-cost.ts",
    "components/bricks/voice/VoiceAdminFields.tsx",
  ];
  const strip = (s: string) =>
    s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
  /** A second source: the rate card imported, a client-side lookup, costPerMinUsd fed to a label, a typed figure. */
  const SECOND_SOURCE =
    /finance\/rates|perMinuteUsdFor|api\/admin\/cost-rates|(?:engineCostLabel|withCostLabel|costLabel)\([^)]*costPerMinUsd|\d+[.,]\d+\s*\$/;
  for (const f of FILES)
    assert.doesNotMatch(
      strip(read(f)),
      SECOND_SOURCE,
      `${f}: a second price source`,
    );
  // Mutants → RED.
  assert.match(
    'import { perMinuteUsdFor } from "@/lib/finance/rates";',
    SECOND_SOURCE,
  );
  assert.match(
    "<span data-cost>{engineCostLabel(row.costPerMinUsd)}</span>",
    SECOND_SOURCE,
    "RED: costPerMinUsd used in a label",
  );
  assert.match('label: "OpenAI — 0,30 $"', SECOND_SOURCE);
  ok(
    "one source: the admin dropdown files import no rate card, call no perMinuteUsdFor / cost-rates, feed no costPerMinUsd to a label (mutants RED)",
  );
}

// ── 4. Customer pickers: price-free, no line ───────────────────────────
/** What a price looks like on screen: « ≈ », a currency, a per-minute unit, a floor / grid / unknown word. */
const PRICE_ON_SCREEN =
  /≈|\$|US\$|USD|€|₪|\/\s*min\b|לדקה|audio seul|grille de coûts|prix inconnu|price unknown|מחיר לא ידוע/;
{
  const Intl_ = NextIntlClientProvider as unknown as ComponentType<{
    locale: string;
    messages: unknown;
    timeZone?: string;
    children?: ReactNode;
  }>;
  let rendered = 0;
  for (const l of LOCALES) {
    if ((VOX_LOCALES as readonly string[]).includes(l)) {
      const vox = renderToStaticMarkup(
        h(
          VoxIntlProvider,
          { locale: l as VoxLocale, messages: voxMessages(l as VoxLocale) },
          h(EngineSelect, {
            engineChoice: MOCK_ENGINE_CHOICE,
            value: "auto",
            onChange() {},
            servedNow: servedNow(MOCK_BY_OPTION, l as VoxLocale),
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
      assert.doesNotMatch(vox, /data-prices-note/);
      rendered++;
    }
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
        /data-prices-note|Prix du moteur seul|Engine price only/,
        `reception VoiceBrick ${l} ${engine}: the admin line`,
      );
      rendered++;
    }
  }
  // Presence control: every admin label trips the same detector.
  for (const l of LOCALES)
    for (const c of [STORED, PUBLISHED, FLOOR, null])
      assert.match(
        withCostLabel("X", c, l),
        PRICE_ON_SCREEN,
        `${l} ${JSON.stringify(c)}: the detector sees it`,
      );
  ok(
    `customer pickers price-free: ${rendered} renders (vox EngineSelect fr/en + reception VoiceBrick × 3 engines fr/en/he), no line; presence: every admin label trips the detector`,
  );
}

console.log(`admin-engine-prices: all assertions passed (${passed} groups)`);
