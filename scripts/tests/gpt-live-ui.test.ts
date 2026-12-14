// #671 GPT-Live, the ADMIN screens:
//   1. the account page's switch: on / off / not servable (disabled + the
//      reason as text) / a refused save (the server's reason near it); its
//      price from the server's `cost` (« prix inconnu » for null), never typed;
//      the VP line always under it; saving sends `realtimeProvider` ALONE;
//   2. the reception « Moteur vocal » block: ONE line: off → the pointer
//      (a real link to the account page's switch); on → the notice; on + the
//      select changed → the leaving line; no account viewed → nothing; and
//      GPT-Live's price row last in the compact list;
//   3. never on a tenant page: the tenant reception picker renders nothing of
//      it (presence control: the admin block does), and only admin files
//      import its copy.
// Mock data only, no network, no DB.
// Run with:  npx tsx scripts/tests/gpt-live-ui.test.ts
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { NextIntlClientProvider } from "next-intl";
import { createElement, type ComponentType, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { GptLiveSwitch, saveGptLive } from "../../app/admin/users/[userId]/GptLiveSwitch";
import { formatUsdPerMinute, type EngineCost } from "../../app/admin/engine-override/engine-ui";
import { VoiceAdminFields } from "../../components/bricks/voice/VoiceAdminFields";
import { VoiceBrick } from "../../components/bricks/voice/VoiceBrick";
import { receptionGptLive } from "../../components/bricks/voice/reception-engine-costs";
import { hydrateVoice } from "../../components/bricks/voice/voice-ui";
import { GPT_LIVE_ADMIN_LINE, GPT_LIVE_COPY, type GptLiveBanner } from "../../lib/gpt-live-copy";
import { tenantVoiceChoice } from "../../lib/voice/choice";
import { DEFAULT_VOICE } from "../../lib/voice/contract";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const messagesFor = (l: string) => JSON.parse(read(`messages/${l}.json`));
const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const unescape = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const text = (html: string) => unescape(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");

let passed = 0;
const ok = (what: string) => {
  passed++;
  console.log(`  ✓ ${what}`);
};

const COST: EngineCost = { usdPerMinute: 0.05, source: "code", kind: "published" };
const ON: GptLiveBanner = { on: true, servable: true, cost: COST };
const OFF: GptLiveBanner = { on: false, servable: true, cost: COST };
const HEBREW: GptLiveBanner = { on: false, servable: false, reason: "language", cost: COST };
// text() collapses every whitespace (the currency format's no-break space included): the expected strings likewise.
const PRICE = `${formatUsdPerMinute(0.05, "fr")} / min`.replace(/\s+/g, " ");

// ── 1. The switch ────────────────────────────────────────────────────────
const sw = (state: GptLiveBanner, initialError: string | null = null) =>
  unescape(renderToStaticMarkup(h(GptLiveSwitch, { userId: "u1", state, initialError })));
{
  const on = sw(ON);
  assert.match(on, /role="switch"/);
  assert.match(on, /checked=""/);
  assert.match(on, /aria-checked="true"/);
  assert.doesNotMatch(on, /disabled=""/);
  assert.ok(text(on).includes(GPT_LIVE_COPY.switchLabel), "a visible label");
  assert.ok(text(on).includes(`${PRICE} ${GPT_LIVE_COPY.priceSuffix}`), "the price from the server's cost + the suffix");
  assert.ok(text(on).includes(GPT_LIVE_ADMIN_LINE.fr), "the VP line");
  assert.match(on, /id="gpt-live"/, "the anchor the pointer links to");
  const off = sw(OFF);
  assert.doesNotMatch(off, /checked=""/);
  assert.match(off, /aria-checked="false"/);
  assert.ok(text(off).includes(GPT_LIVE_ADMIN_LINE.fr), "the VP line also when off");
  const he = sw(HEBREW);
  assert.match(he, /disabled=""/, "Hebrew: disabled");
  assert.ok(text(he).includes(GPT_LIVE_COPY.notServable.language), "the reason as text");
  assert.match(he, /aria-describedby="gpt-live-reason"/);
  // On but no longer servable (a tenant moved to Hebrew): it can still be switched OFF.
  assert.doesNotMatch(sw({ ...HEBREW, on: true }), /disabled=""/);
  assert.ok(text(sw({ ...ON, cost: null })).includes("prix inconnu"), "no figure → « prix inconnu », never a typed number");
  const err = sw(ON, GPT_LIVE_COPY.saveError.engine_language_unsupported);
  assert.match(err, /role="alert"/);
  assert.ok(text(err).includes(GPT_LIVE_COPY.saveError.engine_language_unsupported));
  assert.match(err, /checked=""/, "a refused save: the state shown stays the server's");
  ok("switch: on / off / Hebrew (disabled + reason) / on-not-servable can go off / null cost / an error kept near it");
}

async function saves() {
  const calls: Array<{ url: string; body: unknown }> = [];
  const fake = (status: number, json: unknown) =>
    (async (url: string, init?: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify(json), { status });
    }) as typeof fetch;
  assert.equal(await saveGptLive(fake(200, {}), "u 1", true), null);
  assert.deepEqual(calls.at(-1), { url: "/api/admin/configs/u%201", body: { realtimeProvider: "openai_live" } }, "ALONE in the body");
  assert.equal(await saveGptLive(fake(200, {}), "u1", false), null);
  assert.deepEqual(calls.at(-1)!.body, { realtimeProvider: "openai" });
  assert.equal(await saveGptLive(fake(409, { error: "engine_language_unsupported" }), "u1", true), GPT_LIVE_COPY.saveError.engine_language_unsupported);
  assert.equal(await saveGptLive(fake(500, { error: "x" }), "u1", true), GPT_LIVE_COPY.saveError.generic(500));
  const down = (async () => {
    throw new Error("down");
  }) as unknown as typeof fetch;
  assert.equal(await saveGptLive(down, "u1", true), GPT_LIVE_COPY.saveError.network);
  ok("save: realtimeProvider alone (on / off); 409 / 500 / network → readable lines");
}

// ── 2. The reception block ───────────────────────────────────────────────
const Intl_ = NextIntlClientProvider as unknown as ComponentType<{ locale: string; messages: unknown; timeZone?: string; children?: ReactNode }>;
const costs = { "openai-default": COST, "openai-2.1": COST, gemini: COST, xai: COST };
const block = (gptLive: GptLiveBanner | null, value = DEFAULT_VOICE, asUserId: string | null = "u1") =>
  unescape(
    renderToStaticMarkup(
      h(Intl_, { locale: "fr", messages: messagesFor("fr"), timeZone: "UTC" }, h(VoiceAdminFields, { value, onPatch() {}, primaryLanguage: "fr", asUserId, engineCosts: costs, gptLive })),
    ),
  );
const under = (html: string) => {
  const i = html.indexOf("data-gpt-live-under-select");
  return i < 0 ? "" : html.slice(i, html.indexOf("</p>", i));
};
{
  const off = under(block(OFF));
  assert.ok(off.includes(GPT_LIVE_COPY.pointer), "off → the pointer");
  assert.match(off, /href="\/admin\/users\/u1#gpt-live"/, "a real link to the switch");
  assert.ok(!off.includes(GPT_LIVE_COPY.notice) && !off.includes(GPT_LIVE_COPY.leaving), "one line");
  const on = under(block(ON));
  assert.ok(on.includes(GPT_LIVE_COPY.notice), "on → the notice");
  assert.ok(!on.includes(GPT_LIVE_COPY.pointer), "not the pointer too");
  assert.match(on, /aria-live="polite"/);
  assert.equal(under(block(null)), "", "no state → nothing");
  assert.equal(under(block(ON, DEFAULT_VOICE, null)), "", "no account viewed → nothing");
  ok("under the select: off → pointer (link to #gpt-live); on → notice; one line; nothing without a state / an account");
}
{
  // The leaving line: the select changed AFTER the form opened. A client state change can't be driven in a static
  // render, so the rule is pinned on its inputs: the opened option vs the current one (the source holds the comparison).
  const src = read("components/bricks/voice/VoiceAdminFields.tsx");
  assert.match(src, /const \[openedOption\] = useState\(option\)/);
  assert.match(src, /option !== openedOption \? \(\s*<span data-gpt-live-leaving/);
  assert.ok(GPT_LIVE_COPY.leaving.includes("quitte GPT-Live"));
  ok("leaving line: shown when the select differs from the option the form opened with (on accounts on GPT-Live)");
}
{
  const html = block(ON);
  const list = html.slice(html.indexOf("data-engine-price-list"), html.indexOf("</ul>", html.indexOf("data-engine-price-list")));
  const rows = [...list.matchAll(/data-engine-price="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(rows.at(-1), "openai-live", "last in the list");
  assert.ok(text(list).includes(`${GPT_LIVE_COPY.name} ≈`) || text(list).includes(`${GPT_LIVE_COPY.name} ${PRICE}`), "name + price");
  assert.ok(text(list).includes(`${PRICE} ${GPT_LIVE_COPY.priceSuffix}`));
  const select = html.slice(html.lastIndexOf("<select", html.indexOf('value="openai-default"')), html.indexOf("</select>", html.indexOf('value="openai-default"')));
  assert.doesNotMatch(select, /GPT-Live|openai-live/, "not a select option");
  assert.ok(text(block({ ...ON, cost: null })).includes(`${GPT_LIVE_COPY.name} prix inconnu`), "no figure → « prix inconnu »");
  assert.doesNotMatch(block(null), /data-engine-price="openai-live"/, "no state → no row");
  ok("price row: last in the compact list, the server's figure + suffix, not a select option, « prix inconnu » for null");
}
{
  assert.deepEqual(receptionGptLive({ gptLive: { on: true, servable: true, cost: COST } }), ON);
  assert.deepEqual(receptionGptLive({ gptLive: { on: false, servable: false, reason: "language", cost: null } }), { ...HEBREW, cost: null });
  for (const bad of [null, {}, { gptLive: null }, { gptLive: { on: "yes", servable: true } }, { gptLive: { on: true } }]) assert.equal(receptionGptLive(bad), null);
  ok("the loader's parse: a usable state or null");
}

// ── 3. Never on a tenant page ────────────────────────────────────────────
{
  for (const engine of ["openai", "gemini", "xai"] as const) {
    const html = renderToStaticMarkup(
      h(Intl_, { locale: "fr", messages: messagesFor("fr"), timeZone: "UTC" }, h(VoiceBrick, { value: hydrateVoice(null), onChange() {}, isAdmin: false, choice: tenantVoiceChoice(DEFAULT_VOICE, engine) })),
    );
    assert.match(html, /role="radio"/, "sensor: the tenant picker rendered");
    assert.doesNotMatch(text(html), /GPT-Live|gpt-live|modèle de fond/, `tenant ${engine}: nothing of GPT-Live`);
  }
  // Presence: the admin block DOES trip the detector.
  assert.match(text(block(OFF)), /GPT-Live/);
  // Only admin files import the copy.
  const importers: string[] = [];
  const walk = (dir: string) => {
    for (const n of readdirSync(dir)) {
      if (n === "node_modules" || n.startsWith(".")) continue;
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(n) && /gpt-live-copy/.test(readFileSync(p, "utf8"))) importers.push(relative(ROOT, p));
    }
  };
  for (const d of ["app", "components", "lib"]) walk(join(ROOT, d));
  assert.deepEqual(importers.sort(), [
    "app/admin/engine-override/engine-ui.ts",
    "app/admin/users/[userId]/EngineOverrideLine.tsx",
    "app/admin/users/[userId]/GptLiveSwitch.tsx",
    "components/bricks/voice/VoiceAdminFields.tsx",
    "components/bricks/voice/reception-engine-costs.ts",
    "lib/gpt-live.ts",
  ]);
  ok("never on a tenant page: the tenant picker × 3 engines shows nothing (presence: the admin block does); only admin files import the copy");
}

saves().then(
  () => console.log(`gpt-live-ui: all assertions passed (${passed} groups)`),
  (e: unknown) => {
    console.error(e);
    process.exit(1);
  },
);
