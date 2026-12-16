// « Voix et style », #598: each call language is SERVED on its own engine
// (view.byLanguage). The section (the ONE voice module through vox's adapter,
// components/voice-module-adapters/vox.ts: the deleted VoiceStyleBlock's
// rendering assertions now read the adapter's module props), on a language change:
//   1. swaps the voice list and the scales to that language's engine; the
//      PATCH sends THAT language's engineTag; a moved stop on a control the
//      new engine does not show is DROPPED (never sent);
//   2. keeps the picked voice when offered there;
//   3. else PRE-SELECTS its equivalent (an unsaved change, the « closest »
//      line, the save enabled: language + that voiceId);
//   4. equivalent null → clears the voice, the « choose » line, the save
//      DISABLED until a voice is picked;
//   5. « Écouter » in the new language: the samples are chosen per language on
//      that language's served engine (server side), URLs only;
//   6. back to the saved language with nothing else edited → clean;
//   7. a 409 engine_changed renders the returned view + its sentence.
// The anti-loop path: a default Grok account → « Hébreu » → the OpenAI
// equivalent pre-selected → ONE save body { language he, voiceId, he's tag }.
// Mock data only, no DB, no network.
// Run with:  npx tsx scripts/tests/vox-voice-style-languages.test.ts
import { setRequestHeaders } from "./lib/site-render-harness";

import assert from "node:assert/strict";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { VoxAccountDeps } from "../../app/vox-site/[locale]/compte/account-source";
import { renderAgentPage, voiceSamplesForView } from "../../app/vox-site/[locale]/compte/render";
import { voxMessages } from "../../components/vox/i18n";
import type { VoxLocale } from "../../components/vox/locales";
import { ToastProvider } from "../../components/vox/Toast";
import { runVoiceSave } from "../../components/vox/voice-style-client";
import { changeLanguage, draftDirty, draftFromView, editDraftScale, needsVoice, pickVoice, saveBody } from "../../components/vox/voice-style-draft";
import { initialPick, listenUrl, stateAfterSave, stateDirty, voiceChoiceFor, voxApply, voxDraft, voxModuleProps, voxNoteKeys, voxSaveBody, type VoiceStyleState } from "../../components/voice-module-adapters/vox";
import { sentenceKey } from "../../components/vox/voice-style-client";
import type { VoxVoiceChoice } from "../../components/vox/voices";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import type { ConnectorsPageView, ConnectorView } from "../../lib/connectors/types";
import type { RealtimeProvider } from "../../lib/realtime-provider";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { catalogueVoice, equivalentVoice } from "../../lib/voice/catalogue";
import { voiceDisplayName } from "../../lib/voice/display-names";
import { voiceSlug } from "../../lib/voice/voice-label";
import { connectorVoiceSamples, type VoiceSampleUrls } from "../../lib/voice/connector-voice-samples";
import { defaultEngineLanguages } from "../../lib/engine-languages";
import { engineTagFor, toBrowserView, type ConnectorVoiceView, type VoiceLanguageEntry, type VoiceViewControl } from "../../lib/voice/connector-voice-view";
import { PATTERN as INTERNAL_WORDS } from "../tenant-bundle-match.mjs";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/[ \t\n\r]+/g, " ");
const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(ToastProvider, null, node))));

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

// ── Mock views, the shape loadConnectorVoiceView builds ─────────────────────
const XAI = ["voice-309", "voice-302", "voice-317", "voice-322", "voice-314", "voice-320"]; // Grok's recommended
const OAI = ["voice-101", "voice-112", "voice-104", "voice-102", "voice-103", "voice-113"]; // OpenAI's recommended
const MODEL: Record<RealtimeProvider, string> = { xai: "mock-model-x", openai: "mock-model-o", gemini: "mock-model-g" };
const TAG = (e: RealtimeProvider) => engineTagFor(e, MODEL[e]);
const opt = (id: string) => {
  const v = catalogueVoice(id)!;
  return { id, gender: v.gender, recommended: true };
};
/** The browser's form of a voice (issue #666): its slug and name, never our id. */
const SLUG = (id: string) => voiceSlug(id);
const browserOpt = (id: string) => ({ slug: SLUG(id), label: voiceDisplayName(id) ?? "", gender: catalogueVoice(id)!.gender, recommended: true });
const SPEED = (stop: number): VoiceViewControl => ({ key: "speed", inTest: false, stop, isDefault: stop === 2, fromPreset: false });
function entry(engine: RealtimeProvider, ids: string[], controls: VoiceViewControl[], nulls: string[] = []): VoiceLanguageEntry {
  const live = new Set(ids);
  const equivalentOf: Record<string, string | null> = {};
  for (const k of [...XAI, ...OAI]) {
    const eq = equivalentVoice(k, engine);
    equivalentOf[k] = nulls.includes(k) ? null : eq && live.has(eq.id) ? eq.id : null;
  }
  return { engineTag: TAG(engine), voices: ids.map(opt), controls, equivalentOf };
}
const LANGS = (def: "fr" | "he") => (["fr", "en", "he"] as const).map((code) => ({ code, isDefault: code === def }));
/** A default Grok account (fr / en on Grok, he served on OpenAI by the ENGINE × LANGUAGE fallback). */
function grokFull(nulls: string[] = []): ConnectorVoiceView {
  return {
    profile: { voiceId: "marin", engine: "xai", model: null },
    engine: "xai",
    model: MODEL.xai,
    ifMatch: "0123456789abcdef",
    display: { controls: [], languages: LANGS("fr") },
    byLanguage: { fr: entry("xai", XAI, []), en: entry("xai", XAI, []), he: entry("openai", OAI, [SPEED(2)], nulls) },
    served: { fr: { engine: "xai", model: MODEL.xai }, en: { engine: "xai", model: MODEL.xai }, he: { engine: "openai", model: MODEL.openai }, auto: { engine: "xai", model: MODEL.xai } },
  };
}
/** The mirror: a Hebrew agent (he on OpenAI with its speed, fr / en on Grok). */
function hebrewFull(): ConnectorVoiceView {
  return { ...grokFull(), profile: { voiceId: "marin", engine: "openai", model: null, language: { preferred: "he" } }, engine: "openai", model: MODEL.openai, display: { controls: [SPEED(3)], languages: LANGS("fr") }, byLanguage: { fr: entry("xai", XAI, []), en: entry("xai", XAI, []), he: entry("openai", OAI, [SPEED(3)]) } };
}
const GROK_CHOICE: VoxVoiceChoice = { current: SLUG("voice-309"), options: XAI.map(browserOpt) };
const HE_CHOICE: VoxVoiceChoice = { current: SLUG("voice-101"), options: OAI.map(browserOpt) };

const LABELS = { autoEngine: "AUTO-MOCK", language: (code: string) => `LANG-${code}` };
/** What the module receives for a state (the block's rendering assertions read these now). */
const props = (state: VoiceStyleState, choice: VoxVoiceChoice, samples: VoiceSampleUrls = {}) => voxModuleProps(state, choice, samples, { admin: false, micTest: false, labels: LABELS });
/** A Vox message by its key. */
const msg = (locale: VoxLocale, key: string): string => {
  let node: unknown = (voxMessages(locale) as unknown as { Vox: unknown }).Vox;
  for (const k of key.split(".")) node = (node as Record<string, unknown>)[k];
  assert.equal(typeof node, "string", `${locale}: ${key} is a message`);
  return node as string;
};

async function main() {
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  console.log("vox « Voix et style » per call language (#598)");
  const grok = toBrowserView(grokFull());

  await test("1. the language select swaps the voices + scales to that language's engine; the save sends ITS engineTag", () => {
    const d0 = draftFromView(grok, initialPick(GROK_CHOICE));
    assert.equal(d0.language, "fr");
    assert.deepEqual(d0.scales, [], "Grok: no scale");
    const he = changeLanguage(grok, d0, "he");
    assert.deepEqual(he.scales.map((s) => s.key), ["speed"], "he on OpenAI: its speed");
    const choice = voiceChoiceFor(grok, he, GROK_CHOICE)!;
    assert.deepEqual(choice.options.map((o) => o.slug).sort(), OAI.map(SLUG).sort(), "the OpenAI voices (by slug)");
    assert.equal(choice.current, null, "no « current » outside the saved language");
    assert.equal(saveBody(grok, he)!.engineTag, TAG("openai"));
    const p = props({ view: grok, draft: he, status: null }, GROK_CHOICE);
    assert.equal(p.capabilities.pace, true, "the speed (« Rythme de parole ») shows");
    // VP 14/12: each voice reads its name (lib/voice/display-names.ts): voice-101 « Liat », Grok's voice-309 « Ella ».
    assert.ok(p.voices.some((v) => v.name === "Liat") && !p.voices.some((v) => v.name === "Ella"), "the OpenAI list, not Grok's");
    // Through the module's edit: the same draft as changeLanguage.
    const viaModule = voxApply({ view: grok, draft: d0, status: null }, { ...voxDraft({ view: grok, draft: d0, status: null }), language: { preferred: "he" } }, { kind: "language" });
    assert.deepEqual(viaModule.draft, he, "a module language edit = changeLanguage");
  });

  await test("1b. a moved stop on a control the new engine doesn't show is DROPPED (never sent)", () => {
    const he = changeLanguage(grok, draftFromView(grok, "ella"), "he");
    const moved = editDraftScale(grok, he, "speed", 4);
    assert.deepEqual(saveBody(grok, moved)!.profile.style, { speed: 4 }, "on he: the moved speed is sent");
    const fr = changeLanguage(grok, moved, "fr");
    assert.deepEqual(fr.scales, []);
    const body = saveBody(grok, { ...fr });
    assert.ok(!body || !("style" in body.profile), "back on Grok: no style in the body");
    // A control visible on both engines keeps its moved stop.
    const two = toBrowserView({ ...grokFull(), byLanguage: { ...grokFull().byLanguage, fr: entry("xai", XAI, [SPEED(2)]) }, display: { controls: [SPEED(2)], languages: LANGS("fr") } });
    const kept = changeLanguage(two, editDraftScale(two, draftFromView(two, "ella"), "speed", 0), "he");
    assert.equal(kept.scales[0].stop, 0, "a control shown on both engines keeps the moved stop");
  });

  await test("the rows (VP): the language row, then the voices of THAT language's engine; the one-language row too", () => {
    const he = changeLanguage(grok, draftFromView(grok, "ella"), "he");
    const p = props({ view: grok, draft: he, status: null }, GROK_CHOICE);
    assert.equal(p.capabilities.languageRow, true);
    assert.deepEqual(p.languages!.map((l) => l.id), ["fr", "en", "he"]);
    assert.equal(p.value.language?.preferred, "he");
    assert.deepEqual(p.voices.map((v) => v.id).sort(), OAI.map(SLUG).sort(), "the voices follow the language (the module's layout is fixed: language above the cards)");
    const one = toBrowserView({ ...grokFull(), display: { controls: [], languages: [{ code: "fr", isDefault: true }] }, byLanguage: { fr: entry("xai", XAI, []) } });
    const p1 = props({ view: one, draft: draftFromView(one, "ella"), status: null }, GROK_CHOICE);
    assert.equal(p1.capabilities.languageRow, true, "the one-language row too");
    assert.deepEqual(p1.languages, [{ id: "fr", label: "LANG-fr" }]);
  });

  await test("2. the picked voice is kept when the new language offers it", () => {
    const en = changeLanguage(grok, draftFromView(grok, "ella"), "en");
    assert.equal(en.pick, "ella");
    assert.equal(en.voiceNote, null);
    const unsaved = changeLanguage(grok, pickVoice(draftFromView(grok, "ella"), "nils"), "en");
    assert.equal(unsaved.pick, "nils", "an unsaved pick is kept too");
  });

  await test("3. the anti-loop path: Grok account → « Hébreu » → the OpenAI equivalent pre-selected → ONE save body", () => {
    const he = changeLanguage(grok, draftFromView(grok, initialPick(GROK_CHOICE)), "he");
    const eq = SLUG(equivalentVoice("voice-309", "openai")!.id);
    assert.equal(he.pick, eq, "the equivalent of the saved voice");
    assert.equal(he.voiceNote, "closest");
    assert.deepEqual(saveBody(grok, he), { profile: { voiceId: eq, language: { preferred: "he" } }, engineTag: TAG("openai"), ifMatch: grok.ifMatch });
    assert.equal(draftDirty(grok, he), true);
    // The line depends on a sample of the pre-selected voice in that language (VP): with one, « Écoutez-la… »; without, « Vous pouvez en choisir une autre. ».
    const withSample: VoiceSampleUrls = { [eq]: { he: "/api/voice/samples/marin/warm/he?v=1.1" } };
    const st: VoiceStyleState = { view: grok, draft: he, status: null };
    for (const [l, listen, noSample] of [
      ["fr", "Voix équivalente pour cette langue. Écoutez-la, ou choisissez-en une autre.", "Voix équivalente pour cette langue. Vous pouvez en choisir une autre."],
      ["en", "Equivalent voice for this language. Listen to it, or choose another.", "Equivalent voice for this language. You can choose another."],
    ] as const) {
      assert.equal(msg(l, voxNoteKeys(st, withSample).voice!), listen, `${l}: with a sample → « ${listen} »`);
      assert.equal(msg(l, voxNoteKeys(st, {}).voice!), noSample, `${l}: no sample in that language → « ${noSample} »`);
      assert.equal(msg(l, voxNoteKeys(st, { [eq]: { fr: "/api/voice/samples/marin/warm/fr?v=1.1" } }).voice!), noSample, `${l}: a sample in ANOTHER language does not count`);
    }
    assert.notEqual(voxSaveBody(st, he, [{ kind: "language" }]), null, "the bar can save (language + the pre-selected voice)");
    const p = props(st, GROK_CHOICE);
    assert.equal(p.value.voiceId, eq, "the equivalent is selected");
    assert.equal(p.voices.find((v) => v.id === eq)!.name, voiceDisplayName(equivalentVoice("voice-309", "openai")!.id), "by its name");
    // A user pick replaces it, the line goes.
    const mine = pickVoice(he, "noam");
    assert.equal(mine.voiceNote, null);
    assert.equal(saveBody(grok, mine)!.profile.voiceId, "noam");
  });

  await test("4. no equivalent → the voice cleared, « choose », the save DISABLED until a voice is picked", () => {
    const g = toBrowserView(grokFull(["voice-309"]));
    const he = changeLanguage(g, draftFromView(g, "ella"), "he");
    assert.equal(he.pick, "");
    assert.equal(he.voiceNote, "choose");
    assert.equal(needsVoice(he), true);
    assert.equal(saveBody(g, he), null, "nothing savable");
    const st: VoiceStyleState = { view: g, draft: he, status: null };
    for (const [l, line] of [["fr", "Choisissez une voix pour cette langue."], ["en", "Choose a voice for this language."]] as const) {
      assert.equal(msg(l, voxNoteKeys(st, {}).voice!), line, `${l}: the choose line`);
    }
    assert.equal(voxSaveBody(st, he, [{ kind: "language" }]), null, "the bar has nothing to save (disabled)");
    assert.equal(stateDirty(st), true, "but the section is dirty (the marker)");
    const p = props(st, GROK_CHOICE);
    assert.ok(p.voices.some((v) => v.name === "Liat") && p.value.voiceId === "", "the list shows, no voice selected");
    const picked = pickVoice(he, "liat");
    assert.deepEqual(saveBody(g, picked)!.profile, { voiceId: "liat", language: { preferred: "he" } }, "a pick makes it savable");
  });

  await test("6. back to the saved language with nothing else edited → clean (no unsaved marker)", () => {
    const d0 = draftFromView(grok, "ella");
    const back = changeLanguage(grok, changeLanguage(grok, d0, "he"), "fr");
    assert.equal(back.pick, "ella");
    assert.equal(back.voiceNote, null);
    assert.equal(draftDirty(grok, back), false);
    assert.equal(saveBody(grok, back), null);
    assert.equal(stateDirty({ view: grok, draft: back, status: null }), false, "no unsaved marker on the bar");
    // Through « choose » too.
    const g = toBrowserView(grokFull(["voice-309"]));
    const back2 = changeLanguage(g, changeLanguage(g, draftFromView(g, "ella"), "he"), "fr");
    assert.equal(draftDirty(g, back2), false);
    // A real edit is kept: the user's own pick on he, then back to fr → still an edit.
    const own = changeLanguage(grok, pickVoice(changeLanguage(grok, d0, "he"), "noam"), "fr");
    assert.equal(draftDirty(grok, own), true, "a pick the customer made is not undone");
  });

  await test("the mirror: a Hebrew agent, « Français » → the Grok equivalent, Grok's tag, the speed dropped", () => {
    const hv = toBrowserView(hebrewFull());
    const d0 = draftFromView(hv, initialPick(HE_CHOICE));
    assert.equal(d0.language, "he");
    assert.deepEqual(d0.scales.map((s) => [s.key, s.stop]), [["speed", 3]]);
    const moved = editDraftScale(hv, d0, "speed", 4);
    const fr = changeLanguage(hv, moved, "fr");
    const eq = SLUG(equivalentVoice("voice-101", "xai")!.id);
    assert.equal(fr.pick, eq);
    assert.deepEqual(saveBody(hv, fr), { profile: { voiceId: eq, language: { preferred: "fr" } }, engineTag: TAG("xai"), ifMatch: hv.ifMatch }, "no style (dropped), Grok's tag");
  });

  await test("5. « Écouter » per language: the samples chosen on each language's served engine, the selected language's URL", async () => {
    const NOW = new Date("2026-12-01T10:00:00Z");
    const keys = [
      { voiceId: "eve", style: "warm" as const, language: "fr" as const, createdAt: NOW },
      { voiceId: "voice-309", style: "warm" as const, language: "fr" as const, createdAt: NOW },
      { voiceId: "marin", style: "warm" as const, language: "he" as const, createdAt: NOW },
      { voiceId: "marin", style: "warm" as const, language: "fr" as const, createdAt: NOW },
    ];
    const table = { ...defaultEngineLanguages(), openai: { "*": ["fr", "en", "he"] } };
    const calls: string[] = [];
    const load: NonNullable<VoxAccountDeps["loadVoiceSamples"]> = (engine, ids, langs, isAdmin) => {
      calls.push(`${engine}:${langs.join(",")}`);
      return connectorVoiceSamples(engine, ids, langs, isAdmin, { keys: async () => keys, table: async () => table });
    };
    const samples = await voiceSamplesForView(grokFull(), { options: XAI.map(opt) }, false, load);
    assert.ok(calls.includes("openai:he") && calls.includes("xai:fr"), `per language on its engine (${calls.join(" ")})`);
    assert.match(listenUrl(samples, "ella", "fr")!, /\/ella\/warm\/fr\?/, "Grok voice in fr (its slug in the URL)");
    assert.match(listenUrl(samples, "liat", "he")!, /\/liat\/warm\/he\?/, "the OpenAI voice in he (its own sample, by slug)");
    assert.equal(listenUrl(samples, "liat", "fr"), null, "no fr sample for an OpenAI voice: fr is served on Grok");
    assert.deepEqual([...JSON.stringify(samples).matchAll(INTERNAL_WORDS)].map((m) => m[0]), [], "URLs only, no supplier word");
    // The block plays the selected language's sample: after « Hébreu », voice 1 (marin) has « Écouter ».
    const he = changeLanguage(grok, draftFromView(grok, "ella"), "he");
    const card = props({ view: grok, draft: he, status: null }, GROK_CHOICE, samples).voices.find((v) => v.id === "liat");
    assert.match(card?.sampleUrl ?? "", /\/liat\/warm\/he\?/, "« Écouter » on the OpenAI voice in he");
  });

  await test("7. a 409 engine_changed: the returned view in place + its sentence", async () => {
    const d = changeLanguage(grok, draftFromView(grok, "ella"), "he");
    const fresh = toBrowserView(hebrewFull());
    const out = await runVoiceSave({ saveVoice: async () => ({ status: 409, body: { error: "engine_changed", view: fresh } }), fetchVoiceView: async () => assert.fail("no GET") }, "x", saveBody(grok, d)!);
    const next = stateAfterSave({ view: grok, draft: d, status: null }, out);
    assert.equal(next.view, fresh);
    assert.equal(draftDirty(next.view, next.draft), false, "the draft is reset to the returned view");
    assert.equal(next.status?.kind, "error");
    assert.ok(next.status?.kind === "error" && msg("fr", sentenceKey(next.status.sentence)).includes("Les réglages disponibles ont changé."));
  });

  await test("the page props (byLanguage included) pass the bundle PATTERN; served never leaves the server", async () => {
    const c: ConnectorView = { id: "00000000-0000-4000-8000-0000000000b1", name: "agent-a", numberE164: "+33100000009", numberLabel: "LABEL-MOCK", mode: "lead", enabled: true, derived: false, state: "online", lastCallAt: null, lastTestAt: null, lastTestOk: null, secretSet: true, deletable: true };
    const page: ConnectorsPageView = { connectors: [c], limits: { max: 5, used: 1, inTrial: false }, canAdd: { ok: true, price: { monthly: 23, currency: "EUR" } }, legacyConversion: { willConvert: false, numberE164: null } };
    for (const admin of [false, true]) {
      const deps: VoxAccountDeps = {
        userId: async () => "user-mock",
        isAdmin: async () => admin,
        loadPage: async () => page,
        loadVoiceChoice: async () => ({ current: "voice-309", options: XAI.map((id) => ({ ...opt(id) })) }),
        loadVoiceView: async () => grokFull(),
        loadVoiceSamples: async (_e, ids, langs) => Object.fromEntries(ids.map((id) => [id, Object.fromEntries(langs.map((l) => [l, `/api/voice/samples/${id}/warm/${l}?v=1.1`]))])),
        env: { CLIENT_AGENT: "all", CONNECTORS_WRITE: "on" },
      };
      const tree = await renderAgentPage("fr", c.id, deps);
      // « Moteur vocal » (VP, #598): the value without « le même pour tous les agents », the hint names the language.
      const pageHtml = wrap("fr", tree);
      const fact = pageHtml.slice(pageHtml.lastIndexOf("<dt>", pageHtml.indexOf(`data-account-fact="engine"`)), pageHtml.indexOf("</dd>", pageHtml.indexOf(`data-account-fact="engine"`)));
      assert.ok(text(fact).includes("moteur vocal temps réel, de voix à voix quand Tamara mène") && !text(fact).includes("le même pour tous"), "the engine value");
      assert.ok(text(fact).includes("réglage du compte\u202f; peut changer selon la langue de l'appel"), "the engine hint");
      const seen = new Set<unknown>();
      const props: unknown[] = [];
      const walk = (n: unknown) => {
        if (!n || typeof n !== "object" || seen.has(n)) return;
        seen.add(n);
        if (Array.isArray(n)) return n.forEach(walk);
        const el = n as { props?: Record<string, unknown> };
        if (el.props && typeof el.props === "object") {
          props.push(el.props);
          for (const v of Object.values(el.props)) walk(v);
        }
      };
      walk(tree);
      const json = JSON.stringify(props, (_k, v) => (typeof v === "function" ? undefined : v));
      assert.ok(json.includes('"byLanguage"') && json.includes(TAG("openai")), `${admin ? "admin" : "tenant"}: byLanguage in the props`);
      assert.ok(!json.includes('"served"') && !json.includes("mock-model"), "served / models never in the props");
      assert.deepEqual([...new Set([...json.matchAll(INTERNAL_WORDS)].map((m) => m[0]))], [], `${admin ? "admin" : "tenant"}: no internal word`);
    }
  });

  console.log(`vox-voice-style-languages: ${passed} passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
