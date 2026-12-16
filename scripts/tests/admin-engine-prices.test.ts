// Issue #670: each option of the ADMIN engine dropdowns (the catalogue
// « Moteur imposé » lines and the tenant banner's, both EngineChoiceRow, and
// the « Moteur vocal » select, reception's described admin fields
// (components/bricks/voice/reception-admin-fields.ts, VoiceAdminFields before the voice module): ONE formatter,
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
//      reception voice module (ReceptionVoiceModule, tenant) × 3 engines (fr / en / he): no « ≈ »,
//      currency, per-minute unit, nor the line; presence control: the admin
//      labels trip the detector.
// Mock data only, no network, no DB.
// Run with:  npx tsx scripts/tests/admin-engine-prices.test.ts
// The harness first: Node loads no CSS (the reception voice module imports its theme).
import "./lib/voice-order-harness";
import type { PerMinuteDisplay } from "../../lib/finance/rates";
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
import { ReceptionVoiceModule } from "../../components/bricks/voice/ReceptionVoiceModule";
import type { AdminFieldSet } from "../../components/voice-module/types";
import { field, kitDescriptors, noteText } from "./lib/reception-admin-kit-fixture";
import {
  ENGINE_SHORT_NAME,
  RECEPTION_COSTS_URL,
  RECEPTION_OPTION_MATCH,
  loadReceptionEngineCosts,
  receptionEngineCosts,
} from "../../components/bricks/voice/reception-engine-costs";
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
  // THE ABSENT / NULL RULE: absent → nothing; null → « prix inconnu ».
  for (const l of LOCALES) {
    assert.equal(
      engineCostLabel(undefined, l),
      null,
      `${l}: absent → no label`,
    );
    assert.equal(
      withCostLabel("Grok", undefined, l),
      "Grok",
      `${l}: absent → the name alone`,
    );
    assert.equal(
      engineCostLabel(null, l),
      EXPECTED[l].unknown,
      `${l}: null → prix inconnu`,
    );
  }
  /** The absent rule's problem: a label shown where the key is absent. */
  const absentProblem = (shown: string, name: string) =>
    shown === name
      ? null
      : `absent shown as ${JSON.stringify(shown.slice(name.length))}`;
  assert.equal(absentProblem(withCostLabel("Grok", undefined), "Grok"), null);
  assert.ok(
    absentProblem(`Grok — ${EXPECTED.fr.unknown}`, "Grok"),
    "RED: absent shown as « prix inconnu »",
  );
  // Formatting: the admin's locale; 0.048 → 0,05; a small floor keeps its figure.
  assert.match(formatUsdPerMinute(0.048, "fr"), /^0,05\s\$US$/);
  assert.match(formatUsdPerMinute(0.014, "fr"), /^0,014\s\$US$/);
  assert.equal(formatUsdPerMinute(0.08, "en"), "$0.08");
  ok(
    "label per kind × fr/en/he: stored « … · réglé dans la grille de coûts » (wins over a floor), published plain, floor « dès ≈ … · audio seul, hors contexte », null/malformed « prix inconnu », absent → nothing; 6 mutants RED",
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

// ── 2a. EngineChoiceRow on a response WITHOUT the key: nothing at all ──
{
  const bare: EngineOption[] = [
    { engine: "openai", model: null, honoured: true, languages: ["fr"] },
    { engine: "xai", model: null, honoured: true, languages: ["fr"] },
  ];
  const html = unescape(
    renderToStaticMarkup(
      h(EngineChoiceRow, {
        label: "R",
        options: bare,
        choice: { engine: "xai", model: null },
        onChange() {},
        warning: null,
      }),
    ),
  );
  assert.doesNotMatch(
    html,
    / — |data-cost|data-prices-note|prix inconnu/,
    "no key → no price, no line",
  );
  ok(
    "EngineChoiceRow without the `cost` key: no price, no « prix inconnu », no line",
  );
}

// ── 2b. The « Moteur vocal » select (reception's described admin fields): the same formatter ──
// (VoiceAdminFields' markup before the voice module; now the kit's descriptors: the select's options, the compact
// list = the notes price.<id> in order, the line = the note prices-note with its « Finance » link.)
const section2b = (async () => {
  const render = async (props: { engineCosts?: Record<string, unknown>; asUserId?: string }): Promise<AdminFieldSet> =>
    (await kitDescriptors({ voice: DEFAULT_VOICE as never, engineCosts: props.engineCosts, asUserId: props.asUserId ?? null })).set;
  const fr = messagesFor("fr").AdminEngine as Record<string, string>;
  const texts = (set: AdminFieldSet) => {
    const f = field(set, "engine");
    assert.ok(f && f.type === "select", "the « Moteur vocal » select rendered");
    return f.options.map((o) => o.label);
  };
  const priceIds = (set: AdminFieldSet) => set.fields.filter((f) => f.id.startsWith("price.")).map((f) => f.id);
  const NAMES = [
    fr.optionOpenaiDefault!,
    fr.optionOpenai21!,
    fr.optionGemini!,
    fr.optionXai!,
  ];
  // No costs (before the fetch answers / a failed fetch): the select renders normally, no price, no line.
  const pending = await render({});
  assert.deepEqual(texts(pending), NAMES);
  assert.equal(field(pending, "prices-note"), undefined, "no costs → no line");
  assert.doesNotMatch(JSON.stringify(pending), /prix inconnu/);
  // With costs: the SAME labels as EngineChoiceRow (one formatter).
  const priced = await render({
    engineCosts: {
      "openai-2.1": FLOOR,
      gemini: SMALL_FLOOR,
      xai: PUBLISHED,
      "openai-default": STORED_FLOOR,
    },
    asUserId: "u1",
  });
  // #684: SHORT option labels (no « audio seul, hors contexte », no stored suffix: the line / the list carry them).
  assert.deepEqual(texts(priced), [
    `${fr.optionOpenaiDefault} — ${formatUsdPerMinute(0.05, "fr")} / min`,
    `${fr.optionOpenai21} — dès ≈ ${formatUsdPerMinute(0.048, "fr")} / min`,
    `${fr.optionGemini} — dès ≈ ${formatUsdPerMinute(0.014, "fr")} / min`,
    `${fr.optionXai} — ${formatUsdPerMinute(0.08, "fr")} / min`,
  ]);
  assert.ok(
    texts(priced).every((t) => !/audio seul|grille de coûts/.test(t)),
    "options: short",
  );
  // The short label per kind, fr / en / he.
  const SHORT: Record<
    AdminLocale,
    { floor: (x: string) => string; plain: (x: string) => string }
  > = {
    fr: { floor: (x) => `dès ≈ ${x} / min`, plain: (x) => `${x} / min` },
    en: { floor: (x) => `from ≈ ${x} / min`, plain: (x) => `${x} / min` },
    he: { floor: (x) => `החל מ-≈ ${x} לדקה`, plain: (x) => `${x} לדקה` },
  };
  for (const l of LOCALES) {
    const x = (n: number) => formatUsdPerMinute(n, l);
    assert.equal(
      engineCostLabel(FLOOR, l, "short"),
      SHORT[l].floor(x(0.048)),
      `${l} short floor`,
    );
    assert.equal(
      engineCostLabel(PUBLISHED, l, "short"),
      SHORT[l].plain(x(0.08)),
      `${l} short published`,
    );
    assert.equal(
      engineCostLabel(STORED, l, "short"),
      SHORT[l].plain(x(0.09)),
      `${l} short stored`,
    );
    assert.equal(
      engineCostLabel(null, l, "short"),
      EXPECTED[l].unknown,
      `${l} short null`,
    );
    assert.equal(
      engineCostLabel(undefined, l, "short"),
      null,
      `${l} short absent`,
    );
    assert.equal(
      engineCostLabel(STORED, l, "compact"),
      EXPECTED[l].stored(x(0.09)),
      `${l} compact stored keeps its suffix`,
    );
    assert.equal(
      engineCostLabel(FLOOR, l, "compact"),
      SHORT[l].floor(x(0.048)),
      `${l} compact floor`,
    );
    // The full wording is unchanged (EngineChoiceRow, the banner).
    assert.equal(
      engineCostLabel(FLOOR, l),
      EXPECTED[l].floor(x(0.048)),
      `${l} full floor unchanged`,
    );
  }
  // #684: the COMPACT list, before the line: one row per priced option, the options' order, short names, the same figures.
  const listRows = (set: AdminFieldSet) =>
    priceIds(set)
      .filter((id) => id !== "price.openai-live")
      .map((id) => {
        const k = id.slice("price.".length) as keyof typeof ENGINE_SHORT_NAME;
        const t = noteText(field(set, id));
        const name = ENGINE_SHORT_NAME[k];
        assert.ok(t.startsWith(`${name} `), `${id}: starts with its short name (${t})`);
        return { id: k as string, name, price: t.slice(name.length + 1) };
      });
  const rows = listRows(priced);
  assert.deepEqual(
    rows.map((r) => [r.id, r.name]),
    [
      ["openai-default", "OpenAI (par défaut)"],
      ["openai-2.1", "OpenAI 2.1"],
      ["gemini", "Gemini"],
      ["xai", "Grok"],
    ],
    "rows in the options' order, short names from ENGINE_SHORT_NAME",
  );
  assert.deepEqual(
    Object.keys(ENGINE_SHORT_NAME),
    ["openai-default", "openai-2.1", "gemini", "xai"],
    "one short name per option",
  );
  /** The list's problems against the options (empty = the same figures). */
  const listProblems = (list: typeof rows, options: string[]) =>
    list.flatMap((r, i) => {
      const fig = /\d+,\d+/.exec(r.price)?.[0];
      return fig && options[i]!.includes(fig)
        ? []
        : [`${r.id}: ${r.price} ≠ ${options[i]}`];
    });
  assert.deepEqual(
    listProblems(
      rows.filter((r) => r.id !== "openai-default"),
      texts(priced).slice(1),
    ),
    [],
  );
  assert.equal(
    rows[0]!.price,
    EXPECTED.fr.stored(formatUsdPerMinute(0.05, "fr")),
    "the stored row keeps its suffix in the list",
  );
  assert.equal(
    rows[1]!.price,
    `dès ≈ ${formatUsdPerMinute(0.048, "fr")} / min`,
  );
  assert.equal(rows[3]!.price, `${formatUsdPerMinute(0.08, "fr")} / min`);
  // Mutant: a row with a different figure → RED.
  assert.ok(
    listProblems(
      [{ ...rows[3]!, price: "0,09 $US / min" }],
      [texts(priced)[3]!],
    ).length > 0,
    "RED: a list figure that differs from its option",
  );
  // The list sits before the line; nothing without keys.
  const order = priced.fields.map((f) => f.id);
  assert.ok(
    order.indexOf("price.openai-default") >= 0 && order.indexOf("price.xai") < order.indexOf("prices-note"),
    "the list before the line",
  );
  assert.deepEqual(priceIds(pending), [], "no keys → no list");
  // The line under it, « Finance » linked to the account.
  const line = field(priced, "prices-note");
  assert.ok(line && line.type === "note");
  assert.match(line.text, /^Prix du moteur seul/);
  assert.deepEqual(line.link, { href: "/admin/users/u1/finance", label: "Finance" });
  assert.equal(line.after, ".");
  // One formatter, two callers: both import lib/admin-engine-cost.ts; the copy lives only there.
  const strip = (x: string) =>
    x.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
  assert.match(
    read("components/bricks/voice/reception-admin-fields.ts"),
    /from "@\/lib\/admin-engine-cost"/,
  );
  assert.match(
    read("app/admin/engine-override/engine-ui.ts"),
    /from "@\/lib\/admin-engine-cost"/,
  );
  const copyHomes = [
    "app/admin/engine-override/engine-ui.ts",
    "app/admin/engine-override/EngineChoiceRow.tsx",
    "components/bricks/voice/reception-admin-fields.ts",
    "lib/admin-engine-cost.ts",
  ].filter((f) => strip(read(f)).includes("réglé dans la grille de coûts"));
  assert.deepEqual(
    copyHomes,
    ["lib/admin-engine-cost.ts"],
    "the label copy lives in one module",
  );
  ok(
    "« Moteur vocal » select: SHORT option labels + the compact list (order, names, same figures, mutant RED) through the same formatter (no costs → names alone, no line), stored wins; the line + Finance link; the copy in ONE module",
  );
})();

// ── 2c. The reception select's costs: the catalogue response, the mapping, the fetch ──
const fetchChecks = (async () => {
  // THE mapping, pinned: the 4 options ↔ the catalogue's reception (engine, model).
  assert.deepEqual(RECEPTION_OPTION_MATCH, {
    "openai-default": { engine: "openai", model: null },
    "openai-2.1": { engine: "openai", model: "gpt-realtime-2.1" },
    gemini: { engine: "gemini", model: null },
    xai: { engine: "xai", model: null },
  });
  const catalogueBody = (costs: Record<string, unknown>) => ({
    engineOptions: {
      reception: {
        options: [
          {
            engine: "openai",
            model: null,
            honoured: true,
            languages: [],
            ...("o" in costs ? { cost: costs.o } : {}),
          },
          {
            engine: "openai",
            model: "gpt-realtime-2.1",
            honoured: true,
            languages: [],
            ...("o21" in costs ? { cost: costs.o21 } : {}),
          },
          {
            engine: "gemini",
            model: null,
            honoured: true,
            languages: [],
            ...("g" in costs ? { cost: costs.g } : {}),
          },
          {
            engine: "xai",
            model: null,
            honoured: true,
            languages: [],
            ...("x" in costs ? { cost: costs.x } : {}),
          },
          {
            engine: "gemini",
            model: "gemini-other",
            honoured: false,
            languages: [],
            cost: PUBLISHED,
          },
        ],
      },
    },
  });
  const good = catalogueBody({
    o: null,
    o21: FLOOR,
    g: SMALL_FLOOR,
    x: PUBLISHED,
  });
  const want = {
    "openai-default": null,
    "openai-2.1": FLOOR,
    gemini: SMALL_FLOOR,
    xai: PUBLISHED,
  };
  assert.deepEqual(
    receptionEngineCosts(good),
    want,
    "each option gets its own match's cost",
  );
  // Mutant: a mismatched mapping (2.1 read off the default) → RED.
  const mismatched = {
    ...want,
    "openai-2.1": (
      good.engineOptions.reception.options[0] as { cost?: unknown }
    ).cost,
  };
  assert.notDeepEqual(
    mismatched,
    receptionEngineCosts(good),
    "RED: a mismatch is caught",
  );
  assert.deepEqual(
    receptionEngineCosts(catalogueBody({})),
    {},
    "keys absent → no cost keys (no price at all)",
  );
  assert.equal(receptionEngineCosts({}), null);

  // The fetch (a fake counting calls): good → the costs; failures → null.
  let calls = 0;
  const fake = (make: () => Promise<Response>) =>
    (async (url: unknown) => {
      calls++;
      assert.equal(url, RECEPTION_COSTS_URL);
      return make();
    }) as unknown as typeof fetch;
  assert.deepEqual(
    await loadReceptionEngineCosts(
      fake(async () => new Response(JSON.stringify(good), { status: 200 })),
    ),
    want,
  );
  for (const [what, f] of [
    [
      "network",
      fake(async () => {
        throw new Error("offline");
      }),
    ],
    ["non-200", fake(async () => new Response("{}", { status: 500 }))],
    ["403", fake(async () => new Response("{}", { status: 403 }))],
    ["bad JSON", fake(async () => new Response("not json", { status: 200 }))],
  ] as const) {
    assert.equal(
      await loadReceptionEngineCosts(f),
      null,
      `${what} → null (no prices)`,
    );
  }
  assert.equal(calls, 5);

  // An ADMIN with a FAILING fetch: the select works (4 options, selectable), no price, no line.
  // (The described admin fields over the kit's own fetch: VoiceAdminFields was handed loadReceptionEngineCosts' result.)
  const adminSet = async (o: { engineCosts?: Record<string, unknown>; catalogueBody?: unknown }) =>
    (await kitDescriptors({ voice: DEFAULT_VOICE as never, ...o })).set;
  const fr = messagesFor("fr").AdminEngine as Record<string, string>;
  const selectOf = (set: AdminFieldSet) => {
    const f = field(set, "engine");
    assert.ok(f && f.type === "select", "the « Moteur vocal » select");
    return f.options;
  };
  const failed = await adminSet({});
  assert.deepEqual(
    selectOf(failed).map((o) => o.label),
    [fr.optionOpenaiDefault, fr.optionOpenai21, fr.optionGemini, fr.optionXai],
    "failed fetch: the names alone",
  );
  assert.ok(
    selectOf(failed).every((o) => !("disabled" in o)),
    "failed fetch: every option selectable",
  );
  assert.ok(
    selectOf(failed).every((o) => !/ — /.test(o.label)),
    "failed fetch: no price in the select",
  );
  assert.doesNotMatch(
    JSON.stringify(failed),
    /prix inconnu|"prices-note"/,
    "failed fetch: no price, no line",
  );
  // Mutant: a failure turned into all-null costs → « prix inconnu » shows → RED.
  const failureAsNull = await adminSet({
    engineCosts: {
      "openai-default": null,
      "openai-2.1": null,
      gemini: null,
      xai: null,
    },
  });
  assert.match(
    JSON.stringify(failureAsNull),
    /prix inconnu/,
    "RED: a failure shown as « prix inconnu » is caught",
  );
  // An ADMIN with a good response → the labels.
  const goodRender = await adminSet({ catalogueBody: good });
  const goodLabels = selectOf(goodRender).map((o) => o.label).join("\n");
  assert.match(
    goodLabels,
    new RegExp(
      `${fr.optionXai!.replace(/[()]/g, "\\$&")} — 0,08\\s\\$US / min`,
    ),
  );
  assert.match(
    goodLabels,
    new RegExp(
      `${fr.optionOpenaiDefault!.replace(/[()]/g, "\\$&")} — prix inconnu`,
    ),
  );
  assert.ok(field(goodRender, "prices-note"), "the line");

  const Intl_ = NextIntlClientProvider as unknown as ComponentType<{
    locale: string;
    messages: unknown;
    timeZone?: string;
    children?: ReactNode;
  }>;
  // A TENANT render makes ZERO requests to the catalogue; the fetch lives only in the admin-only component.
  const realFetch = globalThis.fetch;
  let tenantCalls = 0;
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
    if (String(args[0]).includes(RECEPTION_COSTS_URL)) tenantCalls++;
    return new Response("{}", { status: 403 });
  }) as typeof fetch;
  try {
    for (const engine of ["openai", "gemini", "xai"] as const) {
      renderToStaticMarkup(
        h(
          Intl_,
          { locale: "fr", messages: messagesFor("fr"), timeZone: "UTC" },
          h(ReceptionVoiceModule, {
            value: hydrateVoice(null),
            onChange() {},
            isAdmin: false,
            choice: tenantVoiceChoice(DEFAULT_VOICE, engine),
          }),
        ),
      );
    }
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(tenantCalls, 0, "a tenant render requests the catalogue");
  const strip = (x: string) =>
    x.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
  /** Shared-code files that load the costs (empty = the fetch lives only in the admin-only component). */
  const sharedLoaders = (files: Record<string, string>) =>
    Object.entries(files)
      .filter(([, src]) =>
        /reception-engine-costs|api\/admin\/product-catalogue/.test(strip(src)),
      )
      .map(([f]) => f);
  const SHARED = [
    "components/bricks/voice/ReceptionVoiceModule.tsx",
    "components/voice-module-adapters/reception.ts",
    "components/bricks/voice/voice-ui.ts",
    "app/[locale]/dashboard/config-form.tsx",
  ];
  const shared = Object.fromEntries(SHARED.map((f) => [f, read(f)]));
  assert.deepEqual(
    sharedLoaders(shared),
    [],
    "a shared file loads the catalogue costs",
  );
  assert.match(
    read("components/bricks/voice/reception-admin-fields.ts"),
    /from "\.\/reception-engine-costs"/,
    "presence: the admin kit loads them",
  );
  // Mutant: the fetch moved to shared code → RED.
  assert.deepEqual(
    sharedLoaders({
      ...shared,
      "components/bricks/voice/ReceptionVoiceModule.tsx":
        shared["components/bricks/voice/ReceptionVoiceModule.tsx"] +
        '\nimport { loadReceptionEngineCosts } from "./reception-engine-costs";',
    }),
    ["components/bricks/voice/ReceptionVoiceModule.tsx"],
    "RED: the fetch in shared code",
  );
  ok(
    "reception select costs: the 4 matches pinned (mismatch RED); fetch good → labels, failures (network / 500 / 403 / bad JSON) → no price, no line, options selectable (failure as « prix inconnu » RED); a tenant render: 0 catalogue requests, the loader only in the admin kit (moved to shared code RED)",
  );
})();

// ── 3. One source: the dropdown files never compute a price ───────────
{
  const FILES = [
    "app/admin/engine-override/engine-ui.ts",
    "app/admin/engine-override/EngineChoiceRow.tsx",
    "app/admin/engine-override/ProductCatalogueForm.tsx",
    "app/admin/users/[userId]/EngineOverrideLine.tsx",
    "lib/admin-engine-cost.ts",
    "components/bricks/voice/reception-admin-fields.ts",
    "components/bricks/voice/reception-engine-costs.ts",
    "components/vox/EngineSelect.tsx",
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
          h(ReceptionVoiceModule, {
            value: hydrateVoice(null),
            onChange() {},
            isAdmin: false,
            choice: tenantVoiceChoice(DEFAULT_VOICE, engine),
          }),
        ),
      );
      assert.match(
        html,
        /role="radio"[^>]*data-voice-id=|data-voice-id=[^>]*role="radio"/,
        `${l} ${engine}: the reception picker (the module's cards) rendered`,
      );
      assert.doesNotMatch(
        text(html),
        PRICE_ON_SCREEN,
        `reception voice module ${l} ${engine} shows a price`,
      );
      assert.doesNotMatch(
        html,
        /data-prices-note|Prix du moteur seul|Engine price only/,
        `reception voice module ${l} ${engine}: the admin line`,
      );
      rendered++;
    }
  }
  // The vox EngineSelect is PRICE-FREE (VP's final scope: prices on three admin places only). The TENANT
  // route never carries `cost` (#680 @ 40d5d019): no key → no price, no « prix inconnu », no line.
  const voxRender = (choice: typeof MOCK_ENGINE_CHOICE) =>
    unescape(
      renderToStaticMarkup(
        h(
          VoxIntlProvider,
          { locale: "fr", messages: voxMessages("fr") },
          h(EngineSelect, {
            engineChoice: choice,
            value: "auto",
            onChange() {},
            servedNow: servedNow(MOCK_BY_OPTION, "fr"),
          }),
        ),
      ),
    );
  const tenantVox = voxRender(MOCK_ENGINE_CHOICE);
  assert.ok(
    MOCK_ENGINE_CHOICE.options.every((o) => !("cost" in o)),
    "the tenant mock carries no cost key",
  );
  /** The tenant rule's problems (empty = right). */
  const tenantProblems = (html: string) => [
    ...(/data-prices-note/.test(html) ? ["a tenant render with a line"] : []),
    ...(PRICE_ON_SCREEN.test(text(html))
      ? ["a tenant render with a price"]
      : []),
  ];
  assert.deepEqual(tenantProblems(tenantVox), []);
  assert.deepEqual(
    tenantProblems(
      tenantVox.replace(
        "</select>",
        '</select><p class="vx-note" data-prices-note>x</p>',
      ),
    ),
    ["a tenant render with a line"],
    "RED: a tenant render with a line",
  );
  // Price-free by design: even options carrying `cost` (the admin-viewer route's shape) render no price.
  const withKeys = voxRender({
    ...MOCK_ENGINE_CHOICE,
    options: MOCK_ENGINE_CHOICE.options.map((o) => ({ ...o, cost: PUBLISHED })),
  } as typeof MOCK_ENGINE_CHOICE);
  assert.deepEqual(
    tenantProblems(withKeys),
    [],
    "the vox select never reads `cost`",
  );
  assert.doesNotMatch(
    read("components/vox/EngineSelect.tsx"),
    /admin-engine-cost|\.cost\b/,
    "EngineSelect does not import the price formatter",
  );
  // Presence control: every admin label trips the same detector.
  for (const l of LOCALES)
    for (const c of [STORED, PUBLISHED, FLOOR, null])
      assert.match(
        withCostLabel("X", c, l),
        PRICE_ON_SCREEN,
        `${l} ${JSON.stringify(c)}: the detector sees it`,
      );
  ok(
    `customer pickers price-free: ${rendered} renders (vox EngineSelect fr/en + reception voice module × 3 engines fr/en/he), no line; presence: every admin label trips the detector`,
  );
}

Promise.all([section2b, fetchChecks]).then(
  () =>
    console.log(
      `admin-engine-prices: all assertions passed (${passed} groups)`,
    ),
  (e: unknown) => {
    console.error(e);
    process.exit(1);
  },
);

// COMPILE-TIME, no drift: the FE's EngineCost must accept every value of tamaraVlad's server type
// (#680, lib/finance/rates.ts PerMinuteDisplay). If his type gains a shape ours can't read, tsc fails here.
const _everyServerCostIsReadable = (c: PerMinuteDisplay): EngineCost => c;
void _everyServerCostIsReadable;
