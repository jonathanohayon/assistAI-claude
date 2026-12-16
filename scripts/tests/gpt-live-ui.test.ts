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
import { GPT_LIVE_ADMIN_LINE, GPT_LIVE_COPY, GPT_LIVE_SERVED, gptLivePriceLabel, gptLiveUnderSelect, type GptLiveBanner } from "../../lib/gpt-live-copy";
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
const sw = (state: GptLiveBanner, initialError: string | null = null, served = true) =>
  unescape(renderToStaticMarkup(h(GptLiveSwitch, { userId: "u1", state, initialError, served })));
{
  const on = sw(ON);
  assert.match(on, /<button[^>]*role="switch"[^>]*>/, "THE switch (components/bricks/Switch.tsx)");
  assert.match(on, /aria-checked="true"/);
  assert.match(on, /aria-labelledby="gpt-live-label"/, "named by its visible label");
  assert.doesNotMatch(on, /disabled=""/);
  assert.ok(text(on).includes(GPT_LIVE_COPY.switchLabel), "a visible label");
  assert.ok(text(on).includes(`${PRICE} ${GPT_LIVE_COPY.priceSuffix}`), "the price from the server's cost + the suffix");
  assert.ok(text(on).includes(GPT_LIVE_ADMIN_LINE.fr), "the VP line");
  assert.match(on, /id="gpt-live"/, "the anchor the pointer links to");
  const off = sw(OFF);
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
  assert.match(err, /aria-checked="true"/, "a refused save: the state shown stays the server's");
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

{
  // VP 15/12: until the worker serves GPT-Live, the switch can't be turned ON (it can be turned off), and says so.
  assert.equal(GPT_LIVE_SERVED, false, "today: the worker doesn't serve GPT-Live yet (flipped by a one-line PR after its release)");
  const offNotServed = sw(OFF, null, false);
  assert.match(offNotServed, /disabled=""/, "not served: off can't be turned on");
  assert.ok(text(offNotServed).includes(GPT_LIVE_COPY.notServedYet), "and says why");
  const onNotServed = sw(ON, null, false);
  assert.doesNotMatch(onNotServed, /disabled=""/, "not served: on can still be turned OFF");
  assert.ok(!text(onNotServed).includes(GPT_LIVE_COPY.notServedYet));
  // Presence: served → off is switchable, no line.
  assert.doesNotMatch(sw(OFF, null, true), /disabled=""/);
  assert.ok(!text(sw(OFF, null, true)).includes(GPT_LIVE_COPY.notServedYet));
  // The default prop IS the constant.
  assert.match(unescape(renderToStaticMarkup(h(GptLiveSwitch, { userId: "u1", state: OFF }))), /disabled=""/, "the default follows GPT_LIVE_SERVED (false)");
  // Voice v2 block D: the voice follows the call's language; the pace is now adjustable (no « non réglable »).
  assert.equal(GPT_LIVE_ADMIN_LINE.fr, "Expérimental : voix choisie d'après la langue de l'appel et la voix du compte, phrases parfois reformulées, pas d'hébreu.");
  for (const l of ["fr", "en", "he"] as const) assert.ok(!/non réglable|not adjustable|אינו ניתן לכוונון|deux voix|two voices/.test(GPT_LIVE_ADMIN_LINE[l]), `${l}: the old claims are gone`);
  ok("not served yet: off disabled + « Pas encore actif … », on can go off; served: switchable; the VP line = block D");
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
const blockSaved = (gptLive: GptLiveBanner | null, value: typeof DEFAULT_VOICE, savedValue: typeof DEFAULT_VOICE) =>
  unescape(
    renderToStaticMarkup(
      h(Intl_, { locale: "fr", messages: messagesFor("fr"), timeZone: "UTC" }, h(VoiceAdminFields, { value, savedValue, onPatch() {}, primaryLanguage: "fr", asUserId: "u1", engineCosts: costs, gptLive })),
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
  // The ONE line, as a pure decision: every input combination (+ the mutants it rules out).
  const st = (on: boolean): GptLiveBanner => ({ ...ON, on });
  const cases: Array<[GptLiveBanner | null, string | null, string, string, ReturnType<typeof gptLiveUnderSelect>]> = [
    [null, "u1", "gemini", "gemini", null],
    [st(true), null, "gemini", "xai", null],
    [st(true), "", "gemini", "xai", null],
    [st(false), "u1", "openai-default", "openai-default", "pointer"],
    [st(false), "u1", "gemini", "openai-default", "pointer"], // off: never « leaving », whatever the select
    [st(true), "u1", "openai-default", "openai-default", "notice"],
    [st(true), "u1", "gemini", "openai-default", "leaving"],
    [st(true), "u1", "openai-2.1", "openai-default", "leaving"],
  ];
  for (const [gptLive, asUserId, option, savedOption, want] of cases)
    assert.equal(gptLiveUnderSelect({ gptLive, asUserId, option, savedOption }), want, JSON.stringify({ on: gptLive?.on, asUserId, option, savedOption }));
  // After a save that LEFT GPT-Live: the state is re-read as off and the saved option is the new one → the pointer.
  assert.equal(gptLiveUnderSelect({ gptLive: st(false), asUserId: "u1", option: "gemini", savedOption: "gemini" }), "pointer");
  // …then picking back the old option: still off → the pointer, never « Les appels utilisent GPT-Live ».
  assert.equal(gptLiveUnderSelect({ gptLive: st(false), asUserId: "u1", option: "openai-default", savedOption: "gemini" }), "pointer");
  ok("under-select decision: every combination; after a save that left GPT-Live → the pointer, never a stale « leaving » / notice");

  // The render follows it, driven by the SAVED voice (VoiceBrick savedValue): the select ≠ the saved engine → « leaving ».
  const gemini = { ...DEFAULT_VOICE, engine: "gemini" as const, advanced: { ...DEFAULT_VOICE.advanced, model: null } };
  const leaving = under(blockSaved(ON, gemini, DEFAULT_VOICE));
  assert.ok(leaving.includes(GPT_LIVE_COPY.leaving), "on + the select changed since the save → leaving");
  assert.ok(!leaving.includes(GPT_LIVE_COPY.notice) && !leaving.includes(GPT_LIVE_COPY.pointer), "one line");
  assert.ok(under(blockSaved(ON, gemini, gemini)).includes(GPT_LIVE_COPY.notice), "saved = shown → the notice");
  assert.ok(under(blockSaved(OFF, gemini, gemini)).includes(GPT_LIVE_COPY.pointer), "after the save left it (state off) → the pointer");
  // The effect re-reads the state on every save (savedValue in its deps).
  assert.match(read("components/bricks/voice/VoiceAdminFields.tsx"), /\[givenGptLive, asUserId, fetchFn, savedValue\]/);
  assert.match(read("app/[locale]/dashboard/config-form.tsx"), /savedValue=\{voiceBase\}/);
  ok("render: leaving / notice / pointer from the SAVED voice; the state re-read after each save");
}
{
  assert.equal(gptLivePriceLabel({ usdPerMinute: 0.05, source: "code", kind: "published" }).replace(/\s+/g, " "), `${PRICE} ${GPT_LIVE_COPY.priceSuffix}`);
  for (const bad of [null, undefined, { usdPerMinute: -1, source: "code", kind: "published" }, { source: "x" }]) assert.equal(gptLivePriceLabel(bad), "prix inconnu", JSON.stringify(bad));
  assert.ok(text(sw({ ...ON, cost: null })).includes("· prix inconnu"));
  assert.ok(!text(sw({ ...ON, cost: null })).includes(GPT_LIVE_COPY.priceSuffix), "switch: « prix inconnu » ALONE");
  const row = (() => {
    const html = block({ ...ON, cost: null });
    const i = html.indexOf('data-engine-price="openai-live"');
    return text(html.slice(i, html.indexOf("</li>", i)));
  })();
  assert.ok(row.includes("prix inconnu") && !row.includes(GPT_LIVE_COPY.priceSuffix), "compact row: « prix inconnu » ALONE");
  ok("price: figure + « + modèle de fond à part »; unknown → « prix inconnu » alone (switch and row)");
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
