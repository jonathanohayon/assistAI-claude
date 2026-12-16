// « Voix et style » mounted on the vox agent page (components/vox/VoiceStyleBlock.tsx,
// voice-style-draft.ts, voice-style-client.ts):
//   - the rows come only from the server's view: Grok tenant (voice + language,
//     no style heading), OpenAI tenant (speed), admin (warmth / emotion « en
//     test »), unresolvable engine (no style, no language), 1 language → a
//     text line, 0 → nothing;
//   - the PATCH body: exactly { profile, engine, ifMatch }; hidden keys omitted
//     (a stored warmth on a closed engine never travels);
//   - the client draft = ui-core editScale + scaleState on every visible
//     scale (exhaustive: presets, viewers, engines, keys, stops), and the
//     browser-side modules import no tamara-voice and name no engine;
//   - each answer: 200 re-renders from the response's view; each 409 renders
//     the SAVED view (its own, else ONE GET) + its sentence + the draft reset;
//     400 / 401 / 403 / 404 / 429 / 500 / 503 / network: a sentence, never a
//     raw body;
//   - the buttons « Enregistrer la voix » / « Enregistrer les réglages »,
//     each panel's own unsaved marker, the browser's own leave warning when
//     EITHER panel is dirty and only then;
//   - « Écouter »: the samples chosen on the server (resolved engine, each
//     offered language, URLs only, no supplier word), the selected language's
//     URL, one at a time, a second click stops; the catalogue numbers kept;
//     the « en test » line once under the panel title;
//   - the page: viewer admin / tenant, one voice picker, a switched-off agent
//     saves like any other.
// Mock data only (example ids), no DB, no network.
// Run with:  npx tsx scripts/tests/vox-voice-style-block.test.ts
import { setRequestHeaders } from "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_VOICE_V2, parseVoiceV2, TENANT_VOICE_KEYS } from "tamara-voice";
import { editScale, scaleState, styleControls, type OpenedStyles, type StyleViewer } from "tamara-voice/ui-core/voice-style";

import type { VoxAccountDeps } from "../../app/vox-site/[locale]/compte/account-source";
import { renderAgentPage } from "../../app/vox-site/[locale]/compte/render";
import { voxMessages } from "../../components/vox/i18n";
import type { VoxLocale } from "../../components/vox/locales";
import { ToastProvider } from "../../components/vox/Toast";
import { runVoiceSave, voiceRoutePath, voiceStyleIO, type VoiceAnswer, type VoiceStyleIO } from "../../components/vox/voice-style-client";
import { draftDirty, draftFromView, draftProfile, editDraftScale, saveBody, shownScales } from "../../components/vox/voice-style-draft";
import { initialPick, listenUrl, micProfileFor, saveVoiceStyle, stateAfterSave, VoiceStyleBlockView, type VoiceStyleState } from "../../components/vox/VoiceStyleBlock";
import { createListenSession, createSamplePlayer } from "../../components/vox/sample-player";
import { connectorVoiceSamples, type VoiceSampleUrls } from "../../lib/voice/connector-voice-samples";
import { defaultEngineLanguages } from "../../lib/engine-languages";
import { mountLeaveWarning } from "../../components/vox/leave-warning";
import { PATTERN as INTERNAL_WORDS } from "../tenant-bundle-match.mjs";
import type { VoxVoiceChoice } from "../../components/vox/voices";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import type { ConnectorsPageView, ConnectorView } from "../../lib/connectors/types";
import type { RealtimeProvider } from "../../lib/realtime-provider";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { engineTagFor, tenantVoiceProfile, toBrowserView, type BrowserVoiceView, type ConnectorVoiceView } from "../../lib/voice/connector-voice-view";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const NB = " ";
const RAW = "RAW-BODY-MOCK-7f3a";
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/[ \t\n\r]+/g, " ");
const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(ToastProvider, null, node))));

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

// ── Mock views, built with ui-core as the server builds them ───────────────
const stored = (over: Record<string, unknown> = {}) => {
  const r = parseVoiceV2({ ...DEFAULT_VOICE_V2, ...over });
  assert.ok(r.ok, `mock voice parses: ${JSON.stringify(over)}`);
  return r.value;
};
const LANGS3 = [
  { code: "fr" as const, isDefault: true },
  { code: "en" as const, isDefault: false },
  { code: "he" as const, isDefault: false },
];
let tag = 0;
const MODEL = "mock-model-1";
/** The SERVER view (engine + model), as loadConnectorVoiceView builds it. */
function fullViewOf(voice: unknown, engine: RealtimeProvider | null, viewer: StyleViewer, languages = LANGS3, opened: OpenedStyles = {}): ConnectorVoiceView {
  const controls = engine
    ? styleControls(engine, viewer, opened).flatMap((c) => {
        const s = scaleState(voice, c.key);
        return s ? [{ key: c.key, inTest: c.inTest, stop: s.stop, isDefault: s.isDefault, fromPreset: s.fromPreset }] : [];
      })
    : [];
  return { profile: tenantVoiceProfile(voice), engine, model: engine ? MODEL : null, ifMatch: `00000000000000${String(++tag).padStart(2, "0")}`, display: { controls, languages: engine ? languages : [] } };
}
/** The BROWSER view (what the block receives and the route answers). */
const viewOf = (...a: Parameters<typeof fullViewOf>): BrowserVoiceView => toBrowserView(fullViewOf(...a));
const GROK_CHOICE: VoxVoiceChoice = {
  current: "ella",
  options: [
    { slug: "ella", label: "Ella", gender: "f", recommended: true },
    { slug: "nils", label: "Nils", gender: "m", recommended: true },
  ],
};
const OPENAI_CHOICE: VoxVoiceChoice = {
  current: "liat",
  options: [
    { slug: "liat", label: "Liat", gender: "f", recommended: true },
    { slug: "noam", label: "Noam", gender: "m", recommended: true },
  ],
};

const stateOf = (view: BrowserVoiceView, choice: VoxVoiceChoice | null = OPENAI_CHOICE): VoiceStyleState => ({ view, draft: draftFromView(view, initialPick(choice)), status: null });
const render = (locale: VoxLocale, state: VoiceStyleState, o: { choice?: VoxVoiceChoice | null; write?: boolean; samples?: VoiceSampleUrls; playing?: string | null } = {}) =>
  wrap(
    locale,
    h(VoiceStyleBlockView, { state, voiceChoice: o.choice === undefined ? OPENAI_CHOICE : o.choice, samples: o.samples ?? {}, playing: o.playing ?? null, onListen() {}, write: o.write ?? true, busy: false, onDraft() {}, onSave() {} }),
  );

const GROK_STORED = stored({ engine: "xai", style: { warmth: 4 } }); // a warmth stored on a closed engine
const OPENAI_STORED = stored({ engine: "openai", style: { speed: 3, warmth: 4 } });

async function main() {
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  console.log("vox « Voix et style » block");

  // Voice v2 (tamara-voice 0.6.0, VP): Grok honours the speed natively → its tenant gets the speed
  // scale (like OpenAI); warmth / emotion stay closed (the stored warmth is not shown).
  await test("Grok tenant: voice + language + the speed scale only (warmth / emotion closed)", () => {
    const v = viewOf(GROK_STORED, "xai", "tenant");
    assert.deepEqual(v.display.controls.map((c) => c.key), ["speed"], "ui-core shows a Grok tenant the speed control only");
    for (const l of ["fr", "en"] as const) {
      const html = render(l, stateOf(v, GROK_CHOICE), { choice: GROK_CHOICE });
      const tx = text(html);
      assert.ok(html.includes('role="radiogroup"') && html.includes("vx-voices"), `${l}: the voice picker`);
      assert.ok(html.includes("data-language-select"), `${l}: the language select`);
      assert.ok(html.includes("data-scale"), `${l}: the speed scale`);
      assert.ok(tx.includes(l === "fr" ? "Débit" : "Pace"), `${l}: the speed's name`);
      for (const w of l === "fr" ? ["Chaleur", "Expressivité"] : ["Warmth", "Expressiveness"]) assert.ok(!tx.includes(w), `${l}: no « ${w} »`);
      assert.ok(!html.includes("data-in-test"), `${l}: no « en test »`);
    }
  });

  await test("OpenAI tenant: the speed scale only (warmth / emotion closed)", () => {
    const v = viewOf(OPENAI_STORED, "openai", "tenant");
    assert.deepEqual(v.display.controls.map((c) => c.key), ["speed"]);
    const fr = text(render("fr", stateOf(v)));
    assert.ok(fr.includes("Débit") && fr.includes("posé") && fr.includes("rapide"), "fr: Débit with its two ends");
    assert.ok(!fr.includes("Chaleur") && !fr.includes("Expressivité") && !fr.includes("en test"), "fr: no warmth / emotion");
    const en = text(render("en", stateOf(v)));
    assert.ok(en.includes("Pace") && !en.includes("Warmth"), "en: Pace only");
  });

  await test("admin: warmth / emotion visibly « en test », with the admin-only hint", () => {
    const v = viewOf(OPENAI_STORED, "openai", "admin");
    assert.deepEqual(v.display.controls.map((c) => [c.key, c.inTest]), [["speed", false], ["warmth", true], ["emotion", true]]);
    const html = render("fr", stateOf(v));
    assert.equal((html.match(/data-in-test="/g) ?? []).length, 2, "two « en test » marks");
    const hint = `en test${NB}: visible par les administrateurs uniquement, pas encore proposé aux clients`;
    assert.equal(text(html).split(hint).length - 1, 1, "the line shows ONCE");
    assert.match(html, /<span class="vx-panel__title"[^>]*>Voix et style<small class="vx-acct-voice__titlehint" data-in-test-hint="true">en test\u202f: visible/, "under the panel title");
    assert.match(render("en", stateOf(v)), /data-in-test-hint="true">in test: visible to admins only, not offered to customers yet</);
    assert.ok(!render("fr", stateOf(viewOf(OPENAI_STORED, "openai", "tenant"))).includes("data-in-test-hint"), "a tenant: no line");
    const g = viewOf(GROK_STORED, "xai", "admin");
    assert.deepEqual(g.display.controls.map((c) => c.key), ["speed", "warmth", "emotion"], "Grok admin: the speed too (voice v2)");
  });

  await test("unresolvable engine: no style, no language row", () => {
    const v = viewOf(OPENAI_STORED, null, "tenant");
    const html = render("fr", stateOf(v));
    assert.ok(!html.includes("data-scale") && !html.includes("data-language-select") && !html.includes("data-language-text"));
    assert.equal(saveBody(v, { ...draftFromView(v, "liat"), pick: "noam" }), null, "no engineTag → nothing is sent (the route needs one)");
  });

  await test("languages: 1 → a row INSIDE the panel, the language as plain text; 0 → nothing", () => {
    const one = viewOf(OPENAI_STORED, "openai", "tenant", [{ code: "he", isDefault: true }]);
    const fr = render("fr", stateOf(one));
    assert.ok(fr.includes("data-language-text") && !fr.includes("data-language-select"));
    const panel = fr.slice(fr.indexOf('class="vx-panel"'), fr.indexOf("</section>"));
    assert.match(panel, /<dt>Langue de l&#x27;appel<\/dt><dd><span class="vx-editor__value" data-language-text="true">Hébreu<\/span><\/dd>/, "fr: the row inside the panel");
    assert.ok(!text(fr).includes(`${NB}: Hébreu`), "no « label : value » sentence");
    assert.match(render("en", stateOf(one)), /<dt>Call language<\/dt><dd><span class="vx-editor__value" data-language-text="true">Hebrew<\/span>/, "en row");
    for (const l of ["fr", "en"] as const) assert.ok(!("languageText" in (voxMessages(l) as unknown as { Vox: { account: { voiceStyle: object } } }).Vox.account.voiceStyle), `${l}: languageText removed`);
    const none = viewOf(OPENAI_STORED, "openai", "tenant", []);
    const h0 = render("fr", stateOf(none));
    assert.ok(!h0.includes("data-language-text") && !h0.includes("data-language-select") && !text(h0).includes("Langue de l'appel"));
  });

  await test("the select shows the EFFECTIVE language (the stored preference when offered, else the default)", () => {
    const pref = viewOf(stored({ engine: "openai", language: { preferred: "en" } }), "openai", "tenant");
    assert.equal(draftFromView(pref, "").language, "en");
    assert.match(render("fr", stateOf(pref)), /<option value="en" selected="">Anglais<\/option>/);
    const off = viewOf(stored({ engine: "openai", language: { preferred: "ru" } }), "openai", "tenant");
    assert.equal(draftFromView(off, "").language, "fr", "a preference not offered → the view's default");
  });

  await test("PATCH body: exactly { profile, engineTag, ifMatch }; ONLY the edited keys; no engine / model; hidden keys never", () => {
    const g = viewOf(GROK_STORED, "xai", "tenant");
    assert.equal(g.profile?.style?.warmth, 4, "the view's profile holds the stored warmth");
    assert.equal(saveBody(g, draftFromView(g, "ella")), null, "nothing edited → nothing to send (the button stays disabled)");
    assert.equal(draftDirty(g, draftFromView(g, "ella")), false);
    const gb = saveBody(g, { ...draftFromView(g, "ella"), language: "en" })!;
    assert.deepEqual(Object.keys(gb).sort(), ["engineTag", "ifMatch", "profile"]);
    assert.equal(gb.engineTag, engineTagFor("xai", MODEL), "the opaque tag of the resolved (engine, model)");
    assert.ok(!("engine" in gb.profile) && !("model" in gb.profile), "the profile names no engine, no model (omitted = kept)");
    assert.equal(gb.ifMatch, g.ifMatch);
    for (const k of Object.keys(gb.profile)) assert.ok((TENANT_VOICE_KEYS as readonly string[]).includes(k), `tenant key ${k}`);
    assert.ok(!("style" in gb.profile), "a Grok tenant sends no style: the stored warmth (closed engine) is NOT in the body");
    assert.ok(!JSON.stringify(gb).includes("warmth"));
    assert.deepEqual(gb.profile, { language: { preferred: "en" } }, "a changed language only: no voiceId, no style");

    const o = viewOf(OPENAI_STORED, "openai", "tenant");
    assert.equal(o.profile?.voiceId, "liat", "the browser's view holds the stored voice's SLUG, never the OpenAI voice name (#666)");
    const moved = saveBody(o, editDraftScale(o, draftFromView(o, "liat"), "speed", 1))!;
    assert.deepEqual(moved.profile, { style: { speed: 1 } }, "a moved scale only: no voiceId (unchanged voice), no language");
    const picked = saveBody(o, { ...draftFromView(o, "liat"), pick: "noam" })!;
    assert.deepEqual(picked.profile, { voiceId: "noam" }, "a picked voice → its SLUG (the server maps it to our id)");
    const back = editDraftScale(o, editDraftScale(o, draftFromView(o, "liat"), "speed", 1), "speed", 3);
    assert.equal(saveBody(o, back), null, "a scale moved back → nothing edited");
    for (const d of [draftFromView(o, "liat"), { ...draftFromView(o, "liat"), pick: "noam" }, { ...draftFromView(o, ""), language: "he" as const }, editDraftScale(o, draftFromView(o, "liat"), "speed", 0)]) {
      assert.ok(!JSON.stringify(saveBody(o, d) ?? {}).includes("marin"), "the stored OpenAI voice name never reaches the body");
    }

    const none = viewOf(OPENAI_STORED, "openai", "tenant", []);
    const nb = saveBody(none, { ...draftFromView(none, ""), language: "fr" });
    assert.equal(nb, null, "no language row → a language is never sent");
  });

  await test("the body sent: the edited profile, through the injected client, ≤ 4 KB", async () => {
    const o = viewOf(OPENAI_STORED, "openai", "tenant");
    const d = editDraftScale(o, draftFromView(o, "liat"), "speed", 4);
    const sent: { id: string; body: unknown }[] = [];
    const io: VoiceStyleIO = { saveVoice: async (id, body) => (sent.push({ id, body }), { status: 200, body: o }), fetchVoiceView: async () => assert.fail("no GET") };
    await runVoiceSave(io, "11111111-2222-4333-8444-555555555555", saveBody(o, d)!);
    assert.deepEqual(sent[0].body, { profile: { style: { speed: 4 } }, engineTag: o.engineTag, ifMatch: o.ifMatch });
    assert.deepEqual(draftProfile(o, d), { voiceId: "liat", style: { speed: 4 }, language: { preferred: "fr" } }, "draftProfile: the whole shown profile (the mic sends the EDITED keys: vox-mic-test-mount)");
    const big = saveBody(o, d)!;
    const out = await runVoiceSave(io, "x", { ...big, profile: { ...big.profile, voiceId: "v".repeat(5000) } });
    assert.equal(sent.length, 1, "an oversized body is never sent");
    assert.deepEqual(out, { kind: "refused", sentence: { kind: "error", key: "invalid" }, view: null });
    assert.equal(voiceRoutePath({ viewer: "tenant" }, "abc"), "/api/vox/connectors/abc/voice");
  });

  await test("the route per viewer: a tenant → /api/vox/…, an admin → the admin twin /api/admin/users/{userId}/…", async () => {
    const o = viewOf(OPENAI_STORED, "openai", "tenant");
    const body = saveBody(o, { ...draftFromView(o, ""), language: "en" })!;
    for (const [target, want] of [
      [{ viewer: "tenant" as const }, "/api/vox/connectors/c-1/voice"],
      [{ viewer: "admin" as const, userId: "u-9" }, "/api/admin/users/u-9/connectors/c-1/voice"],
    ] as const) {
      const urls: string[] = [];
      const io = voiceStyleIO(target, async (url, init) => (urls.push(`${init?.method} ${url}`), new Response(JSON.stringify(toBrowserView(fullViewOf(OPENAI_STORED, "openai", "tenant"))), { status: 200 })));
      await io.saveVoice("c-1", body);
      await io.fetchVoiceView("c-1");
      assert.deepEqual(urls, [`PATCH ${want}`, `GET ${want}`], `${target.viewer}: ${want}`);
    }
    assert.equal(voiceRoutePath({ viewer: "admin", userId: "a/b" }, "c?d"), "/api/admin/users/a%2Fb/connectors/c%3Fd/voice", "ids are encoded");
  });

  await test("the real client: PATCH then GET on the one path, JSON body", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const io = voiceStyleIO({ viewer: "tenant" }, async (url, init) => (calls.push({ url, init }), new Response(JSON.stringify({ error: "stale" }), { status: 409 })));
    const o = viewOf(OPENAI_STORED, "openai", "tenant");
    await io.saveVoice("abc", saveBody(o, { ...draftFromView(o, ""), language: "en" })!);
    await io.fetchVoiceView("abc");
    assert.deepEqual(calls.map((c) => [c.url, c.init?.method]), [["/api/vox/connectors/abc/voice", "PATCH"], ["/api/vox/connectors/abc/voice", "GET"]]);
    assert.deepEqual(Object.keys(JSON.parse(String(calls[0].init?.body))).sort(), ["engineTag", "ifMatch", "profile"]);
  });

  await test("the preset rule through editScale: the first edit writes the shown stops and drops the preset", () => {
    const real = stored({ engine: "openai", sampleStyle: "dynamic" });
    const v = viewOf(real, "openai", "admin");
    assert.ok(v.display.controls.every((c) => c.fromPreset), "the view marks every scale fromPreset");
    const presetHtml = render("fr", stateOf(v));
    assert.ok(!presetHtml.includes("data-mid"), "a preset scale shows no « par défaut » stop");
    const d = editDraftScale(v, draftFromView(v, ""), "warmth", 0);
    const shown = shownScales(v, d);
    const expected = editScale(real, "warmth", 0, "admin", "openai")!;
    for (const s of shown) {
      assert.equal(s.stop, scaleState(expected, s.key)!.stop, `${s.key}: the draft shows what editScale writes on the REAL stored voice`);
      assert.equal(s.fromPreset, false, `${s.key}: the preset is dropped`);
    }
    assert.deepEqual(saveBody(v, d)!.profile.style, { warmth: 0 }, "the moved scale only: the server applies the preset rule to the stored voice");

    // Tenant on OpenAI, preset "calm": a speed edit; warmth / emotion stay hidden and never travel.
    const calm = stored({ engine: "openai", sampleStyle: "calm" });
    const tv = viewOf(calm, "openai", "tenant");
    const td = editDraftScale(tv, draftFromView(tv, ""), "speed", 4);
    assert.deepEqual(saveBody(tv, td)!.profile, { style: { speed: 4 } });
    const base = draftFromView(tv, "");
    assert.equal(editDraftScale(tv, base, "warmth", 4), base, "a hidden warmth edit is refused (the draft is unchanged)");
  });

  await test("the draft IMPORTS the package's slider rule: known values, and no local copy of the rule", async () => {
    const src = readFileSync(path.join(ROOT, "components/vox/voice-style-draft.ts"), "utf8");
    assert.match(src, /import \{[^}]*\beditScale\b[^}]*\} from "tamara-voice\/ui-core\/scale";/, "editScale from the package's scale entry");
    assert.match(src, /editScale\(asStored\(draft\.styleVoice\), key, stop, visible\)/, "called with the view's visible controls");
    assert.doesNotMatch(src, /presetMode|const TONE\b|function own\(/, "the 0.4.1-era local copy is gone");
    // Known values (each the package's own answer on a stored voice; the draft must show them).
    const scale = await import("tamara-voice/ui-core/scale");
    const cases: [Record<string, unknown>, StyleViewer, "speed" | "warmth" | "emotion", 0 | 1 | 2 | 3 | 4, Record<string, [number, boolean]>][] = [
      // An old preset (dynamic: 3 / 3 / 3), admin moves warmth to 0: the others written at their shown stops, the preset dropped.
      [{ sampleStyle: "dynamic" }, "admin", "warmth", 0, { speed: [3, false], warmth: [0, false], emotion: [3, false] }],
      // A tenant (speed only) on preset calm moves speed to 4.
      [{ sampleStyle: "calm" }, "tenant", "speed", 4, { speed: [4, false] }],
      // A plain voice: speed back to the middle is « par défaut ».
      [{ style: { speed: 3 } }, "tenant", "speed", 2, { speed: [2, false] }],
    ];
    for (const [over, viewer, key, stop, want] of cases) {
      const v = viewOf(stored({ engine: "openai", ...over }), "openai", viewer);
      const d = editDraftScale(v, draftFromView(v, ""), key, stop);
      const got = Object.fromEntries(d.scales.map((x) => [x.key, [x.stop, x.fromPreset]]));
      assert.deepEqual(got, want, `${JSON.stringify(over)} ${viewer} ${key}=${stop}`);
      const real = scale.editScale(stored({ engine: "openai", ...over }), key, stop, v.display.controls.map((c) => c.key))!;
      for (const x of d.scales) assert.equal(x.stop, scale.scaleStateOf(real, x.key)!.stop, "the package's own answer");
    }
    assert.equal(d0default(), true, "the middle stop reads « par défaut »");
    function d0default() {
      const v = viewOf(stored({ engine: "openai", style: { speed: 3 } }), "openai", "tenant");
      return editDraftScale(v, draftFromView(v, ""), "speed", 2).scales[0].isDefault;
    }
  });

  await test("the package's scale entry is supplier-free: its whole dist import graph, through the bundle PATTERN", () => {
    const pkgDir = path.join(ROOT, "node_modules", "tamara-voice");
    const pkg = JSON.parse(readFileSync(path.join(pkgDir, "package.json"), "utf8")) as { exports: Record<string, { import: string }> };
    const entry = path.join(pkgDir, pkg.exports["./ui-core/scale"].import);
    const seen = new Set<string>();
    const external: string[] = [];
    const queue = [entry];
    while (queue.length) {
      const f = queue.pop()!;
      if (seen.has(f)) continue;
      seen.add(f);
      for (const m of readFileSync(f, "utf8").matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["']([^"']+)["']/g)) {
        if (m[1].startsWith(".")) queue.push(path.resolve(path.dirname(f), m[1]));
        else external.push(m[1]);
      }
    }
    const files = [...seen].map((f) => path.relative(pkgDir, f)).sort();
    assert.ok(files.includes("dist/ui-core/scale.js") && files.length >= 2, `walked ${files.join(", ")}`);
    assert.deepEqual(external, [], "no dependency outside the package (no zod, nothing else)");
    for (const f of seen) assert.deepEqual([...readFileSync(f, "utf8").matchAll(INTERNAL_WORDS)].map((m) => m[0]), [], `${path.relative(pkgDir, f)}: no internal word`);
    // Mutant: the engine-naming entry trips the same scan.
    const vs = readFileSync(path.join(pkgDir, pkg.exports["./ui-core/voice-style"].import), "utf8");
    assert.ok([...vs.matchAll(INTERNAL_WORDS)].length > 0, "mutant: ui-core/voice-style names engines");
  });

  await test("the client draft equals ui-core editScale + scaleState on every visible scale (exhaustive)", () => {
    let cases = 0;
    const starts: Record<string, unknown>[] = [
      {},
      { style: { speed: 3, warmth: 1 } },
      { style: { emotion: 4 } },
      ...(["professional", "dynamic", "calm"] as const).flatMap((p) => [{ sampleStyle: p }, { sampleStyle: p, style: { speed: 0 } }, { sampleStyle: p, pace: "fast" }]),
      { presetTone: "calm" },
      { presetTone: "dynamic", style: { speed: 4 } },
      { presetSpeed: "dynamic" },
    ];
    const openedSets: OpenedStyles[] = [{}, { openai: ["warmth", "emotion"], gemini: ["warmth"], xai: ["emotion"] }];
    for (const over of starts) {
      for (const engine of ["openai", "gemini", "xai"] as const) {
        const parsed = parseVoiceV2({ ...DEFAULT_VOICE_V2, engine, ...over });
        if (!parsed.ok) continue;
        const real = parsed.value;
        for (const viewer of ["tenant", "admin"] as const) {
          for (const opened of openedSets) {
            const v = viewOf(real, engine, viewer, LANGS3, opened);
            for (const c of v.display.controls) {
              for (const stop of [0, 1, 2, 3, 4] as const) {
                const want = editScale(real, c.key, stop, viewer, engine, opened);
                const got = editDraftScale(v, draftFromView(v, ""), c.key, stop);
                const expected = want ? v.display.controls.map((x) => ({ ...x, ...scaleState(want, x.key)! })) : v.display.controls;
                assert.deepEqual(got.scales, expected, `${JSON.stringify(over)} ${engine} ${viewer} ${JSON.stringify(opened)} ${c.key}=${stop}`);
                cases++;
              }
            }
          }
        }
      }
    }
    assert.ok(cases > 500, `${cases} cases`);
  });

  await test("the browser-side modules: tamara-voice only through \"tamara-voice/ui-core/scale\" (the draft), no engine / model / supplier word", () => {
    const SPEC = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["'](tamara-voice(?:\/[^"']*)?)["']/g;
    const ALLOWED: Record<string, string[]> = { "components/vox/voice-style-draft.ts": ["tamara-voice/ui-core/scale"] };
    const specsIn = (code: string) => [...new Set([...code.matchAll(SPEC)].map((m) => m[1]))].sort();
    const CLIENT = ["components/vox/VoiceStyleBlock.tsx", "components/vox/StyleScale.tsx", "components/vox/voice-style-draft.ts", "components/vox/voice-style-client.ts", "components/vox/leave-warning.ts", "components/vox/sample-player.ts", "components/vox/ListenToggle.tsx", "components/vox/VoicePicker.tsx"];
    for (const f of CLIENT) {
      const src = readFileSync(path.join(ROOT, f), "utf8");
      const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'])\/\/.*$/gm, "$1");
      assert.deepEqual(specsIn(code), ALLOWED[f] ?? [], `${f}: tamara-voice entries`);
      const words = [...code.matchAll(INTERNAL_WORDS)].map((m) => m[0]);
      assert.deepEqual(words, [], `${f}: no internal word in its code`);
      // Value imports from outside components/vox: type-only, or none.
      for (const m of code.matchAll(/^import\s+(?!type\b)[^;]*?from\s+["'](@\/(?!components\/vox)[^"']+)["']/gm)) assert.fail(`${f}: value import ${m[1]}`);
    }
    // Mutants: the draft importing the engine-naming entry, or the root, is caught; so is an engine literal.
    assert.notDeepEqual(specsIn('import { editScale } from "tamara-voice/ui-core/voice-style";'), ALLOWED["components/vox/voice-style-draft.ts"]);
    assert.notDeepEqual(specsIn('import { editScale } from "tamara-voice/ui-core/scale";\nimport { x } from "tamara-voice";'), ALLOWED["components/vox/voice-style-draft.ts"]);
    assert.ok([...'const E = ["openai", "xai"];'.matchAll(INTERNAL_WORDS)].length >= 2);
  });

  await test("dirty: an edit makes the draft differ; moving back clears it", () => {
    const o = viewOf(OPENAI_STORED, "openai", "tenant");
    const d0 = draftFromView(o, "liat");
    assert.equal(draftDirty(o, d0), false);
    const d1 = editDraftScale(o, d0, "speed", 1);
    assert.equal(draftDirty(o, d1), true);
    assert.equal(draftDirty(o, editDraftScale(o, d1, "speed", 3)), false);
    assert.equal(draftDirty(o, { ...d0, language: "he" }), true);
    assert.ok(text(render("fr", { view: o, draft: d1, status: null })).includes("Modifications non enregistrées"));
  });

  await test("leave warning: Réglages-only dirty, block-only dirty → on; neither → off", () => {
    for (const [editorDirty, blockDirty] of [[true, false], [false, true], [false, false], [true, true]] as const) {
      let listeners = 0;
      const win = { addEventListener: () => listeners++, removeEventListener: () => listeners-- } as unknown as Window;
      const offs = [mountLeaveWarning(win, editorDirty), mountLeaveWarning(win, blockDirty)];
      assert.equal(listeners > 0, editorDirty || blockDirty, `editor ${editorDirty}, block ${blockDirty}`);
      offs.forEach((f) => f());
      assert.equal(listeners, 0, "cleaned up");
    }
    for (const f of ["components/vox/AgentEditor.tsx", "components/vox/VoiceStyleBlock.tsx"]) {
      assert.match(readFileSync(path.join(ROOT, f), "utf8"), /useLeaveWarning\((?:canWrite && e\.dirty|dirty)\)/, `${f}: registers its own warning`);
    }
  });

  await test("the browser's own leave warning, only while dirty", () => {
    const added: string[] = [];
    const removed: string[] = [];
    let handler: ((e: unknown) => void) | null = null;
    const win = {
      addEventListener: (type: string, fn: (e: unknown) => void) => {
        added.push(type);
        handler = fn;
      },
      removeEventListener: (type: string) => removed.push(type),
    } as unknown as Window;
    mountLeaveWarning(win, false)();
    assert.deepEqual(added, [], "clean draft: no listener");
    const off = mountLeaveWarning(win, true);
    assert.deepEqual(added, ["beforeunload"]);
    let prevented = false;
    const ev = { preventDefault: () => (prevented = true), returnValue: "x" };
    handler!(ev);
    assert.ok(prevented && ev.returnValue === "", "the browser's own prompt");
    off();
    assert.deepEqual(removed, ["beforeunload"]);
  });

  await test("buttons: « Enregistrer la voix » / « Enregistrer les réglages », each panel's own unsaved marker", () => {
    const o = viewOf(OPENAI_STORED, "openai", "tenant");
    for (const [l, save, unsaved] of [["fr", "Enregistrer la voix", "Modifications non enregistrées"], ["en", "Save voice", "Unsaved changes"]] as const) {
      const clean = render(l, stateOf(o));
      assert.ok(clean.includes(`>${save}</button>`), `${l}: ${save}`);
      assert.ok(!clean.includes("data-unsaved"), `${l}: clean → no marker`);
      const dirty = render(l, { view: o, draft: editDraftScale(o, draftFromView(o, "liat"), "speed", 0), status: null });
      assert.ok(text(dirty).includes(unsaved) && dirty.includes("data-unsaved"), `${l}: dirty → the marker beside its button`);
      const m = voxMessages(l) as unknown as { Vox: { account: { agent: { save: string; unsaved: string } } } };
      assert.equal(m.Vox.account.agent.save, l === "fr" ? "Enregistrer les réglages" : "Save settings");
      assert.equal(m.Vox.account.agent.unsaved, unsaved);
    }
    // account.agent.save is used by the agent page's editor only.
    const users = ["components/vox", "app/vox-site"].flatMap((d) => (readdirSync(path.join(ROOT, d), { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).map((f) => path.join(d, f)));
    const using = users.filter((f) => readFileSync(path.join(ROOT, f), "utf8").includes('"account.agent.save"'));
    assert.deepEqual(using, ["components/vox/AgentEditor.tsx"]);
  });

  // ── « Écouter » ──
  const NOW = new Date("2026-12-01T10:00:00Z");
  const KEYS = [
    // OpenAI: keyed by the voice NAME; Grok: by our id.
    { voiceId: "marin", style: "warm" as const, language: "fr" as const, createdAt: NOW },
    { voiceId: "marin", style: "warm" as const, language: "en" as const, createdAt: NOW },
    { voiceId: "marin", style: "professional" as const, language: "he" as const, createdAt: NOW },
    { voiceId: "cedar", style: "warm" as const, language: "fr" as const, createdAt: NOW },
    { voiceId: "voice-309", style: "warm" as const, language: "fr" as const, createdAt: NOW },
    { voiceId: "voice-309", style: "warm" as const, language: "he" as const, createdAt: NOW },
  ];
  const sdeps = { keys: async () => KEYS, table: async () => defaultEngineLanguages() };

  await test("samples chosen on the server: the resolved engine, each language, style « warm », URLs only, no supplier word", async () => {
    const o = await connectorVoiceSamples("openai", ["voice-101", "voice-102", "voice-309"], ["fr", "en", "he"], false, sdeps);
    assert.deepEqual(Object.keys(o).sort(), ["voice-101", "voice-102"], "OpenAI: only OpenAI options (a Grok id never carries an OpenAI sample)");
    assert.deepEqual(Object.keys(o["voice-101"]!).sort(), ["en", "fr"], "marin: fr + en (the he one is another style)");
    assert.match(o["voice-101"]!.fr!, /^\/api\/voice\/samples\/liat\/warm\/fr\?v=1\.\d+$/, "the URL names the voice's slug, never the store key (#666)");
    const g = await connectorVoiceSamples("xai", ["voice-309", "voice-101"], ["fr", "en", "he"], false, sdeps);
    assert.deepEqual(Object.keys(g), ["voice-309"]);
    assert.deepEqual(Object.keys(g["voice-309"]!), ["fr"], "Grok he: refused by the engine language table (default xai = fr / en)");
    assert.deepEqual(await connectorVoiceSamples(null, ["voice-101"], ["fr"], false, sdeps), {}, "no engine → none");
    assert.deepEqual(await connectorVoiceSamples("openai", ["voice-101"], [], false, sdeps), {}, "no language → none");
    for (const out of [o, g]) assert.deepEqual([...JSON.stringify(out).matchAll(INTERNAL_WORDS)].map((m) => m[0]), [], "no internal word in what reaches the browser");
  });

  await test("« Écouter »: the selected language's URL; no sample → no button; the hint only with a sample", () => {
    const o = viewOf(OPENAI_STORED, "openai", "tenant");
    const samples: VoiceSampleUrls = { "liat": { fr: "/api/voice/samples/marin/warm/fr?v=1.1", en: "/api/voice/samples/marin/warm/en?v=1.1" } };
    assert.equal(listenUrl(samples, "liat", "en"), "/api/voice/samples/marin/warm/en?v=1.1");
    assert.equal(listenUrl(samples, "liat", "he"), null);
    assert.equal(listenUrl(samples, "noam", "fr"), null);
    const fr = render("fr", stateOf(o), { samples });
    assert.equal((fr.match(/data-listen=/g) ?? []).length, 1, "one « Écouter » (voice 1 only)");
    assert.ok(text(fr).includes(`«${NB}Écouter${NB}» fait entendre la voix seule.`), "the hint");
    assert.ok(text(render("en", stateOf(o), { samples })).includes("“Listen” plays the voice on its own."));
    const he = render("fr", { ...stateOf(o), draft: { ...draftFromView(o, "liat"), language: "he" } }, { samples });
    assert.ok(!he.includes("data-listen=") && !text(he).includes("fait entendre"), "no sample in the selected language → no button, no hint");
    assert.match(render("fr", stateOf(o), { samples, playing: "liat" }), /aria-pressed="true"[^>]*data-listen="liat" data-playing="true"/, "the playing voice is pressed");
  });

  await test("the player: one at a time, a second click stops, another voice stops the first", () => {
    const log: string[] = [];
    const made: { url: string; paused: boolean; onended: ((ev: Event) => unknown) | null }[] = [];
    let playing: string | null = null;
    const player = createSamplePlayer(
      (url) => {
        const a = { url, paused: false, onended: null as ((ev: Event) => unknown) | null, play: async () => void log.push(`play ${url}`), pause: () => { a.paused = true; log.push(`pause ${url}`); } };
        made.push(a);
        return a;
      },
      (k) => (playing = k),
    );
    player.toggle("liat", "/a");
    assert.equal(playing, "liat");
    player.toggle("noam", "/b");
    assert.equal(playing, "noam");
    assert.ok(made[0].paused, "the first stopped");
    player.toggle("noam", "/b");
    assert.equal(playing, null, "a second click stops");
    assert.ok(made[1].paused);
    assert.equal(made.length, 2, "the stop click plays nothing");
    player.toggle("liat", "/a");
    made[2].onended!(new Event("ended"));
    assert.equal(playing, null, "the end of the sample clears it");
    assert.deepEqual(log, ["play /a", "pause /a", "play /b", "pause /b", "play /a"]);
  });

  await test("names: each catalogue voice keeps its own name (one voice, one name across screens; VP 14/12)", () => {
    const html = render("fr", stateOf(viewOf(GROK_STORED, "xai", "tenant"), GROK_CHOICE), { choice: GROK_CHOICE });
    // voice-309 « Ella », voice-322 « Nils » (lib/voice/display-names.ts), never a renumbered « Voix 1 ».
    assert.ok(text(html).includes("Ella, voix féminine") && text(html).includes("Nils, voix masculine"), "the catalogue ids' names");
    assert.ok(!/Voix \d/.test(text(html)), "no « Voix N » for a named voice");
  });

  // ── Answers ──────────────────────────────────────────────────────────────
  const before = viewOf(OPENAI_STORED, "openai", "tenant");
  const savedView = viewOf(stored({ engine: "openai", style: { speed: 0 } }), "openai", "tenant");
  const draftEdited = editDraftScale(before, draftFromView(before, "liat"), "speed", 1);
  const prev: VoiceStyleState = { view: before, draft: draftEdited, status: null };
  const ioOf = (save: VoiceAnswer | Error, get?: VoiceAnswer) => {
    const calls = { save: 0, get: 0 };
    const io: VoiceStyleIO = {
      saveVoice: async () => {
        calls.save++;
        if (save instanceof Error) throw save;
        return save;
      },
      fetchVoiceView: async () => {
        calls.get++;
        if (!get) throw new Error("no GET expected");
        return get;
      },
    };
    return { io, calls };
  };
  const run = async (save: VoiceAnswer | Error, get?: VoiceAnswer) => {
    const { io, calls } = ioOf(save, get);
    const out = await runVoiceSave(io, "11111111-2222-4333-8444-555555555555", saveBody(before, draftEdited)!);
    const next = stateAfterSave(prev, out);
    return { out, next, calls, html: { fr: render("fr", next), en: render("en", next) } };
  };
  const speedOf = (s: VoiceStyleState) => shownScales(s.view, s.draft).find((c) => c.key === "speed")!.stop;

  await test("200: re-renders from the response's view (never the draft), the saved line", async () => {
    const r = await run({ status: 200, body: savedView });
    assert.equal(r.next.view, savedView);
    assert.equal(speedOf(r.next), 0, "the response's speed, not the draft's 1");
    assert.equal(draftDirty(r.next.view, r.next.draft), false);
    assert.ok(text(r.html.fr).includes("Voix et style enregistrés. Ils s'appliquent dès le prochain appel."));
    assert.ok(text(r.html.en).includes("Voice and style saved. They apply from the next call."));
    const bad = await run({ status: 200, body: { [RAW]: true } });
    assert.ok(text(bad.html.fr).includes("L'enregistrement n'a pas abouti."), "a malformed 200 → failed");
  });

  const STALE_FR = `Ces réglages viennent d'être modifiés ailleurs. Les valeurs enregistrées sont affichées${NB}; vos modifications sont à refaire.`;
  const CHANGED_FR = `Les réglages disponibles ont changé. Les valeurs enregistrées sont affichées${NB}; vos modifications sont à refaire.`;
  for (const [code, sentence] of [["stale", STALE_FR], ["engine_changed", CHANGED_FR], ["engine_unresolved", CHANGED_FR], ["something_new", CHANGED_FR]] as const) {
    await test(`409 ${code} with its view: that SAVED view in place, the draft reset, the sentence, no GET`, async () => {
      const r = await run({ status: 409, body: { error: code, view: savedView, detail: RAW } });
      assert.equal(r.calls.get, 0, "no extra request");
      assert.equal(r.next.view, savedView);
      assert.equal(speedOf(r.next), 0);
      assert.equal(draftDirty(r.next.view, r.next.draft), false, "the draft is reset");
      assert.ok(text(r.html.fr).includes(sentence));
      assert.ok(!r.html.fr.includes(RAW) && !r.html.en.includes(RAW));
    });
  }
  for (const code of ["stale", "engine_changed", "engine_unresolved"] as const) {
    await test(`409 ${code} without a view: ONE GET, its saved view, the sentence`, async () => {
      const r = await run({ status: 409, body: { error: code } }, { status: 200, body: savedView });
      assert.equal(r.calls.get, 1);
      assert.equal(r.next.view, savedView);
      assert.equal(speedOf(r.next), 0);
      assert.ok(text(r.html.fr).includes(code === "stale" ? STALE_FR : CHANGED_FR));
      const failedGet = await run({ status: 409, body: { error: code, view: { broken: RAW } } }, { status: 503, body: { error: RAW } });
      assert.equal(failedGet.calls.get, 1);
      assert.equal(failedGet.next.view, before, "no saved view → the screen stays");
      assert.ok(text(failedGet.html.fr).includes("L'enregistrement n'a pas abouti. Réessayez dans un instant."));
    });
  }
  await test("409 unreadable with its view: the view in place, the draft reset, « failed », no GET", async () => {
    const r = await run({ status: 409, body: { error: "unreadable", view: savedView, detail: RAW } });
    assert.equal(r.calls.get, 0);
    assert.equal(r.next.view, savedView);
    assert.equal(draftDirty(r.next.view, r.next.draft), false, "the draft is reset");
    assert.ok(text(r.html.fr).includes("L'enregistrement n'a pas abouti. Réessayez dans un instant."));
    assert.ok(text(r.html.en).includes("Saving didn't go through. Try again in a moment."));
    assert.ok(!r.html.fr.includes(RAW));
    const noView = await run({ status: 409, body: { error: "unreadable" } }, { status: 200, body: savedView });
    assert.equal(noView.calls.get, 1, "without a view: ONE GET");
    assert.equal(noView.next.view, savedView);
  });

  await test("409 unknown code without a view → failed, no GET", async () => {
    const r = await run({ status: 409, body: { error: "connector_off" } });
    assert.equal(r.calls.get, 0);
    assert.ok(text(r.html.fr).includes("L'enregistrement n'a pas abouti."));
  });

  const plain: [number, unknown, string, string][] = [
    [400, { error: "invalid_profile", detail: RAW }, "Ces réglages n'ont pas pu être enregistrés. Vérifiez-les, puis réessayez.", "These settings couldn't be saved. Check them, then try again."],
    [400, { error: "invalid_body" }, "Ces réglages n'ont pas pu être enregistrés. Vérifiez-les, puis réessayez.", "These settings couldn't be saved. Check them, then try again."],
    [401, { error: RAW }, "Votre session a expiré. Reconnectez-vous, puis réessayez.", ""],
    [403, { error: "email_unverified", detail: RAW }, "L'enregistrement a échoué. Réessayez.", ""],
    [404, null, "Cet agent est introuvable. Revenez à la liste de vos agents.", "This agent can't be found. Go back to your agents."],
    [429, { error: "rate_limited", detail: RAW }, "Trop de modifications d'affilée. Réessayez dans quelques minutes.", "Too many changes in a row. Try again in a few minutes."],
    [500, { error: RAW }, "L'enregistrement n'a pas abouti. Réessayez dans un instant.", "Saving didn't go through. Try again in a moment."],
    [503, { error: "unavailable", detail: RAW }, "L'enregistrement n'a pas abouti. Réessayez dans un instant.", "Saving didn't go through. Try again in a moment."],
  ];
  for (const [status, body, fr, en] of plain) {
    await test(`${status}: a sentence, the draft kept, no raw body`, async () => {
      const r = await run({ status, body });
      assert.equal(r.calls.get, 0);
      assert.equal(r.next.view, before, "nothing re-rendered");
      assert.equal(r.next.draft, draftEdited, "the draft is kept");
      assert.ok(text(r.html.fr).includes(fr), `fr: ${fr}`);
      if (en) assert.ok(text(r.html.en).includes(en), `en: ${en}`);
      assert.ok(!r.html.fr.includes(RAW) && !r.html.en.includes(RAW), "no raw body");
    });
  }
  await test("network error → failed", async () => {
    const r = await run(new Error(RAW));
    assert.ok(text(r.html.fr).includes("L'enregistrement n'a pas abouti.") && !r.html.fr.includes(RAW));
  });

  await test("no « Rechargez » / « Reload » in the block's messages or components; no paused sentence", () => {
    for (const l of ["fr", "en"] as const) {
      const vs = (voxMessages(l) as unknown as { Vox: { account: { voiceStyle: Record<string, unknown> } } }).Vox.account.voiceStyle;
      const s = JSON.stringify(vs);
      assert.ok(!/Rechargez|Reload/i.test(s), `${l}: no reload sentence`);
      assert.ok(!("paused" in (vs.errors as object)), `${l}: no errors.paused`);
    }
    for (const f of ["components/vox/VoiceStyleBlock.tsx", "components/vox/StyleScale.tsx", "components/vox/voice-style-client.ts", "components/vox/voice-style-draft.ts"]) {
      assert.ok(!/Rechargez|Reload|location\.reload/.test(readFileSync(path.join(ROOT, f), "utf8")), `${f}: no reload`);
    }
  });

  await test("the mic: no slot drawn, no import", () => {
    const src = readFileSync(path.join(ROOT, "components/vox/VoiceStyleBlock.tsx"), "utf8");
    assert.ok(!/MicTest"|use-mic-test/.test(src.replace(/\/\/.*$/gm, "")), "no mic import");
    const html = render("fr", stateOf(viewOf(OPENAI_STORED, "openai", "tenant")));
    assert.ok(!/micro|mic-test|data-mic/i.test(html), "nothing for the mic");
    assert.ok(!text(html).includes("Écouter » fait entendre"), "no voiceHint");
  });

  // ── The page ─────────────────────────────────────────────────────────────
  const connector = (over: Partial<ConnectorView> = {}): ConnectorView => ({
    id: "00000000-0000-4000-8000-0000000000a1",
    name: "agent-mock",
    numberE164: "+33100000009",
    numberLabel: "LABEL-MOCK",
    mode: "lead",
    enabled: true,
    derived: false,
    state: "online",
    lastCallAt: null,
    lastTestAt: null,
    lastTestOk: null,
    secretSet: true,
    deletable: true,
    ...over,
  });
  const pageOf = (c: ConnectorView): ConnectorsPageView => ({ connectors: [c], limits: { max: 5, used: 1, inTrial: false }, canAdd: { ok: true, price: { monthly: 23, currency: "EUR" } }, legacyConversion: { willConvert: false, numberE164: null } });
  const pageDeps = (c: ConnectorView, admin: boolean, viewers: string[], v: ConnectorVoiceView | null): VoxAccountDeps => ({
    userId: async () => "user-mock",
    isAdmin: async () => admin,
    loadPage: async () => pageOf(c),
    loadVoiceChoice: async () => ({ current: "voice-101", options: [{ id: "voice-101", gender: "f", recommended: true }, { id: "voice-102", gender: "m", recommended: true }] }),
    loadVoiceView: async (_u, _id, viewer) => (viewers.push(viewer), v),
    loadVoiceSamples: (engine, ids, langs, isAdmin) => connectorVoiceSamples(engine, ids, langs, isAdmin, sdeps),
    env: { CLIENT_AGENT: "all", CONNECTORS_WRITE: "on" },
  });

  await test("the agent page: viewer from the session, the block mounted, ONE voice picker", async () => {
    for (const admin of [false, true]) {
      const viewers: string[] = [];
      const c = connector();
      const v = fullViewOf(OPENAI_STORED, "openai", admin ? "admin" : "tenant");
      const html = wrap("fr", await renderAgentPage("fr", c.id, pageDeps(c, admin, viewers, v)));
      assert.deepEqual(viewers, [admin ? "admin" : "tenant"]);
      assert.ok(html.includes("data-voice-style"), "the block");
      assert.equal((html.match(/class="vx-voices"/g) ?? []).length, 1, "one voice picker on the page");
      assert.equal((html.match(/data-in-test="/g) ?? []).length, admin ? 2 : 0);
    }
    // No view → no block, the editor keeps its voice row.
    const c = connector();
    const html = wrap("fr", await renderAgentPage("fr", c.id, pageDeps(c, false, [], null)));
    assert.ok(!html.includes("data-voice-style"));
    assert.equal((html.match(/class="vx-voices"/g) ?? []).length, 1, "the editor's picker");
    // A failing read → no block, the page renders.
    const failing = { ...pageDeps(c, false, [], null), loadVoiceView: async () => Promise.reject(new Error("mock read failure")) };
    assert.ok(!wrap("fr", await renderAgentPage("fr", c.id, failing)).includes("data-voice-style"));
  });

  await test("the agent page: the mic only behind VOX_MIC_TEST=on, for the tenant's own session (vox-mic-test-mount)", async () => {
    const page = async (env: Record<string, string>, over: { admin?: boolean; mode?: "lead" | "voice" } = {}) => {
      const admin = over.admin ?? false;
      const c = connector({ mode: over.mode ?? "voice" });
      const deps = pageDeps(c, admin, [], fullViewOf(OPENAI_STORED, "openai", admin ? "admin" : "tenant"));
      return wrap("fr", await renderAgentPage("fr", c.id, { ...deps, env: { ...deps.env, ...env } }));
    };
    const SHORT = "«\u202fÉcouter\u202f» fait entendre la voix seule.";
    const FULL = "«\u202fÉcouter\u202f» fait entendre la voix seule\u202f; le style s'entend au micro.";
    const hasMic = (html: string) => html.includes("vx-acct-mic") || html.includes("data-vx-mic");
    // Switch unset (today's prod), off, or any other value: NOTHING for the mic, the short hint.
    for (const env of [{}, { VOX_MIC_TEST: "off" }, { VOX_MIC_TEST: "yes" }] as Record<string, string>[]) {
      const html = await page(env);
      assert.ok(html.includes("data-voice-style"), "the block");
      assert.ok(!hasMic(html) && !text(html).includes("Tester au micro"), `switch ${JSON.stringify(env)}: no mic markup`);
      assert.ok(text(html).includes(SHORT) && !text(html).includes(FULL), "the short hint");
    }
    // On: the mic (idle) in the ultramarine HEADER (VP 14/12), not in « Voix et style »; its lines, the full hint.
    const on = await page({ VOX_MIC_TEST: "on" });
    assert.ok(on.includes('data-vx-mic="idle"'), "the mic, idle");
    const headAt = on.indexOf("data-agent-head");
    const micAt = on.indexOf("data-vx-mic");
    assert.ok(headAt >= 0 && micAt > headAt && micAt < on.indexOf("data-voice-style"), "the mic sits in the header, above the voice block");
    assert.equal((on.match(/data-vx-mic=/g) ?? []).length, 1, "one mic on the page");
    const RELAY_VOICE = "Chaque phrase que vous dites part vers votre agent\u202f; Tamara dit sa réponse.";
    const RELAY_LEAD = "Tamara répond, et interroge votre agent quand il le faut.";
    for (const s of ["Tester au micro", "Avec la voix et le style enregistrés, sans passer par le numéro.", "2 minutes maximum, décomptées de vos minutes d'appel.", RELAY_VOICE, FULL]) assert.ok(text(on).includes(s), `on: « ${s} »`);
    assert.ok(!text(on).includes(SHORT), "the full hint replaces the short one");
    // One relay line per role.
    const lead = text(await page({ VOX_MIC_TEST: "on" }, { mode: "lead" }));
    assert.ok(lead.includes(RELAY_LEAD) && !lead.includes(RELAY_VOICE), "lead: its own relay line");
    // An admin viewing a tenant, switch ON: the PLAIN block (VP 08/12: the mic is tenant-only).
    for (const env of [{ VOX_MIC_TEST: "on" }, {}] as Record<string, string>[]) {
      const admin = await page(env, { admin: true });
      assert.ok(admin.includes("data-voice-style"), `admin ${JSON.stringify(env)}: the block`);
      assert.ok(!hasMic(admin) && !text(admin).includes("Tester au micro"), `admin ${JSON.stringify(env)}: no mic markup`);
      assert.ok(text(admin).includes(SHORT) && !text(admin).includes(FULL), `admin ${JSON.stringify(env)}: the short hint`);
    }
    // The mic's markup holds no internal word either.
    assert.deepEqual([...on.matchAll(INTERNAL_WORDS)].map((m) => m[0]), [], "no supplier / model word with the mic");
  });

  await test("the mic is the header's (VP 14/12): the block draws none, its hint only says the style is heard there; micProfileFor stays the save's profile", () => {
    const o = viewOf(OPENAI_STORED, "openai", "tenant");
    const renderWith = (state: VoiceStyleState, micTest?: true) =>
      wrap("fr", h(VoiceStyleBlockView, { state, voiceChoice: OPENAI_CHOICE, samples: {}, playing: null, onListen() {}, write: true, busy: false, ...(micTest ? { micTest } : {}), onDraft() {}, onSave() {} }));
    for (const st of [stateOf(o), { ...stateOf(o), draft: editDraftScale(o, draftFromView(o, "liat"), "speed", 4) }]) {
      assert.ok(!/data-vx-mic|vx-acct-mic/.test(renderWith(st, true)), "no mic inside the block (on)");
      assert.ok(!/data-vx-mic|vx-acct-mic/.test(renderWith(st)), "no mic inside the block (off)");
    }
    const edited = { ...stateOf(o), draft: editDraftScale(o, draftFromView(o, "liat"), "speed", 4) };
    assert.deepEqual(micProfileFor(stateOf(o)), {}, "nothing edited → {} (the saved voice)");
    assert.deepEqual(micProfileFor(edited), saveBody(o, edited.draft)!.profile, "micProfileFor = the save's profile (the one rule)");
    assert.ok(!JSON.stringify(micProfileFor(edited)).includes("engine") && !JSON.stringify(micProfileFor(edited)).includes(MODEL), "no engine / model");
  });

  await test("the agent page: « Écouter » from the server's selection; no internal word in the block's HTML", async () => {
    const c = connector();
    const v = fullViewOf(OPENAI_STORED, "openai", "tenant");
    const html = wrap("fr", await renderAgentPage("fr", c.id, pageDeps(c, false, [], v)));
    const block = html.slice(html.indexOf("data-voice-style"));
    assert.ok(block.includes('data-listen="liat"'), "voice 1 has « Écouter » (marin, fr)");
    assert.ok(block.includes('data-listen="noam"'), "voice 2 has « Écouter » (cedar, fr)");
    assert.deepEqual([...block.matchAll(INTERNAL_WORDS)].map((m) => m[0]), [], "no supplier / model word in the block's HTML");
  });

  /** Every prop the page hands its components (what the RSC payload carries), as JSON. */
  const propsJson = (node: unknown): string => {
    const seen = new Set<unknown>();
    const out: unknown[] = [];
    const walk = (n: unknown) => {
      if (!n || typeof n !== "object" || seen.has(n)) return;
      seen.add(n);
      if (Array.isArray(n)) return n.forEach(walk);
      const el = n as { props?: Record<string, unknown> };
      if (el.props && typeof el.props === "object") {
        out.push(el.props);
        for (const v of Object.values(el.props)) walk(v);
      }
    };
    walk(node);
    return JSON.stringify(out, (_k, v) => (typeof v === "function" ? undefined : v));
  };

  await test("payload audit: the agent page's props (tenant Grok / OpenAI, admin) name no engine, model or supplier", async () => {
    for (const [engine, admin, voice] of [["xai", false, GROK_STORED], ["openai", false, OPENAI_STORED], ["openai", true, OPENAI_STORED], ["gemini", true, stored({ engine: "gemini" })]] as const) {
      const c = connector({ name: "agent-a" });
      const v = fullViewOf(voice, engine, admin ? "admin" : "tenant");
      const tree = await renderAgentPage("fr", c.id, pageDeps(c, admin, [], v));
      const json = propsJson(tree);
      assert.ok(json.includes('"engineTag"') && json.includes(engineTagFor(engine, MODEL)), `${engine}: the block got the browser view`);
      assert.ok(json.includes("/api/voice/samples/") || engine !== "openai", `${engine}: the samples map is in the props`);
      assert.deepEqual([...new Set([...json.matchAll(INTERNAL_WORDS)].map((m) => m[0]))], [], `${engine} ${admin ? "admin" : "tenant"}: no internal word in the props`);
      assert.ok(!json.includes(MODEL), `${engine}: no model id`);
      const html = wrap("fr", tree);
      assert.deepEqual([...html.matchAll(INTERNAL_WORDS)].map((m) => m[0]), [], `${engine}: no internal word in the HTML`);
    }
    // Mutant: the full view in the props trips the audit.
    assert.ok([...JSON.stringify(fullViewOf(OPENAI_STORED, "openai", "tenant")).matchAll(INTERNAL_WORDS)].length > 0);
  });

  await test("answers are browser views: a 200 / 409 view naming an engine or a model is refused", async () => {
    const full = fullViewOf(OPENAI_STORED, "openai", "tenant");
    const r200 = await runVoiceSave({ saveVoice: async () => ({ status: 200, body: full }), fetchVoiceView: async () => assert.fail("no GET") }, "x", saveBody(before, draftEdited)!);
    assert.equal(r200.kind, "refused", "a server view (engine / model) is not rendered");
    const ok = await runVoiceSave({ saveVoice: async () => ({ status: 200, body: toBrowserView(full) }), fetchVoiceView: async () => assert.fail("no GET") }, "x", saveBody(before, draftEdited)!);
    assert.equal(ok.kind, "saved");
  });

  await test("« Arrêter » while playing, aria-pressed per state, both labels in one cell (same width)", () => {
    const o = viewOf(OPENAI_STORED, "openai", "tenant");
    const samples: VoiceSampleUrls = { "liat": { fr: "/api/voice/samples/marin/warm/fr?v=1.1" } };
    for (const [l, listen, stop] of [["fr", "Écouter", "Arrêter"], ["en", "Listen", "Stop"]] as const) {
      const idle = render(l, stateOf(o), { samples });
      assert.match(idle, new RegExp(`aria-pressed="false"[^>]*data-listen="liat"[^>]*><span class="vx-acct-listen"><span data-shown="">${listen}</span><span aria-hidden="true">${stop}</span></span>`), `${l}: idle reads ${listen}`);
      const on = render(l, stateOf(o), { samples, playing: "liat" });
      assert.match(on, new RegExp(`aria-pressed="true"[^>]*data-listen="liat" data-playing="true"><span class="vx-acct-listen"><span aria-hidden="true">${listen}</span><span data-shown="">${stop}</span></span>`), `${l}: playing reads ${stop}`);
    }
    const css = readFileSync(path.join(ROOT, "app/vox-site/vox.css"), "utf8");
    assert.match(css, /\.vx-acct-listen > span \{\s*grid-area: 1 \/ 1;/, "one grid cell for both labels");
    assert.match(css, /\.vx-acct-listen > span:not\(\[data-shown\]\) \{\s*visibility: hidden;/, "the other label keeps its width, invisible");
  });

  await test("sample URL = the voice × the resolved engine × the SELECTED language; no fallback to another language", async () => {
    const o = viewOf(OPENAI_STORED, "openai", "tenant");
    const byId = await connectorVoiceSamples("openai", ["voice-101", "voice-102"], ["fr", "en", "he"], false, sdeps);
    // The page hands the block the map keyed by SLUG (render.tsx voiceSamplesForView, #666).
    const samples: VoiceSampleUrls = { liat: byId["voice-101"], noam: byId["voice-102"] };
    // marin: fr + en; cedar: fr only (KEYS above).
    const rows = (language: "fr" | "en" | "he") => ["liat", "noam"].map((slug) => listenUrl(samples, slug, language));
    assert.deepEqual(rows("fr"), [samples.liat!.fr, samples.noam!.fr]);
    assert.match(rows("fr")[0]!, /\/liat\/warm\/fr\?/);
    assert.deepEqual(rows("en"), [samples.liat!.en, null], "en: cedar has none → hidden, no fr fallback");
    assert.match(rows("en")[0]!, /\/liat\/warm\/en\?/, "changing the language changes the row's URL");
    assert.deepEqual(rows("he"), [null, null]);
    const at = (language: "fr" | "en" | "he") => render("fr", { ...stateOf(o), draft: { ...draftFromView(o, "liat"), language } }, { samples });
    assert.equal((at("fr").match(/data-listen=/g) ?? []).length, 2);
    assert.equal((at("en").match(/data-listen=/g) ?? []).length, 1, "en: only marin's button");
    assert.ok(at("en").includes('data-listen="liat"') && !at("en").includes('data-listen="noam"'));
    assert.equal((at("he").match(/data-listen=/g) ?? []).length, 0, "he: no button at all");
    // Another engine's id never gets a sample.
    assert.deepEqual(Object.keys(await connectorVoiceSamples("openai", ["voice-309"], ["fr"], false, sdeps)), []);
  });

  await test("playback stops on unmount, on pagehide and on « Enregistrer la voix »", async () => {
    const mk = () => {
      const audios: { paused: boolean }[] = [];
      let playing: string | null = null;
      const listeners: Record<string, (() => void)[]> = {};
      const win = {
        addEventListener: (t: string, f: () => void) => (listeners[t] ??= []).push(f),
        removeEventListener: (t: string, f: () => void) => (listeners[t] = (listeners[t] ?? []).filter((x) => x !== f)),
      } as unknown as Window;
      const session = createListenSession(
        win,
        () => {
          const a = { paused: false, onended: null, play: async () => {}, pause: () => void (a.paused = true) };
          audios.push(a);
          return a;
        },
        (k) => (playing = k),
      );
      return { session, audios, listeners, get playing() { return playing; } };
    };
    const a = mk();
    a.session.toggle("liat", "/a");
    assert.equal(a.playing, "liat");
    a.listeners.pagehide.forEach((f) => f());
    assert.ok(a.audios[0].paused && a.playing === null, "pagehide stops it (back to « Écouter »)");
    const b = mk();
    b.session.toggle("liat", "/a");
    b.session.dispose();
    assert.ok(b.audios[0].paused && b.playing === null, "unmount stops it");
    assert.equal(b.listeners.pagehide.length, 0, "and removes its pagehide listener");
    const c = mk();
    c.session.toggle("liat", "/a");
    const order: string[] = [];
    const io: VoiceStyleIO = { saveVoice: async () => (order.push(`save(playing=${c.playing})`), { status: 200, body: savedView }), fetchVoiceView: async () => assert.fail("no GET") };
    const next = await saveVoiceStyle(prev, { io, connectorId: "x", stopPlayback: () => (order.push("stop"), c.session.stop()) });
    assert.deepEqual(order, ["stop", "save(playing=null)"], "« Enregistrer la voix » stops playback before the request");
    assert.ok(c.audios[0].paused);
    assert.equal(next?.status?.kind, "saved");
  });

  await test("the page: an admin session → the admin twin target with the account's id; a tenant → the tenant route", async () => {
    // The page: an admin session hands the block the admin target with the account's id; a tenant the tenant one.
    for (const admin of [false, true]) {
      const c = connector();
      const tree = await renderAgentPage("fr", c.id, pageDeps(c, admin, [], fullViewOf(OPENAI_STORED, "openai", admin ? "admin" : "tenant")));
      const json = propsJson(tree);
      assert.ok(json.includes(admin ? '"target":{"viewer":"admin","userId":"user-mock"}' : '"target":{"viewer":"tenant"}'), `${admin ? "admin" : "tenant"} target`);
    }
  });

  await test("a switched-off agent: the block saves like any other", async () => {
    const c = connector({ enabled: false, state: "off" });
    const v = fullViewOf(OPENAI_STORED, "openai", "tenant");
    const html = wrap("fr", await renderAgentPage("fr", c.id, pageDeps(c, false, [], v)));
    assert.ok(html.includes("data-voice-style") && html.includes("data-voice-save"), "the save button is there");
    const r = await run({ status: 200, body: savedView });
    assert.equal(r.out.kind, "saved");
  });

  console.log(`vox-voice-style-block: ${passed} passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
