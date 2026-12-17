// The voice module's « Plus de réglages » fields (components/voice-module/more-fields), ported from reception's
// VoiceBrick level 2 (patience, barge-in, language lock, noise reduction, key terms, pronunciations):
//   1. the copied limits / helpers / defaults equal the originals (components/bricks/voice/voice-ui.ts, voice-client.ts);
//   2. every module string equals its source key in messages/{fr,en,he}.json (namespace VoiceBrick);
//   3. each field renders ONLY with its own capability (absent from the markup when off; presence control: on →
//      present), and any one of them on renders « Plus de réglages »;
//   4. each control's handler emits its own edit kind, with VoiceBrick's rules (no edit when nothing changed);
//   5. reception: per field, module edit → receptionApply → voicePatch is BYTE-IDENTICAL to VoiceBrick's own path
//      (mergeClientVoice(value, its patch) → voicePatch), with a mutant presence control;
//   6. vox: every new capability is off, no field in the markup, no new key in its draft, its apply or its save body.
// Mock data only. Run with:  npx tsx scripts/tests/voice-module-more-fields.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module from "node:module";
import path from "node:path";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { DEFAULT_VOICE_V2, parseVoiceV2 } from "tamara-voice";
import { scaleState, styleControls } from "tamara-voice/ui-core/voice-style";

import * as edits from "../../components/voice-module/more-fields/edits";
import { KeyTermsField } from "../../components/voice-module/more-fields/KeyTermsField";
import { addKeyTerm, addPronunciation, FIELD_FALLBACK, KEY_TERM_MAX, NOISE_RANGE, PATIENCE_RANGE, PRONUNCIATION_MAX } from "../../components/voice-module/more-fields/limits";
import { MORE_FIELDS_MESSAGES } from "../../components/voice-module/more-fields/messages";
import { anyMoreField, MORE_FIELD_CAPABILITIES, MoreFields } from "../../components/voice-module/more-fields/MoreFields";
import { PronunciationsField } from "../../components/voice-module/more-fields/PronunciationsField";
import { RangeField } from "../../components/voice-module/more-fields/RangeField";
import { ToggleField, ToggleFieldView } from "../../components/voice-module/more-fields/ToggleField";
import { Switch } from "../../components/voice-module/Switch";
import { StyleSection } from "../../components/voice-module/StyleSection";
import type { VoiceModuleCapabilities, VoiceModuleDraft, VoiceModuleEdit } from "../../components/voice-module/types";
import { receptionApply, receptionCapabilities, receptionDraft } from "../../components/voice-module-adapters/reception";
import { voxApply, voxCapabilities, voxDraft, voxSaveBody, type VoiceStyleState } from "../../components/voice-module-adapters/vox";
import { CLIENT_DEFAULT_VOICE, mergeClientVoice, type ClientVoice } from "../../components/bricks/voice/voice-client";
import * as ui from "../../components/bricks/voice/voice-ui";
import { draftFromView } from "../../components/vox/voice-style-draft";
import { tenantVoiceProfile, toBrowserView } from "../../lib/voice/connector-voice-view";

const ROOT = path.resolve(__dirname, "..", "..");
const NEW_KEYS = ["patience", "bargeIn", "languageLock", "noiseReduction", "keyTerms", "pronunciations"] as const;
const NEW_KINDS: VoiceModuleEdit[] = [{ kind: "patience" }, { kind: "bargeIn" }, { kind: "languageLock" }, { kind: "noise" }, { kind: "keyTerms" }, { kind: "pronunciations" }];

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

type El = ReactElement<Record<string, unknown>>;
/** Every element of a (hook-free) tree matching `pred` (function components are NOT called). */
function find(node: ReactNode, pred: (el: El) => boolean): El[] {
  const out: El[] = [];
  const walk = (n: ReactNode): void => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!isValidElement(n)) return;
    const el = n as El;
    if (pred(el)) out.push(el);
    walk(el.props.children as ReactNode);
  };
  walk(node);
  return out;
}

const BASE: ClientVoice = {
  ...CLIENT_DEFAULT_VOICE,
  voiceId: "liat",
  patience: 2,
  bargeIn: true,
  languageLock: false,
  noiseReduction: 6,
  keyTerms: ["Example Spa"],
  pronunciations: [{ term: "Example", sayAs: "ex-am-pul" }],
};
const RECEPTION_CAP = receptionCapabilities({ isAdmin: false, developerMode: false, showPace: true });
const OFF: VoiceModuleCapabilities = { engineRow: false, languageRow: false, presets: false, pace: false, fineScales: [], moreSettings: false, developer: false, admin: false, micTest: false };
const FIELD_OF: Record<(typeof MORE_FIELD_CAPABILITIES)[number], string> = {
  patience: "patience",
  bargeIn: "bargeIn",
  languageLock: "languageLock",
  noise: "noise",
  keyTerms: "keyTerms",
  pronunciations: "pronunciations",
};

/** The module's handlers for a draft: MoreFields' element tree, every captured onChange. */
function handlers(draft: VoiceModuleDraft, cap: VoiceModuleCapabilities = RECEPTION_CAP) {
  const got: Array<[VoiceModuleDraft, VoiceModuleEdit]> = [];
  const tree = MoreFields({ locale: "fr", capabilities: cap, value: draft, onChange: (n, e) => got.push([n, e]) });
  const byField = (f: string) => {
    const els = find(tree, (el) => el.props.field === f || (el.type === KeyTermsField && f === "keyTerms") || (el.type === PronunciationsField && f === "pronunciations"));
    assert.equal(els.length, 1, `one ${f} control`);
    return els[0].props as Record<string, (...a: never[]) => void>;
  };
  return { got, tree, byField };
}

async function main() {
  console.log("voice module « Plus de réglages » fields");

  // ── 1. Copies pinned to the originals ───────────────────────────────────
  await test("limits, helpers and defaults equal voice-ui.ts / voice-client.ts", () => {
    assert.deepEqual(KEY_TERM_MAX, ui.KEY_TERM_MAX);
    assert.deepEqual(PRONUNCIATION_MAX, ui.PRONUNCIATION_MAX);
    assert.deepEqual(PATIENCE_RANGE, { min: 1, max: 5 }, "VoiceBrick's patience Slider 1..5");
    assert.deepEqual(NOISE_RANGE, { min: 1, max: 10 }, "VoiceBrick's noise Slider 1..10");
    assert.deepEqual(FIELD_FALLBACK, {
      patience: ui.patienceToScreen(CLIENT_DEFAULT_VOICE.patience),
      bargeIn: CLIENT_DEFAULT_VOICE.bargeIn,
      languageLock: CLIENT_DEFAULT_VOICE.languageLock,
      noiseReduction: CLIENT_DEFAULT_VOICE.noiseReduction,
    });
    const long = "x".repeat(60);
    const full = Array.from({ length: 50 }, (_, i) => `t${i}`);
    for (const [list, raw] of [[[], " Botox "], [["Botox"], "botox"], [[], "   "], [[], long], [full, "new"]] as Array<[string[], string]>) {
      assert.deepEqual(addKeyTerm(list, raw), ui.addKeyTerm(list, raw), `addKeyTerm(${JSON.stringify(raw)})`);
    }
    const P = [{ term: "Example", sayAs: "ex" }];
    const fullP = Array.from({ length: 50 }, (_, i) => ({ term: `t${i}`, sayAs: "s" }));
    for (const [list, t, s] of [[[], " Spa ", " spah "], [P, "example", "eggs"], [P, "", "x"], [P, "x", " "], [[], long, long + long], [fullP, "n", "n"]] as Array<[typeof P, string, string]>) {
      const mine = addPronunciation(list, t, s);
      const theirs = ui.addPronunciation(list, t, s);
      assert.deepEqual(mine, theirs, `addPronunciation(${JSON.stringify([t, s])})`);
      assert.equal(mine === list, theirs === list, "same reference back exactly when VoiceBrick's is");
    }
  });

  // ── 2. Strings = their source keys ─────────────────────────────────────
  // Since the follow-up PR the module is the SINGLE source of these strings: a VoiceBrick key that nothing else reads
  // is gone (scripts/tests/voice-module-strings-single-source.test.ts); one still read elsewhere (the home's Features
  // mock) stays, with the module's exact wording.
  await test("every fr / en / he string: its VoiceBrick key equal where still kept, absent where gone (single source)", () => {
    for (const locale of ["fr", "en", "he"] as const) {
      const src = JSON.parse(readFileSync(path.join(ROOT, "messages", `${locale}.json`), "utf8")).VoiceBrick as Record<string, string>;
      const m = MORE_FIELDS_MESSAGES[locale];
      let n = 0;
      let kept = 0;
      for (const [k, v] of Object.entries(m)) {
        if (typeof v === "function") continue;
        assert.ok(typeof v === "string" && v.length > 0, `${locale} ${k}: the module's string`);
        if (k in src) {
          assert.equal(v, src[k], `${locale} ${k}: the kept key has the module's wording`);
          kept++;
        }
        n++;
      }
      assert.equal(n, 22, `${locale}: 22 plain keys checked (presence control)`);
      assert.equal(kept, 8, `${locale}: the 8 keys the Features mock reads are kept, equal`);
      assert.ok(!("remove" in src) && !("saidAs" in src), `${locale}: remove / saidAs: gone from the catalogue`);
      // The last catalogue wording (frozen: the keys are gone), placeholders filled.
      assert.equal(m.remove("Botox"), { fr: "Retirer Botox", en: "Remove Botox", he: "הסרת Botox" }[locale], `${locale} remove`);
      assert.equal(m.saidAs("bo-tox"), { fr: "dit « bo-tox »", en: "said “bo-tox”", he: "נאמר „bo-tox”" }[locale], `${locale} saidAs`);
    }
  });

  // ── 3. Presence / absence per capability ───────────────────────────────
  (Module as unknown as { _extensions: Record<string, () => void> })._extensions[".css"] = () => {};
  const { VoiceModule } = await import("../../components/voice-module/VoiceModule");
  const render = (cap: VoiceModuleCapabilities, draft: VoiceModuleDraft = receptionDraft(BASE), locale: "fr" | "he" = "fr") =>
    renderToStaticMarkup(createElement(VoiceModule, { locale, capabilities: cap, voices: [{ id: "liat", name: "Liat", gender: "female" }], value: draft, onChange: () => {} }));

  await test("each field renders ONLY with its own capability; any one on renders « Plus de réglages »", () => {
    const all = render(RECEPTION_CAP);
    for (const f of Object.values(FIELD_OF)) assert.match(all, new RegExp(`data-vm-field="${f}"`), `presence control: ${f} on → present`);
    assert.match(all, /Patience avant de répondre[\s\S]*L(?:'|&#x27;)appelant peut couper la parole[\s\S]*Rester dans la langue par défaut[\s\S]*Réduction du bruit de fond[\s\S]*Mots à bien reconnaître[\s\S]*Prononciations/, "VoiceBrick's order");
    assert.match(all, /type="range" min="1" max="5" step="1"[^>]*aria-valuetext="4 \/ 5"[^>]*value="4"/, "patience 2 stored → 4 on screen");
    assert.match(all, /type="range" min="1" max="10" step="1"[^>]*aria-valuetext="6 \/ 10"[^>]*value="6"/, "noise 6");
    assert.match(all, />Example Spa</, "the key term chip");
    assert.match(all, /aria-label="Retirer Example Spa"/);
    assert.match(all, /dit « ex-am-pul »/, "the pronunciation entry");
    assert.match(all, /Tamara s&#x27;arrête dès que la personne parle\./, "barge-in on → its « on » hint");
    assert.match(all, /Tamara suit la langue de la personne qui appelle\./, "language lock off → its « off » hint");
    for (const capKey of MORE_FIELD_CAPABILITIES) {
      const off = render({ ...RECEPTION_CAP, [capKey]: false });
      assert.doesNotMatch(off, new RegExp(`data-vm-field="${FIELD_OF[capKey]}"`), `${capKey} off → absent`);
      for (const other of MORE_FIELD_CAPABILITIES.filter((k) => k !== capKey)) assert.match(off, new RegExp(`data-vm-field="${FIELD_OF[other]}"`), `${capKey} off leaves ${other}`);
      const only = render({ ...OFF, [capKey]: true });
      assert.match(only, /data-vm-disclosure="more"/, `${capKey} alone (moreSettings false) → « Plus de réglages »`);
      assert.match(only, new RegExp(`data-vm-field="${FIELD_OF[capKey]}"`), `${capKey} alone → present`);
      assert.equal((only.match(/data-vm-field="/g) ?? []).length, 1, `${capKey} alone → only that field`);
    }
    const none = render(OFF);
    assert.doesNotMatch(none, /data-vm-disclosure="more"|data-vm-field=/, "all off + moreSettings false → no disclosure, no field");
    const empty = render({ ...OFF, keyTerms: true, pronunciations: true }, { ...receptionDraft(BASE), keyTerms: [], pronunciations: [] });
    assert.doesNotMatch(empty, /data-vm-key-terms|data-vm-pronunciations/, "empty lists → no list (VoiceBrick's empty state)");
    assert.match(empty, /placeholder="ex\. un nom de marque"/, "presence control: the key-term input stays");
    const he = render(RECEPTION_CAP, receptionDraft(BASE), "he");
    assert.match(he, /סבלנות לפני תשובה/, "Hebrew strings");
    // No colour literal in the fields' markup: bare --vm-* tokens only.
    const fieldsOnly = renderToStaticMarkup(createElement(MoreFields, { locale: "fr", capabilities: RECEPTION_CAP, value: receptionDraft(BASE), onChange: () => {} }));
    assert.doesNotMatch(fieldsOnly, /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bbg-white\b|\btext-white\b/, "no colour literal");
    assert.match(fieldsOnly, /var\(--vm-accent\)/, "presence control: the tokens are read");
  });

  // ── 4. Handlers: their kinds, VoiceBrick's rules ───────────────────────
  await test("each control emits its own kind; nothing when nothing changed", () => {
    const d = receptionDraft(BASE);
    const h = handlers(d);
    (h.byField("patience").onChange as (n: number) => void)(5);
    (h.byField("bargeIn").onChange as (v: boolean) => void)(false);
    (h.byField("languageLock").onChange as (v: boolean) => void)(true);
    (h.byField("noise").onChange as (n: number) => void)(10);
    (h.byField("keyTerms").onAdd as (r: string) => void)("  Botox  ");
    (h.byField("keyTerms").onAdd as (r: string) => void)("example spa"); // duplicate, case-insensitive → no edit
    (h.byField("keyTerms").onAdd as (r: string) => void)("   "); // blank → no edit
    (h.byField("keyTerms").onRemove as (t: string) => void)("Example Spa");
    (h.byField("pronunciations").onAdd as (t: string, s: string) => void)("Spa", "spah");
    (h.byField("pronunciations").onAdd as (t: string, s: string) => void)("x", " "); // blank say-as → no edit
    (h.byField("pronunciations").onRemove as (t: string) => void)("Example");
    (h.byField("patience").onChange as (n: number) => void)(9); // out of range → no edit
    assert.deepEqual(
      h.got.map(([, e]) => e.kind),
      ["patience", "bargeIn", "languageLock", "noise", "keyTerms", "keyTerms", "pronunciations", "pronunciations"],
    );
    const [n0, n1, n2, n3, n4, n5, n6, n7] = h.got.map(([n]) => n);
    assert.equal(n0.patience, 5);
    assert.equal(n1.bargeIn, false);
    assert.equal(n2.languageLock, true);
    assert.equal(n3.noiseReduction, 10);
    assert.deepEqual(n4.keyTerms, ["Example Spa", "Botox"]);
    assert.deepEqual(n5.keyTerms, []);
    assert.deepEqual(n6.pronunciations, [{ term: "Example", sayAs: "ex-am-pul" }, { term: "Spa", sayAs: "spah" }]);
    assert.deepEqual(n7.pronunciations, []);
    // Each edit touches only its own key.
    for (const [n] of h.got) {
      const changed = Object.keys(n).filter((k) => JSON.stringify((n as unknown as Record<string, unknown>)[k]) !== JSON.stringify((d as unknown as Record<string, unknown>)[k]));
      assert.equal(changed.length, 1, `one key changed: ${changed.join(",")}`);
    }
    // The element types are the module's own controls.
    assert.equal(find(h.tree, (el) => el.type === RangeField).length, 2);
    assert.equal(find(h.tree, (el) => el.type === ToggleField).length, 2);
    // StyleSection mounts MoreFields inside « Plus de réglages ».
    const section = StyleSection({ locale: "fr", capabilities: { ...OFF, noise: true }, value: d, onChange: () => {} });
    assert.equal(find(section, (el) => el.type === MoreFields).length, 1, "MoreFields mounted when a field is on");
    const sectionOff = StyleSection({ locale: "fr", capabilities: OFF, value: d, onChange: () => {} });
    assert.equal(find(sectionOff, (el) => el.type === MoreFields).length, 0, "absence: not mounted when all are off");
  });

  // ── 4b. The toggles are switches: role="switch", aria-checked follows the value, a press emits the kind ──
  await test("barge-in and language lock: role=switch, aria-checked toggles, a press emits bargeIn / languageLock", () => {
    const markup = (d: VoiceModuleDraft) => renderToStaticMarkup(createElement(MoreFields, { locale: "fr", capabilities: RECEPTION_CAP, value: d, onChange: () => {} }));
    const switchOf = (html: string, field: string) => {
      const m = html.match(new RegExp(`data-vm-field="${field}"[\\s\\S]*?(<button[^>]*role="switch"[^>]*>)`));
      assert.ok(m, `${field}: a role="switch" button`);
      return m[1];
    };
    let d = receptionDraft(BASE); // bargeIn true, languageLock false
    let html = markup(d);
    assert.equal((html.match(/role="switch"/g) ?? []).length, 2, "exactly two switches (barge-in, language lock)");
    assert.doesNotMatch(html, /type="checkbox"/, "no checkbox stand-in left");
    assert.match(switchOf(html, "bargeIn"), /aria-checked="true"/);
    assert.match(switchOf(html, "languageLock"), /aria-checked="false"/);
    assert.match(switchOf(html, "bargeIn"), /type="button"/, "a native button: Space / Enter for free, never a submit");
    assert.match(switchOf(html, "bargeIn"), /aria-labelledby="[^"]+"[^>]*aria-describedby="[^"]+"/, "named by the label, described by the hint");
    assert.match(switchOf(html, "bargeIn"), /focus-visible:focus-ring/);
    for (const [field, kind, key] of [["bargeIn", "bargeIn", "bargeIn"], ["languageLock", "languageLock", "languageLock"]] as const) {
      const got: Array<[VoiceModuleDraft, VoiceModuleEdit]> = [];
      const before = d[key] as boolean;
      // The chain the browser runs: the field's view → its Switch → the button's onClick.
      const tree = MoreFields({ locale: "fr", capabilities: RECEPTION_CAP, value: d, onChange: (n, e) => got.push([n, e]) });
      const fieldEl = find(tree, (el) => el.props.field === field)[0];
      const view = ToggleFieldView({ ...(fieldEl.props as unknown as Parameters<typeof ToggleFieldView>[0]), labelId: "l", hintId: "h" });
      const sw = find(view, (el) => el.type === Switch)[0];
      const button = Switch(sw.props as unknown as Parameters<typeof Switch>[0]) as El;
      assert.equal(button.props.role, "switch");
      assert.equal(button.props["aria-checked"], before);
      (button.props.onClick as () => void)();
      assert.equal(got.length, 1, `${field}: one edit`);
      assert.equal(got[0][1].kind, kind, `${field}: its kind`);
      assert.equal(got[0][0][key], !before, `${field}: toggled`);
      d = got[0][0];
      html = markup(d);
      assert.match(switchOf(html, field), new RegExp(`aria-checked="${!before}"`), `${field}: aria-checked follows`);
    }
    assert.match(markup({ ...d, bargeIn: false }), /Tamara finit toujours sa phrase\./, "barge-in off → its « off » hint");
  });

  // ── 5. Reception: byte-identical to VoiceBrick's own path ───────────────
  await test("reception: per field, module → receptionApply → voicePatch is byte-identical to VoiceBrick's path", () => {
    const d = receptionDraft(BASE);
    /** The module edit (through the real handlers) and VoiceBrick's own handler patch for the same user action. */
    const cases: Array<{ name: string; act: (h: ReturnType<typeof handlers>) => void; brick: Record<string, unknown> }> = [
      { name: "patience", act: (h) => (h.byField("patience").onChange as (n: number) => void)(5), brick: { patience: ui.screenToPatience(5) } },
      { name: "patience (min)", act: (h) => (h.byField("patience").onChange as (n: number) => void)(1), brick: { patience: ui.screenToPatience(1) } },
      { name: "bargeIn", act: (h) => (h.byField("bargeIn").onChange as (v: boolean) => void)(false), brick: { bargeIn: false } },
      { name: "languageLock", act: (h) => (h.byField("languageLock").onChange as (v: boolean) => void)(true), brick: { languageLock: true } },
      { name: "noise", act: (h) => (h.byField("noise").onChange as (n: number) => void)(1), brick: { noiseReduction: 1 } },
      { name: "keyTerms add", act: (h) => (h.byField("keyTerms").onAdd as (r: string) => void)("  Botox "), brick: { keyTerms: ui.addKeyTerm(BASE.keyTerms, "  Botox ") } },
      { name: "keyTerms remove", act: (h) => (h.byField("keyTerms").onRemove as (t: string) => void)("Example Spa"), brick: { keyTerms: BASE.keyTerms.filter((x) => x !== "Example Spa") } },
      {
        name: "pronunciations add",
        act: (h) => (h.byField("pronunciations").onAdd as (t: string, s: string) => void)(" Spa ", " spah "),
        brick: { pronunciations: ui.addPronunciation(BASE.pronunciations, " Spa ", " spah ") },
      },
      {
        name: "pronunciations replace",
        act: (h) => (h.byField("pronunciations").onAdd as (t: string, s: string) => void)("example", "eggs"),
        brick: { pronunciations: ui.addPronunciation(BASE.pronunciations, "example", "eggs") },
      },
      {
        name: "pronunciations remove",
        act: (h) => (h.byField("pronunciations").onRemove as (t: string) => void)("Example"),
        brick: { pronunciations: BASE.pronunciations.filter((x) => x.term !== "Example") },
      },
    ];
    for (const c of cases) {
      const h = handlers(d);
      c.act(h);
      assert.equal(h.got.length, 1, `${c.name}: one edit`);
      const [next, edit] = h.got[0];
      const mine = receptionApply(BASE, next, edit);
      const theirs = mergeClientVoice(BASE, c.brick);
      assert.ok(mine.ok && theirs.ok, `${c.name}: both valid`);
      if (!mine.ok || !theirs.ok) return;
      const a = JSON.stringify(ui.voicePatch(BASE, mine.value));
      const b = JSON.stringify(ui.voicePatch(BASE, theirs.value));
      assert.notEqual(b, "null", `${c.name}: VoiceBrick's path changes something (presence control)`);
      assert.equal(a, b, `${c.name}: voicePatch byte-identical`);
      assert.equal(JSON.stringify(mine.value), JSON.stringify(theirs.value), `${c.name}: the whole ClientVoice byte-identical`);
    }
    // Mutant: patience sent unflipped (the screen value) differs → RED.
    const h = handlers(d);
    (h.byField("patience").onChange as (n: number) => void)(5);
    const mutant = mergeClientVoice(BASE, { patience: h.got[0][0].patience });
    const real = receptionApply(BASE, h.got[0][0], h.got[0][1]);
    assert.ok(mutant.ok && real.ok);
    if (mutant.ok && real.ok) assert.notEqual(JSON.stringify(ui.voicePatch(BASE, mutant.value)), JSON.stringify(ui.voicePatch(BASE, real.value)), "mutant: unflipped patience → RED");
    // A new-field edit never touches another key (the PUT body holds only that field).
    const one = receptionApply(BASE, { ...d, noiseReduction: 3, patience: 1 }, { kind: "noise" });
    assert.ok(one.ok);
    if (one.ok) assert.deepEqual(ui.voicePatch(BASE, one.value), { noiseReduction: 3 }, "only the edited control's key");
  });

  // ── 6. Vox: everything off, no key anywhere ─────────────────────────────
  await test("vox: every new capability off; no field in the markup; no new key in its draft, apply or save body", () => {
    const r = parseVoiceV2({ ...DEFAULT_VOICE_V2, engine: "openai", style: { speed: 3, warmth: 4 } });
    assert.ok(r.ok);
    if (!r.ok) return;
    const voice = r.value;
    const controls = styleControls("openai", "admin", {}).flatMap((c) => {
      const s = scaleState(voice, c.key);
      return s ? [{ key: c.key, inTest: c.inTest, stop: s.stop, isDefault: s.isDefault, fromPreset: s.fromPreset }] : [];
    });
    const view = toBrowserView({
      profile: tenantVoiceProfile(voice),
      engine: "openai",
      model: "mock-model-1",
      ifMatch: "0000000000000001",
      display: { controls, languages: [{ code: "fr", isDefault: true }] },
    });
    const state: VoiceStyleState = { view, draft: draftFromView(view, "liat"), status: null };
    for (const viewer of [{ admin: false, micTest: false }, { admin: true, micTest: true }]) {
      const cap = voxCapabilities(state, viewer);
      for (const k of MORE_FIELD_CAPABILITIES) assert.equal(cap[k], false, `vox ${k} = false`);
      assert.equal(anyMoreField(cap), false);
      const draft = voxDraft(state);
      for (const k of NEW_KEYS) assert.ok(!(k in draft), `vox draft has no ${k}`);
      const html = render(cap, draft);
      assert.doesNotMatch(html, /data-vm-field=/, "vox: no « Plus de réglages » field in the markup");
      assert.match(html, /data-voice-id="liat"/, "presence control: the vox module renders");
      // Presence control: the same vox data with one field turned on shows it.
      assert.match(render({ ...cap, noise: true }, draft), /data-vm-field="noise"/, "presence control: on → present");
      // MoreFields under vox's capabilities: no control, so no handler can emit a new key.
      const h = handlers(draft, cap);
      assert.equal(find(h.tree, (el) => typeof el.props.field === "string" || el.type === KeyTermsField || el.type === PronunciationsField).length, 0, "no field element");
    }
    // Even a forged edit of a new kind (with its key in the draft) changes nothing and never reaches the body.
    const forged: VoiceModuleDraft = { ...voxDraft(state), patience: 1, bargeIn: false, languageLock: true, noiseReduction: 1, keyTerms: ["Botox"], pronunciations: [{ term: "a", sayAs: "b" }] };
    for (const e of NEW_KINDS) assert.equal(voxApply(state, forged, e), state, `voxApply(${e.kind}) → the same state`);
    assert.equal(voxSaveBody(state, state.draft, NEW_KINDS), null, "new kinds alone → no body");
    const withScale = voxApply(state, { ...forged, scales: { warmth: 0 } }, { kind: "scale", key: "warmth" });
    const body = voxSaveBody(withScale, withScale.draft, [{ kind: "scale", key: "warmth" }, ...NEW_KINDS]);
    assert.ok(body, "presence control: a real edit still makes a body");
    const json = JSON.stringify(body);
    for (const k of NEW_KEYS) assert.ok(!json.includes(`"${k}"`), `vox save body has no ${k}`);
  });

  // The pure edits: VoiceBrick's out-of-range guard (its sliders never emit one; a forged value changes nothing).
  const d0 = receptionDraft(BASE);
  assert.equal(edits.editNoise(d0, 0), null);
  assert.equal(edits.editPatience(d0, 6), null);
  assert.deepEqual(edits.editNoise(d0, 10)?.[1], { kind: "noise" }, "presence control: in range → an edit");

  console.log(`\nvoice-module-more-fields: ${passed} passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
