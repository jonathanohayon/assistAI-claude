// M3 MOUNT: « Moteur vocal » as the FIRST row of « Voix et style » on the vox agent
// page (since VP 16/12: the ONE voice module's engine row, fed by vox's adapter
// components/voice-module-adapters/vox.ts through VoxVoiceSection; the deleted
// VoiceStyleBlock's rendering assertions read the module's markup / props), ONLY with VOX_ENGINE_CHOICE=on
// (lib/voice/engine-choice-switch.ts voxEngineChoiceEnabled, the ONE reader)
// AND a view carrying the engine choice.
//   - switch OFF: the block's props are today's (no engineChoiceOn), the
//     Réglages engine row and its hint exactly as today, no engine row,
//     zero supplier / model word anywhere (props + markup);
//   - switch ON: the engine row first (engine → language → voices → scales),
//     the Réglages read-only engine row gone; the legacy state; decisions 6 / 7;
//     the PATCH body with engineOption; the 409 language_unsupported_by_engine;
//   - THE BUNDLE RULE: names ONLY at (b)'s allowed field paths for the engine
//     select component (payloadHits) and only inside its subtree
//     (outsideEngineSelect); a 409's `view.` too.
// Mock data only. Run with:  npx tsx scripts/tests/vox-engine-select-mount.test.ts
import { setRequestHeaders } from "./lib/site-render-harness";

import assert from "node:assert/strict";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { VoxAccountDeps } from "../../app/vox-site/[locale]/compte/account-source";
import { renderAgentPage, voiceSamplesForView } from "../../app/vox-site/[locale]/compte/render";
import { voxMessages } from "../../components/vox/i18n";
import type { VoxLocale } from "../../components/vox/locales";
import { Panel, PanelRow } from "../../components/vox/Panel";
import { ToastProvider } from "../../components/vox/Toast";
import { runVoiceSave, type VoiceStyleIO } from "../../components/vox/voice-style-client";
import { changeLanguage } from "../../components/vox/voice-style-draft";
import { bodyFor, micProfileFor, shownView, saveVoxVoice, stateAfterSave, stateDirty, stateForView, voxModuleProps, voxNoteKeys, voxSaveBody, withEngine, type VoiceStyleState } from "../../components/voice-module-adapters/vox";
import { VoxVoiceSection } from "../../components/voice-module-adapters/VoxVoiceSection";
import { sentenceKey } from "../../components/vox/voice-style-client";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import type { ConnectorsPageView, ConnectorView } from "../../lib/connectors/types";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { toBrowserView, type BrowserVoiceView, type ConnectorVoiceView } from "../../lib/voice/connector-voice-view";
import { ENGINE_DISPLAY_COMPONENT, hits, outsideEngineSelect, payloadHits } from "../tenant-bundle-match.mjs";
import { MOCK_BY_OPTION, MOCK_ENGINE_CHOICE, MOCK_LEGACY_CHOICE, MOCK_SERVER_BY_OPTION, OPT_A, OPT_B } from "./fixtures/engine-choice-mock";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(ToastProvider, null, node))));
const words = (m: Map<string, string[]>) => [...m.keys()];

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

// ── A vox view as loadConnectorVoiceView builds it (a Grok account, « Comme le compte »), switch ON / OFF ──
const LANGS = (codes: ("fr" | "en" | "he")[]) => codes.map((code) => ({ code, isDefault: code === "fr" }));
const strip = <T extends object>(m: T) => Object.fromEntries(Object.entries(m).map(([l, e]) => [l, (({ served: _s, ...rest }) => (void _s, rest))(e as { served?: unknown })])) as T;
function fullView(on: boolean, legacy = false): ConnectorVoiceView {
  const base: ConnectorVoiceView = legacy
    ? { profile: { voiceId: "eve", engine: "xai", model: "grok-voice-3.0", language: { preferred: "he" } }, engine: "xai", model: "grok-voice-3.0", ifMatch: "fedcba9876543210", display: { controls: [], languages: LANGS(["fr", "en"]) }, byLanguage: strip(MOCK_SERVER_BY_OPTION[OPT_B].byLanguage) }
    : { profile: { voiceId: "marin", engine: "xai", model: "grok-voice-3.0" }, engine: "xai", model: "grok-voice-3.0", ifMatch: "0123456789abcdef", display: { controls: [], languages: LANGS(["fr", "en", "he"]) }, byLanguage: strip(MOCK_SERVER_BY_OPTION.auto.byLanguage) };
  return on ? { ...base, engineChoice: legacy ? MOCK_LEGACY_CHOICE : MOCK_ENGINE_CHOICE, byOption: MOCK_SERVER_BY_OPTION } : base;
}
const connector: ConnectorView = { id: "00000000-0000-4000-8000-0000000000e1", name: "agent-a", numberE164: "+33100000009", numberLabel: "LABEL-MOCK", mode: "lead", enabled: true, derived: false, state: "online", lastCallAt: null, lastTestAt: null, lastTestOk: null, secretSet: true, deletable: true };
const page: ConnectorsPageView = { connectors: [connector], limits: { max: 5, used: 1, inTrial: false }, canAdd: { ok: true, price: { monthly: 23, currency: "EUR" } }, legacyConversion: { willConvert: false, numberE164: null } };
const deps = (switchOn: boolean, view: ConnectorVoiceView, admin = false): VoxAccountDeps => ({
  userId: async () => "user-mock",
  isAdmin: async () => admin,
  loadPage: async () => page,
  loadVoiceChoice: async () => ({ current: "voice-309", options: ["voice-309", "voice-322"].map((id, i) => ({ id, number: i ? 22 : 9, gender: i ? ("m" as const) : ("f" as const), recommended: true })) }),
  loadVoiceView: async () => view,
  loadVoiceSamples: async () => ({}),
  env: { CLIENT_AGENT: "all", CONNECTORS_WRITE: "on", ...(switchOn ? { VOX_ENGINE_CHOICE: "on" } : {}) },
});
/** Every React element's props in the page tree (what the RSC payload carries), with the element's type name. */
function elements(node: unknown): { type: string; props: Record<string, unknown> }[] {
  const out: { type: string; props: Record<string, unknown> }[] = [];
  const seen = new Set<unknown>();
  const walk = (n: unknown) => {
    if (!n || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) return n.forEach(walk);
    const el = n as { type?: unknown; props?: Record<string, unknown> };
    if (el.props && typeof el.props === "object") {
      const t = typeof el.type === "function" ? (el.type as { name?: string }).name ?? "?" : String(el.type);
      out.push({ type: t, props: el.props });
      for (const v of Object.values(el.props)) walk(v);
    }
  };
  walk(node);
  return out;
}
const shownViewOf = (s: VoiceStyleState) => shownView(s);
const LABELS = { autoEngine: "AUTO-MOCK", language: (code: string) => `LANG-${code}` };
const props = (s: VoiceStyleState, samples = {}, choice: Parameters<typeof voxModuleProps>[1] = null) => voxModuleProps(s, choice, samples, { admin: false, micTest: false, labels: LABELS });
/** A Vox message by its key. */
const msg = (locale: VoxLocale, key: string): string => {
  let node: unknown = (voxMessages(locale) as unknown as { Vox: unknown }).Vox;
  for (const k of key.split(".")) node = (node as Record<string, unknown>)[k];
  assert.equal(typeof node, "string", `${locale}: ${key} is a message`);
  return node as string;
};
const text = (html: string) => html.replace(/<\/?span[^>]*>/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/[ \t\n\r]+/g, " ");
const json = (v: unknown) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "function" ? undefined : x)));

async function main() {
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  console.log("vox engine row MOUNT (M3)");

  await test("switch OFF: the block's props are today's, the Réglages engine row + hint as today, no engine row, ZERO names", async () => {
    for (const viewOn of [false, true]) {
      // viewOn: a view that (wrongly) carries the choice: the page switch still keeps the row out.
      const tree = await renderAgentPage("fr", connector.id, deps(false, fullView(viewOn)));
      const els = elements(tree);
      const block = els.find((e) => e.type === "VoxVoiceSection")!;
      assert.deepEqual(Object.keys(block.props).sort(), ["accountId", "connectorId", "locale", "samples", "target", "view", "voiceChoice", "write"], "no engineChoiceOn key");
      const editor = els.find((e) => e.type === "AgentEditor")!;
      assert.ok(!("engineInVoiceStyle" in editor.props), "AgentEditor: today's props");
      const html = wrap("fr", tree);
      assert.ok(!html.includes("data-vx-engine-select") && !html.includes("data-voice-engine"), "no engine row");
      assert.match(html, /<dt>Moteur vocal<small>réglage du compte ; peut changer selon la langue de l&#x27;appel<\/small><\/dt><dd><span class="vx-editor__value" data-account-fact="engine">moteur vocal temps réel, de voix à voix quand Tamara mène<\/span><\/dd>/, "the Réglages engine row exactly as today");
      if (!viewOn) {
        assert.deepEqual(words(payloadHits(json(els.map((e) => e.props)))), [], "no name in any prop");
        assert.deepEqual(words(hits(html)), [], "no name in the markup");
      }
    }
  });

  await test("switch ON: « Moteur vocal » FIRST in « Voix et style » (engine → language → voices), the Réglages engine row gone", async () => {
    const tree = await renderAgentPage("fr", connector.id, deps(true, fullView(true)));
    const els = elements(tree);
    assert.equal(els.find((e) => e.type === "VoxVoiceSection")!.props.engineChoiceOn, true);
    assert.equal(els.find((e) => e.type === "AgentEditor")!.props.engineInVoiceStyle, true);
    const html = wrap("fr", tree);
    assert.ok(!html.includes('data-account-fact="engine"'), "the Réglages read-only engine row is not rendered");
    const block = html.slice(html.indexOf("data-voice-style"));
    const at = (n: string) => block.indexOf(n);
    assert.ok(at('data-voice-row="engine"') > 0 && at('data-voice-row="engine"') < at('data-voice-row="language"') && at('data-voice-row="language"') < at("data-voice-cards"), "engine → language → voices");
    // EngineSelect's hint, now the module's own engine-status line (data: engineStatus.autoMeans), same words.
    assert.ok(text(block).includes("Avec cette langue, les appels utilisent actuellement xAI · Grok Voice 3.0."), "the hint for fr (« Comme le compte »)");
    assert.ok(at("data-voice-engine-status") > at('data-voice-row="engine"') && at("data-voice-engine-status") < at('data-voice-row="language"'), "under the engine row");
    // On with a view that carries NO choice (the server's off state): today's block.
    const plain = elements(await renderAgentPage("fr", connector.id, deps(true, fullView(false))));
    assert.ok(!("engineChoiceOn" in plain.find((e) => e.type === "VoxVoiceSection")!.props), "no choice in the view → no engine row");
  });

  await test("the BUNDLE rule: names only at (b)'s allowed view fields, only inside the engine select; zero elsewhere", async () => {
    const tree = await renderAgentPage("fr", connector.id, deps(true, fullView(true)));
    const els = elements(tree);
    const block = els.find((e) => e.type === "VoxVoiceSection")!;
    const view = json(block.props.view);
    assert.ok(words(payloadHits(view)).length > 0, "the view carries the names (allow-list needed)");
    assert.deepEqual(words(payloadHits(view, { component: ENGINE_DISPLAY_COMPONENT })), [], "allowed: only the engine-display field paths");
    // Everything else the page hands its components: no name.
    const theView = block.props.view;
    const rest = JSON.parse(JSON.stringify(els.map((e) => e.props), (_k, x) => (typeof x === "function" || x === theView ? undefined : x)));
    assert.deepEqual(words(payloadHits(rest)), [], "no name outside the view's allowed fields");
    // A name moved to a NON-allowed field is caught.
    const leaked = { ...view, display: { ...view.display, note: "xAI" } };
    assert.ok(words(payloadHits(leaked, { component: ENGINE_DISPLAY_COMPONENT })).length > 0, "mutant: a name outside the allowed paths");
    assert.ok(words(payloadHits(view, { component: "components/voice-module-adapters/VoxVoiceSection.tsx" })).length > 0, "mutant: another component gets no allowance (the guard's allowance still names EngineSelect: an integrator item)");
    // A 409 body nests the view under `view.`.
    assert.deepEqual(words(payloadHits({ error: "engine_changed", view }, { component: ENGINE_DISPLAY_COMPONENT })), [], "the 409 view's fields");
    // The markup: names only inside the module's engine <select> and the engine note (the guard's two cut-outs).
    const html = wrap("fr", tree);
    assert.ok(words(hits(html)).length > 0, "the engine select renders names");
    assert.deepEqual(words(hits(outsideEngineSelect(html, { component: ENGINE_DISPLAY_COMPONENT }))), [], "none outside its subtree");
    assert.ok(words(hits(outsideEngineSelect(html.replace("</select>", "</select><p>xAI</p>"), { component: ENGINE_DISPLAY_COMPONENT }))).length > 0, "mutant: a name outside the select is caught");
  });

  // ── The block's state (switch on) ──
  const on = toBrowserView(fullView(true), "vox");
  const st = (v: BrowserVoiceView = on, pick = "ella") => stateForView(v, pick, true);

  await test("decisions 6 / 7 + the PATCH body with engineOption, through the block's state", async () => {
    // 7: a Grok account « Comme le compte » → OpenAI: the equivalent voice + the engine line.
    const s = withEngine(st(), OPT_A);
    assert.equal(s.engine!.option, OPT_A);
    assert.equal(s.draft.pick, "liat");
    assert.equal(s.draft.voiceNote, "closestEngine");
    assert.equal(stateDirty(s), true);
    const sent: unknown[] = [];
    const io: VoiceStyleIO = { saveVoice: async (_id, body) => (sent.push(body), { status: 200, body: on }), fetchVoiceView: async () => assert.fail("no GET") };
    await saveVoxVoice(s, [{ kind: "engine" }], { io, connectorId: connector.id });
    assert.deepEqual(sent[0], { profile: { voiceId: "liat" }, engineTag: "tag-a1", ifMatch: on.ifMatch, engineOption: OPT_A });
    // 6: « Hébreu » on « Comme le compte », then xAI: the language cleared, nothing savable.
    const he = { ...st(), draft: changeLanguage(on, st().draft, "he") };
    const d = withEngine(he, OPT_B);
    assert.equal(d.draft.language, null);
    assert.equal(bodyFor(d), null);
    assert.equal(msg("fr", voxNoteKeys(d, {}).language!), "Choisissez une langue pour ce moteur.");
    assert.equal(voxSaveBody(d, d.draft, [{ kind: "language" }, { kind: "engine" }]), null, "nothing savable on the bar");
    // Back to « Comme le compte » with nothing else: clean.
    assert.equal(stateDirty(withEngine(s, "auto")), false);
  });

  await test("the legacy state on the page: xAI selected, the language empty, the save disabled, no draft", async () => {
    const html = wrap("fr", await renderAgentPage("fr", connector.id, deps(true, fullView(true, true))));
    const block = html.slice(html.indexOf("data-voice-style"));
    assert.ok(block.includes(`<option value="${OPT_B}" selected="">`));
    assert.match(block, /<option value="" selected=""><\/option><option value="fr">/);
    assert.ok(text(block).includes("La langue enregistrée (Hébreu) n'est pas parlée par ce moteur"), "the storedMismatch line (engineStatus.storedMismatch)");
    assert.ok(!html.includes("data-unsaved"), "no unsaved marker at load");
    const legacy = toBrowserView(fullView(true, true), "vox");
    const s = stateForView(legacy, "ella", true);
    assert.equal(stateDirty(s), false);
    assert.deepEqual(bodyFor({ ...s, draft: changeLanguage(legacy, s.draft, "fr") }), { profile: { language: { preferred: "fr" } }, engineTag: "tag-b1", ifMatch: legacy.ifMatch });
    assert.equal((bodyFor(withEngine(s, "auto")) as { engineOption?: string }).engineOption, "auto");
  });

  await test("a 409 language_unsupported_by_engine: the returned view in place + « Choisissez une langue pour ce moteur. »", async () => {
    const s = withEngine(st(), OPT_A);
    const out = await runVoiceSave({ saveVoice: async () => ({ status: 409, body: { error: "language_unsupported_by_engine", view: on, detail: "RAW-MOCK" } }), fetchVoiceView: async () => assert.fail("no GET") }, connector.id, bodyFor(s)!);
    const next: VoiceStyleState = stateAfterSave(s, out);
    assert.equal(next.view, on);
    assert.equal(next.engine!.option, "auto", "the draft reset to the returned view");
    for (const [l, line] of [["fr", "Choisissez une langue pour ce moteur."], ["en", "Choose a language for this engine."]] as const) {
      assert.ok(next.status?.kind === "error" && msg(l, sentenceKey(next.status.sentence)) === line && !msg(l, sentenceKey(next.status.sentence)).includes("RAW-MOCK"), `${l}: the sentence`);
    }
  });

  await test("the stateful section: the switch prop absent → no engine row even with a view carrying the choice", () => {
    const html = wrap("fr", h(VoxVoiceSection, { locale: "fr", connectorId: connector.id, target: { viewer: "tenant" }, view: on, voiceChoice: null, samples: {}, write: true }));
    assert.ok(html.includes("data-voice-style") && !html.includes("data-voice-engine"));
    const withRow = wrap("fr", h(VoxVoiceSection, { locale: "fr", connectorId: connector.id, target: { viewer: "tenant" }, view: on, voiceChoice: null, samples: {}, write: true, engineChoiceOn: true }));
    assert.ok(withRow.includes("data-voice-engine"));
  });

  await test("the kit's PanelRow data-* pass-through changes NO other row's markup (byte-identical without data-*)", async () => {
    // origin/main's PanelRow, verbatim (components/vox/Panel.tsx before the pass-through): the reference.
    function MainPanelRow({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
      return h("div", { className: "vx-panel__row" }, h("dt", null, label, hint ? h("small", null, hint) : null), h("dd", null, children));
    }
    // A representative set of the shapes every vox panel passes (AgentEditor, AccountSettings, AgentWizard,
    // billing, help, « Voix et style »): a string / a <label> / a fragment label, with and without a
    // hint (string or element), text / element / several children.
    const shapes: { label: ReactNode; hint?: ReactNode; children: ReactNode }[] = [
      { label: "Nom", children: "agent-commandes" },
      { label: h("label", { htmlFor: "x-name" }, "Nom"), children: h("input", { id: "x-name", defaultValue: "a" }) },
      { label: "Moteur vocal", hint: "réglage du compte", children: h("span", { className: "vx-editor__value" }, "moteur vocal temps réel") },
      { label: h("span", { id: "v-label" }, "Voix"), hint: h("span", null, "« Écouter »"), children: [h("p", { key: 1 }, "a"), h("div", { key: 2 }, "b")] },
      { label: h("span", null, "Chaleur", h("span", { className: "vx-acct-voice__intest" }, " en test")), hint: undefined, children: null },
      { label: "Dernier appel", hint: "", children: "Aucun appel" },
    ];
    for (const sh of shapes) {
      const mine = renderToStaticMarkup(h(PanelRow, sh));
      const main = renderToStaticMarkup(h(MainPanelRow, sh));
      assert.equal(mine, main, `byte-identical: ${main.slice(0, 60)}`);
    }
    // The real panels: every row's root is exactly today's <div class="vx-panel__row">, but the engine row's (switch on).
    for (const switchOn of [false, true]) {
      const html = wrap("fr", await renderAgentPage("fr", connector.id, deps(switchOn, fullView(switchOn))));
      const roots = [...html.matchAll(/<div class="vx-panel__row"[^>]*>/g)].map((m) => m[0]);
      assert.ok(roots.length >= 4, `rows found (the voice rows are the module's now) (${roots.length})`);
      const other = roots.filter((r) => r !== '<div class="vx-panel__row">');
      // The engine row is the module's now (no PanelRow): every vox row is today's, switch on or off.
      assert.deepEqual(other, [], `switch ${switchOn ? "on" : "off"}: no row differs`);
    }
    // And a Panel with rows renders as before.
    const panel = (Row: typeof PanelRow | typeof MainPanelRow) => renderToStaticMarkup(h(Panel, { title: "Réglages" }, h(Row, { label: "A", hint: "h", children: "1" }), h(Row, { label: "B", children: "2" })));
    assert.equal(panel(PanelRow).replace(/_R_[^"]*_/g, "ID"), panel(MainPanelRow).replace(/_R_[^"]*_/g, "ID"));
  });

  await test("adminOnly: the selected pin reads its FULL label; another adminOnly option is not offered to a tenant; re-saved unchanged", async () => {
    const PIN2 = "oc1c1c1c1c1c1";
    const extra = { ...MOCK_ENGINE_CHOICE.options[0], key: PIN2, version: "mini", raw: "gpt-realtime-mini", adminOnly: true as const };
    const pinned = { ...fullView(true), engineChoice: { ...MOCK_ENGINE_CHOICE, current: OPT_B, options: [...MOCK_ENGINE_CHOICE.options.map((o) => (o.key === OPT_B ? { ...o, adminOnly: true as const } : o)), extra] } };
    for (const [l, suffix] of [["fr", "(réglage administrateur)"], ["en", "(admin setting)"]] as const) {
      const html = wrap(l, await renderAgentPage(l, connector.id, deps(true, pinned)));
      // A tenant: the selected pin reads its full label (the module keeps a selected adminOnly option); another
      // adminOnly option is NOT offered to a tenant (visibleEngines); no suffix on an offered option.
      // The « (réglage administrateur) » tag: engineStatus.adminPinned, under the select as with EngineSelect.
      assert.ok(html.includes(`<option value="${OPT_B}" selected="">xAI · Grok Voice 3.0</option>`), `${l}: the selected pin reads its full label`);
      assert.match(html, new RegExp(`data-voice-admin-pinned="true">\\${suffix.slice(0, -1)}\\)</span>`), `${l}: the marker as a tag under the select`);
      assert.ok(!html.includes(`value="${PIN2}"`), `${l}: another adminOnly option is not offered to a tenant`);
      assert.ok(html.includes(`<option value="${OPT_A}">OpenAI · GPT Realtime 2</option>`), `${l}: no suffix on an offered option`);
    }
    const p = voxModuleProps(stateForView(toBrowserView(pinned, "vox"), "ella", true), null, {}, { admin: false, micTest: false, labels: LABELS });
    assert.deepEqual(p.engines!.filter((e) => e.adminOnly).map((e) => e.id), [OPT_B, PIN2], "the adapter flags every adminOnly option (the module filters)");
    const v = toBrowserView(pinned, "vox");
    const s = stateForView(v, "ella", true);
    assert.equal(s.engine!.option, OPT_B);
    assert.equal(stateDirty(s), false, "the pin as loaded: nothing unsaved");
    // Re-saving with another edit keeps the pin: no engineOption in the body (unchanged).
    const edited = { ...s, draft: changeLanguage(shownViewOf(s), s.draft, "en") };
    const body = bodyFor(edited)!;
    assert.ok(body && !("engineOption" in body), "the pin re-saved unchanged (engineOption omitted = kept)");
    assert.deepEqual(body.profile, { language: { preferred: "en" } });
  });

  await test("micProfileFor: switch on → the DRAFT engineOption, as the save sends it; switch off → today's profile; the mic card is the module's, only with the rule", () => {
    const changed = withEngine(st(), OPT_A);
    assert.deepEqual(micProfileFor(changed), { voiceId: "liat", engineOption: OPT_A }, "on: the chosen engine rides with the profile");
    assert.equal((bodyFor(changed) as { engineOption?: string }).engineOption, OPT_A, "the same value the save sends");
    assert.ok(!("engineOption" in micProfileFor(st())), "on, unchanged: no engineOption (as the save)");
    const off = stateForView(on, "ella", false);
    const offEdited = { ...off, draft: changeLanguage(on, off.draft, "en") };
    assert.deepEqual(micProfileFor(offEdited), { language: { preferred: "en" } }, "off: today's edited profile, no engineOption");
    // VP 16/12: the mic card is the module's, inside « Voix et style », ONLY with the page's rule (micTest).
    const sec = (micTest?: true) => wrap("fr", h(VoxVoiceSection, { locale: "fr", connectorId: connector.id, target: { viewer: "tenant" }, view: on, voiceChoice: null, samples: {}, write: true, ...(micTest ? { micTest, startTest: async () => assert.fail("never started by a render") } : {}) }));
    assert.ok(sec(true).includes("data-voice-test-column"), "the rule on → the module's mic card");
    assert.ok(!sec().includes("data-voice-test-column"), "the rule off → none");
  });

  await test("a 409 language_unsupported_by_engine renders ITS returned view (the saved values reloaded)", async () => {
    const s = withEngine(st(), OPT_A);
    const returned = toBrowserView(fullView(true, true), "vox");
    const out = await runVoiceSave({ saveVoice: async () => ({ status: 409, body: { error: "language_unsupported_by_engine", view: returned } }), fetchVoiceView: async () => assert.fail("no GET") }, connector.id, bodyFor(s)!);
    const next = stateAfterSave(s, out);
    assert.equal(next.view, returned, "the returned view, not the old one");
    assert.equal(next.engine!.option, OPT_B, "its saved option on screen");
    assert.equal(props(next).value.engineId, OPT_B);
    assert.ok(next.status?.kind === "error" && msg("fr", sentenceKey(next.status.sentence)) === "Choisissez une langue pour ce moteur.");
  });

  await test("« Écouter » after an ENGINE switch: every option's voices × its languages are in the sample map (server side, URLs only)", async () => {
    const calls: string[] = [];
    const load: NonNullable<VoxAccountDeps["loadVoiceSamples"]> = async (engine, ids, langs) => {
      calls.push(`${engine}:${langs.join(",")}:${ids.length}`);
      // The real map shape: catalogue id → language → a same-origin sample URL (OpenAI by name in the real route, mock here).
      return Object.fromEntries(ids.map((id) => [id, Object.fromEntries(langs.map((lg) => [lg, `/api/voice/samples/${id}/warm/${lg}?v=1.1`]))]));
    };
    const full: ConnectorVoiceView = {
      ...fullView(true),
      servedByOption: {
        auto: { fr: { engine: "xai", model: "grok-voice-3.0" }, en: { engine: "xai", model: "grok-voice-3.0" }, he: { engine: "openai", model: "gpt-realtime-2" } },
        [OPT_A]: { fr: { engine: "openai", model: "gpt-realtime-2" }, en: { engine: "openai", model: "gpt-realtime-2" }, he: { engine: "openai", model: "gpt-realtime-2" } },
        [OPT_B]: { fr: { engine: "xai", model: "grok-voice-3.0" }, en: { engine: "xai", model: "grok-voice-3.0" } },
      },
    };
    const samples = await voiceSamplesForView(full, null, false, load);
    assert.ok(calls.includes("openai:fr:6"), `OpenAI's voices in fr (${calls.join(" ")})`);
    assert.deepEqual(words(payloadHits(samples)), [], "no supplier word in the map");
    // Grok → OpenAI: each OpenAI voice has its sample in the draft language; the « Écoutez-la » form.
    const s = withEngine(stateForView(toBrowserView(full, "vox"), "ella", true), OPT_A);
    for (const v of MOCK_BY_OPTION[OPT_A].byLanguage.fr!.voices) assert.ok(samples[v.slug]?.fr, `${v.slug}: a sample in fr`);
    assert.equal(msg("fr", voxNoteKeys(s, samples).voice!), "Voix équivalente pour ce moteur. Écoutez-la, ou choisissez-en une autre.");
    assert.equal(props(s, samples).voices.filter((v) => v.sampleUrl).length, 6, "« Écouter » on every OpenAI voice");
  });

  await test("legacy: NO voice list and no scales until a language is picked; « Français » → the voices appear", async () => {
    const legacy = toBrowserView(fullView(true, true), "vox");
    const choice = { current: "liat", options: [["liat", "Liat"], ["noam", "Noam"]].map(([slug, label], i) => ({ slug, label, gender: i ? ("m" as const) : ("f" as const), recommended: true })) };
    const s = stateForView(legacy, "ella", true);
    const before = props(s, {}, choice);
    assert.ok(before.voices.length === 0 && !before.capabilities.pace && before.capabilities.fineScales.length === 0, "no voice cards, no scales at load");
    const fr = { ...s, draft: changeLanguage(legacy, s.draft, "fr") };
    assert.ok(props(fr, {}, choice).voices.length > 0, "« Français » picked: the voices appear");
    // The page too.
    const page = wrap("fr", await renderAgentPage("fr", connector.id, deps(true, fullView(true, true))));
    assert.ok(!/data-voice-card[=\s>]/.test(page.slice(page.indexOf("data-voice-style"))), "the page: no voice card in the legacy state");
  });

  console.log(`vox-engine-select-mount: ${passed} passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
