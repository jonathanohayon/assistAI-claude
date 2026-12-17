// DECLARED EDITS to the frozen record (fixtures/voice-brick-states/today.json), each a deliberate product change on
// main AFTER the recording, never a move loss:
//   - VP 18/12 (« only CSS may differ »: ONE neutral string each, both sites), text only, no structure: the barge-in
//     label « Le client peut couper la parole » → « L'appelant peut couper la parole »; the noise hint « …la rue et
//     le salon… » → « …le bruit autour de la personne qui appelle… »; the key-terms hint « …marques, soins, rues. » →
//     « …marques, produits, noms de rue. »; the developer hint « …à la plupart des commerces. » → « …dans la plupart
//     des cas. ». The same four strings in fixtures/voice-brick-controls/today.json.
//   - #776 (ce7031b0, « reasoning none / default … say what they do »): the admin « Raisonnement » options read
//     « Selon le modèle (bas) | Défaut du fournisseur (= bas) | Bas | Moyen | Haut » (were « Selon le modèle | Aucun | … »),
//     31 fixtures.
//   - Q1 item 1 (VP, « a Tab / Shift key-up onto the pace slider no longer clears the exact speed »): NEW fixture
//     pace-custom-tab-keyup. VoiceBrick (f9027f72 VoiceBrick.tsx:622-623, onKeyUp={touch} = onPointerUp={touch})
//     drew pace-custom-touched's state on ANY key-up: slider « Rythme de parole » aria-valuetext « Rapide », line
//     « Rapide », one voice handed to the form (exact speed 1.12 cleared). The record holds Q1's state instead =
//     pace-custom-speed's recorded signature (same props, untouched): « Personnalisé », nothing handed to the form.
//     Its presence twin pace-custom-arrow-keyup (a value key still touches) records pace-custom-touched's signature
//     unchanged (VoiceBrick's key-up = its pointer-up), no edit.
//   - Q2 part A (VP 17/12, decisions A « play becomes stop » + B « Écouter » honesty), 2 fixtures, 2 controls:
//       · listen · top · « Arrêter » (the selected card's toggle, playing) · aria-pressed "true" → absent (the NAME
//         carries the state: « Arrêter Liat », compared as « Arrêter (selected) » by N1; a changing name and a pressed
//         state would be read twice) · VP A;
//       · choice-mode · top · « Écouter » (the selected card's toggle, idle) · aria-pressed "false" → absent · VP A;
//       · both · hint (aria-describedby) null → « Les extraits « Écouter » sont en français. » (reception's samples
//         are in ONE language, the account's: the module says which, under the cards) · VP B.
//     NO other record edit: the summary line without the voice on reception's tile (VP D) is a module addition (not
//     compared); the 44 px targets, the progress ring and the roving tab stops are not in a signature.
//   - Q1's other reception visuals need NO edit (checked on the Q1 integration, every fixture green on the
//     unedited record): the test card (its designed states, labels, mic-help, transcript, ≥ 44 px targets) is
//     outside the compared region (renderSide: the module's panel only); the summary line and its « Non
//     enregistré » tag are module ADDITIONS (lines today lacks are not compared); sizes are not in a signature.
//   - Q2 part B (refused-save field errors, failure states) needs NO edit (every fixture green on the unedited
//     record): no fixture refuses a save (aria-invalid / the sentences appear only with `fieldErrors`); the
//     « Écouter » failure line is an empty role="status" until a sample fails (no text, not a line).
//   - Q2 VP 17/12 (« state it ONCE » as a rule), DECLARED, NO record edit: the in-panel summary line is omitted when
//     every part is on its own row (reception's tile: always: the cards + the pace row), so the module draws none; the
//     line was a module ADDITION (never in the record), so no recorded state changes. The tile's SUBTITLE and the
//     hero's « Voix » line (outside the compared panel) now read the module's string (« Liat · Normal », no gender;
//     before: « Liat · féminine »). A refused control's data-vm-invalid / data-vm-force-ring appear only with
//     `fieldErrors` (no fixture refuses a save).
//   - Q2 VP 17/12 (« each fact once »), DECLARED, NO record edit: the module's « Non enregistré » tag and its in-panel
//     summary rendering are DELETED (the save dock says « Modifications non enregistrées »); both were module
//     additions, never in the record.
//   - Q3 (VP 17/12 items 5 + 9), 36 fixtures (every one that shows the preset chips: the admin views), 1 control
//     group, ONE record edit:
//       · preset chips · radio « Chaleureux » / « Professionnel » / « Dynamique » / « Posé » · hint (aria-describedby)
//         null → its one line, VP's wording (17/12, verbatim): « Une voix douce et accueillante. » / « Un ton net et
//         courtois, qui va droit au but. » / « Une voix pleine d'énergie et d'entrain. » / « Une voix tranquille, qui
//         prend son temps. » · VP item 5a (144 controls = 36 fixtures × 4 chips; nothing else in the record changed).
//         (A first Q3 draft recorded « Le client entend … »; VP rewrote it before merge: the record holds the final.)
//     DECLARED, NO record edit:
//       · « Réglages développeur » · item 9: the admin chunk (and the described fields' loader) mount on the
//         developer disclosure's FIRST OPEN, no longer with the module. The MODULE side now opens that disclosure with
//         one real click before the fixture's actions and its snapshot (renderSide), as an admin does to reach those
//         fields, so the same recorded states are compared (unchanged). Only the disclosure button's aria-expanded
//         changes, and the disclosure buttons are not part of a signature.
//       · the disclosures' « Modifié » and the per-control « Réinitialiser » (item 5c) appear only with the module's
//         `saved`; no fixture passes savedValue to ReceptionVoiceModule (the config form does), so no recorded state
//         changes. The pace's own « Réinitialiser » keeps today's meaning (→ Normal) and its recorded states.
//       · the engine's hidden-control sentence (items 5d/e) is vox's (engineHidden); reception passes none.
// « Nothing lost », the STATES pass (VP's ruling 16/12, after the order unit missed the pace « Personnalisé » state):
// every reception control VoiceBrick / VoiceAdminFields / VoiceSamplesAdmin draw TODAY, in each of its states, must
// draw the same state on the module mount (ReceptionVoiceModule → VoiceModule + the described admin kit).
//
// TODAY = VoiceBrick's render, FROZEN: VoiceBrick was deleted by the voice-module follow-up PR, so today's state
// signatures were RECORDED from it (VM_STATES_RECORD, below) on main f9027f72, where VoiceBrick and its messages
// still existed, into scripts/tests/fixtures/voice-brick-states/today.json, same fixtures, same signature shape
// (raw, before the normalisations). This unit renders the MODULE side and compares it with that record; every
// fixture must be in the record (none skipped), and each fixture's sensor runs on the recorded signature.
// To re-record: restore VoiceBrick and its messages from f9027f72 (a detached worktree of that commit), copy this
// file there, run it with VM_STATES_RECORD=<path of today.json>.
// Since the follow-up PR the fixtures also cover the OUTBOUND agent editor (VoiceBrick without showPace, its link
// only for a saved agent) and the dashboard « wow » preview (<VoiceBrick isAdmin={false} />), each module side
// mounted with that surface's own `surface` (voice-module-adapters/outbound-agent.ts, wow-preview.ts).
//
// How (recording): each FIXTURE (props + mocked network + optional user actions) was rendered CLIENT-SIDE
// (react-dom/client over ./lib/voice-states-dom.ts, so effects run: developer mode loaded, samples listed, the admin
// chunks resolved, a run's status line, the invalid-merge alert), inside a host that keeps the voice like
// config-form does (onChange → setVoice). Then a STATE SIGNATURE is extracted per section (top / « Plus de
// réglages » / « Réglages développeur »):
//   - every control (role + accessible name): disabled, aria-checked / pressed / expanded / busy / invalid /
//     valuetext / live, its value, maxlength, placeholder, min / max / step, its hint (aria-describedby), href,
//     a select's option labels;
//   - every visible line (an element with its own text, outside the controls), with its role (alert / note / status);
//   - the voices the host received (what the form would save) after the fixture's actions.
// Today's signature vs the module's: a control / line today has that is missing or different on the module → a
// DIFFERENCE naming fixture · section · control · state, today vs module. Harmless markup differences are
// normalised below, each with its reason. The unit is RED while any difference remains (that is its point).
// Presence: a planted removal (today's « Personnalisé » / « Réinitialiser » stripped from a copy) → RED, named.
// Mock data only (example ids, /mock/ urls). Run with:  npx tsx scripts/tests/voice-module-reception-states.test.ts
import "./lib/voice-order-harness";

import assert from "node:assert/strict";
import Module from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { DOM_ERRORS, fire, installDom, FakeAudio, type FakeElement, type FakeNode } from "./lib/voice-states-dom";

const ROOT = new URL("../../", import.meta.url).pathname;
// next/link → a plain <a> (no app router mounted client-side).
{
  const M = Module as unknown as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
  const prev = M._resolveFilename;
  M._resolveFilename = function (req: string, ...rest: unknown[]) {
    if (req === "next/link") return join(ROOT, "scripts/tests/lib/fake-next-link.tsx");
    return prev.call(this, req, ...rest);
  };
}
const doc = installDom();
const messages = JSON.parse(readFileSync(join(ROOT, "messages/fr.json"), "utf8"));

// ── Signature extraction (on the fake DOM) ──────────────────────────────────────────────────────────────────────
const norm = (s: string) => s.replace(/\s+/g, " ").trim();
const CONTROL_TAGS = new Set(["button", "input", "select", "textarea", "a"]);
const isControl = (e: FakeElement) => CONTROL_TAGS.has(e.tagName) || e.getAttribute("role") === "switch";
const inside = (e: FakeNode, pred: (x: FakeElement) => boolean) => {
  for (let x = e.parentNode; x; x = x.parentNode) if (x.nodeType === 1 && pred(x as FakeElement)) return true;
  return false;
};

export interface ControlSig {
  role: string;
  name: string;
  state: Record<string, string>;
}
export interface Snapshot {
  sections: Record<Section, { controls: ControlSig[]; lines: string[] }>;
  emitted: string[];
}
type Section = "top" | "more" | "developer";
const SECTIONS: readonly Section[] = ["top", "more", "developer"];

function nameOf(el: FakeElement, scope: FakeElement): string {
  const byId = (id: string) => scope.all().find((x) => x.id === id);
  const al = el.getAttribute("aria-label");
  if (al) return norm(al);
  const lb = el.getAttribute("aria-labelledby");
  if (lb) return norm(lb.split(/\s+/).map((id) => byId(id)?.textContent ?? "").join(" "));
  if (el.id) {
    const lab = scope.all().find((x) => x.tagName === "label" && x.getAttribute("for") === el.id);
    if (lab) return norm(lab.textContent);
  }
  if (el.tagName === "button" || el.tagName === "a") return norm(el.textContent);
  for (let x = el.parentNode; x; x = x.parentNode) if (x.nodeType === 1 && (x as FakeElement).tagName === "label") return norm(x.textContent);
  return "";
}

function roleOf(el: FakeElement): string {
  const r = el.getAttribute("role");
  if (r) return r;
  if (el.tagName === "select") return "combobox";
  if (el.tagName === "textarea") return "textbox";
  if (el.tagName === "a") return "link";
  if (el.tagName === "button") return "button";
  const t = el.type;
  return t === "range" ? "slider" : t === "number" ? "spinbutton" : t === "checkbox" ? "checkbox" : "textbox";
}

const STATE_ATTRS = ["aria-checked", "aria-pressed", "aria-expanded", "aria-busy", "aria-invalid", "aria-valuetext", "aria-live", "maxlength", "placeholder", "min", "max", "step", "href"];

function controlSig(el: FakeElement, scope: FakeElement): ControlSig {
  const state: Record<string, string> = {};
  state.disabled = String(el.hasAttribute("disabled"));
  for (const a of STATE_ATTRS) if (el.hasAttribute(a)) state[a] = el.getAttribute(a)!;
  if (el.tagName === "input" || el.tagName === "textarea" || el.tagName === "select") state.value = String((el as unknown as { value?: string }).value ?? "");
  if (el.tagName === "select") state.options = el.all().filter((o) => o.tagName === "option").map((o) => norm(o.textContent)).join(" | ");
  const d = el.getAttribute("aria-describedby");
  if (d) state.hint = norm(d.split(/\s+/).map((id) => scope.all().find((x) => x.id === id)?.textContent ?? "").join(" "));
  return { role: roleOf(el), name: nameOf(el, scope), state };
}

/** The elements of one rendered side, split at the two disclosure buttons. `extraTop`: elements drawn after the module that today draws in its top section. */
function snapshot(scope: FakeElement, region: FakeElement, extraTop: FakeElement[], emitted: string[]): Snapshot {
  const els = region.all();
  const isDisclosure = (e: FakeElement, t: string) => e.tagName === "button" && norm(e.textContent) === t;
  const i = els.findIndex((e) => isDisclosure(e, "Plus de réglages"));
  const j = els.findIndex((e) => isDisclosure(e, "Réglages développeur"));
  const sectionOf = (k: number): Section => (i >= 0 && k > i ? (j >= 0 && k > j ? "developer" : "more") : "top");
  const out: Snapshot["sections"] = { top: { controls: [], lines: [] }, more: { controls: [], lines: [] }, developer: { controls: [], lines: [] } };
  const take = (e: FakeElement, s: Section) => {
    if (e === els[i] || e === els[j]) return;
    if (isControl(e)) {
      if (!inside(e, isControl)) out[s].controls.push(controlSig(e, scope));
      return;
    }
    if (inside(e, (x) => isControl(x) || x.tagName === "option" || x.hasAttribute("data-engine-price"))) return;
    if (e.tagName === "option") return;
    // (N5) Today's price list draws each engine as a row of two spans (name | price, + the measured sample under
    // it); the module draws the same words as ONE note line « name price[ · sample] ». Read today's row as that line.
    if (e.hasAttribute("data-engine-price")) {
      const [name, price] = e.children;
      const detail = price?.querySelector("[data-measured-detail]");
      const priceText = price ? norm(price.childNodes.filter((n) => n !== detail).map((n) => n.textContent).join("")) : "";
      out[s].lines.push(`${norm(name?.textContent ?? "")} ${priceText}${detail ? ` · ${norm(detail.textContent)}` : ""}`);
      return;
    }
    const ownText = (x: FakeNode) => x.childNodes.some((c) => c.nodeType === 3 && norm((c as unknown as { data: string }).data) !== "");
    if (!ownText(e)) return;
    // A line is the WHOLE text of the outermost element that has its own words: an inline span / <code> inside it
    // (a failed voice's name, the missing key's variable) is part of that line, not a line of its own (both sides).
    if (inside(e, (x) => ownText(x))) return;
    const role = e.getAttribute("role") ?? (e.closest("[role]")?.getAttribute("role") === "status" ? "status" : "");
    out[s].lines.push(`${role ? `[${role}] ` : ""}${norm(e.textContent)}`);
  };
  els.forEach((e, k) => take(e, sectionOf(k)));
  for (const x of extraTop) for (const e of [x, ...x.all()]) take(e, "top");
  return { sections: out, emitted };
}

// ── Comparison ──────────────────────────────────────────────────────────────────────────────────────────────────
const ckey = (c: ControlSig) => `${c.role} « ${c.name} »`;

/** Every state today has that the module lacks or draws differently, as precise messages. */
export function compareSnapshots(fixture: string, today: Snapshot, mod: Snapshot): string[] {
  const diffs: string[] = [];
  for (const s of SECTIONS) {
    const pool = [...mod.sections[s].controls];
    for (const c of today.sections[s].controls) {
      const at = pool.findIndex((m) => ckey(m) === ckey(c));
      if (at < 0) {
        diffs.push(`${fixture} · ${s} · ${ckey(c)} · present today, MISSING on the module`);
        continue;
      }
      const m = pool.splice(at, 1)[0];
      for (const k of new Set([...Object.keys(c.state), ...Object.keys(m.state)]))
        if (c.state[k] !== m.state[k]) diffs.push(`${fixture} · ${s} · ${ckey(c)} · ${k}: today ${JSON.stringify(c.state[k] ?? null)} vs module ${JSON.stringify(m.state[k] ?? null)}`);
    }
    const lines = [...mod.sections[s].lines];
    for (const l of today.sections[s].lines) {
      const at = lines.indexOf(l);
      if (at < 0) diffs.push(`${fixture} · ${s} · line « ${l} » · present today, MISSING on the module`);
      else lines.splice(at, 1);
    }
  }
  if (JSON.stringify(today.emitted) !== JSON.stringify(mod.emitted))
    diffs.push(`${fixture} · edits · the voice handed to the form: today ${JSON.stringify(today.emitted)} vs module ${JSON.stringify(mod.emitted)}`);
  return diffs;
}

// ── Normalisations: harmless markup differences, each with its reason ──────────────────────────────────────────
function normalise(side: "today" | "module", snap: Snapshot): Snapshot {
  const s = structuredClone(snap);
  for (const sec of SECTIONS) {
    const sc = s.sections[sec];
    // (N1) « Écouter »: today ONE button for the selected voice (text « Écouter » / « Arrêter »); the module puts the
    // toggle INSIDE each card that has a sample, named « Écouter {voice} » idle and « Arrêter {voice} » while it
    // loads / plays (icon only; Q2: no aria-pressed, see the declared edits). The cards' extra toggles are module
    // additions. Compared: today's button ↔ the module's toggle of the SELECTED card, by its VERB (« Écouter
    // (selected) » / « Arrêter (selected) »: the playing state), its hint and disabled.
    if (side === "today")
      for (const c of sc.controls) if (c.role === "button" && (c.name === "Écouter" || c.name === "Arrêter")) c.name = `${c.name} (selected)`;
    if (side === "module") {
      const selected = sc.controls.find((c) => c.role === "radio" && c.state["aria-checked"] === "true" && c.name.includes(", "));
      const voice = selected?.name.split(", ")[0];
      const listen = voice && sc.controls.find((c) => c.role === "button" && (c.name === `Écouter ${voice}` || c.name === `Arrêter ${voice}`));
      if (listen) listen.name = `${listen.name.split(" ")[0]} (selected)`;
    }
    // (N6) « Tester en direct » (today's liveTestLink, config-form: below xl, a jump to the page's Live Test panel):
    // REPLACED by the module's own mic test card on the tile (ReceptionVoiceModule: the page's live-test column is
    // not rendered while this tile is open, so the link would have no target). Not compared.
    if (side === "today") sc.controls = sc.controls.filter((c) => !(c.role === "link" && c.name === "Tester en direct"));
    // (N2) The disclosure panels: the module's region carries role="region" + aria-labelledby; not a state.
    // (N3) The pace / patience / noise visible label: the module names its pace range through an sr-only span
    // inside a <label> (today: <label for>); the name is the same, the visible label span is aria-hidden — same text.
    // (N4) Text inputs: React renders no `type` on today's plain inputs either; nothing to normalise.
    void sc;
  }
  return s;
}

// ── The fixtures ────────────────────────────────────────────────────────────────────────────────────────────────
type Net = {
  dev?: boolean;
  samples?: Array<{ voiceId: string; style: string; language: string; url: string; stale?: boolean }>;
  keys?: Record<string, { keySet: boolean; env: string; total?: number }>;
  costs?: "priced" | "fail";
  gptLive?: unknown;
  /** The generate route's answer; "hang" = never answers (a run in flight). */
  generate?: () => { status: number; body: unknown } | "hang";
};
interface Ctx {
  side: "today" | "module";
  find(role: string, name: string, nth?: number): FakeElement;
  settle(): Promise<void>;
}
interface Fixture {
  name: string;
  /** The state(s) this fixture produces, for the table. */
  states: string;
  props: Record<string, unknown>;
  net?: Net;
  actions?: (c: Ctx) => Promise<void>;
  /** A sensor on TODAY's render: the fixture really produced its state (else the comparison is vacuous). */
  sensor?: (today: Snapshot) => boolean;
  /** VoiceBrick's surface props TODAY (default: reception's config-form: showPace + the « Tester en direct » link). */
  todayProps?: Record<string, unknown>;
  /** The module mount's surface props (default: reception's). */
  moduleProps?: Record<string, unknown>;
}

async function main() {
  // Loaded AFTER the fake DOM exists (react-dom reads window / document at load), through require: the components'
  // own imports are CommonJS under tsx, so the provider and the hooks share ONE next-intl / React instance.
  const req = Module.createRequire(import.meta.url);
  const React = req("react") as typeof import("react");
  const { createRoot } = req("react-dom/client") as typeof import("react-dom/client");
  const { NextIntlClientProvider } = req("next-intl") as typeof import("next-intl");
  // RECORD mode only (VoiceBrick exists only where the record is made; see the header).
  const RECORD = process.env.VM_STATES_RECORD;
  const VoiceBrick = RECORD ? (req(["../../components/bricks/voice", "VoiceBrick"].join("/")) as { VoiceBrick: unknown }).VoiceBrick : null;
  const surfaces = RECORD ? null : (req("../../components/voice-module-adapters/outbound-agent") as typeof import("../../components/voice-module-adapters/outbound-agent"));
  const wow = RECORD ? null : (req("../../components/voice-module-adapters/wow-preview") as typeof import("../../components/voice-module-adapters/wow-preview"));
  const { ReceptionVoiceModule } = req("../../components/bricks/voice/ReceptionVoiceModule") as typeof import("../../components/bricks/voice/ReceptionVoiceModule");
  const { RECEPTION_OPTION_MATCH } = req("../../components/bricks/voice/reception-engine-costs") as typeof import("../../components/bricks/voice/reception-engine-costs");
  const { CLIENT_DEFAULT_VOICE } = req("../../components/bricks/voice/voice-client") as typeof import("../../components/bricks/voice/voice-client");
  const { engineOptionPatch } = req("../../components/bricks/voice/voice-admin") as typeof import("../../components/bricks/voice/voice-admin");
  const { DEFAULT_VOICE } = req("../../lib/voice/contract") as typeof import("../../lib/voice/contract");
  const { voiceSlug } = req("../../lib/voice/voice-label") as typeof import("../../lib/voice/voice-label");
  const { genderOf } = req("../../components/bricks/voice/voice-ui") as typeof import("../../components/bricks/voice/voice-ui");
  const { __resetSamples } = req("../../components/bricks/voice/voice-samples-store") as typeof import("../../components/bricks/voice/voice-samples-store");
  const { __resetDeveloperModeStore } = req("../../components/bricks/developer-mode-store") as typeof import("../../components/bricks/developer-mode-store");
  type ClientVoice = import("../../components/bricks/voice/voice-client").ClientVoice;
  const { act, createElement: h, useState } = React;

  const COST = { usdPerMinute: 0.05, source: "code", kind: "published" };
  const FLOOR = { usdPerMinute: 0.02, source: "code", kind: "floor" };
  const COSTS = { "openai-default": FLOOR, "openai-2.1": COST, gemini: COST, xai: COST };
  const BASE = {
    ...CLIENT_DEFAULT_VOICE,
    ...DEFAULT_VOICE,
    voiceId: "liat",
    style: "warm",
    pace: "fast",
    keyTerms: ["kératine"],
    pronunciations: [{ term: "SPA", sayAs: "spa" }],
    advanced: { ...DEFAULT_VOICE.advanced, openaiTurnMode: "semantic_vad", voiceOverrides: { gemini: "mock-voice-g" } },
  } as unknown as ClientVoice;
  const voice = (patch: Record<string, unknown> = {}, adv: Record<string, unknown> = {}) =>
    ({ ...BASE, ...patch, advanced: { ...BASE.advanced, ...adv } }) as unknown as ClientVoice;
  const withEngine = (id: "openai-default" | "openai-2.1" | "gemini" | "xai", patch: Record<string, unknown> = {}) => {
    const p = engineOptionPatch(id) as { engine?: string; advanced?: Record<string, unknown> };
    return voice({ ...(p.engine ? { engine: p.engine } : {}), ...patch }, p.advanced ?? {});
  };
  const DONE = (messages.AdminVoiceProfile as { samplesDone: string }).samplesDone;
  const ADMIN = { isAdmin: true, asUserId: "u1", primaryLanguage: "fr" };
  const ALL_KEYS = { openai: { keySet: true, env: "MOCK_OPENAI_KEY" }, gemini: { keySet: true, env: "MOCK_GEMINI_KEY" }, xai: { keySet: true, env: "MOCK_XAI_KEY" } };
  const xaiSlugs = ["voice-301", "voice-302"].map((id) => voiceSlug(id));
  const choice = {
    current: "voice-101",
    options: ["voice-101", "voice-102", "voice-112", "voice-104", "voice-107", "voice-111", "voice-103", "voice-105"].map((id, i) => ({
      id,
      gender: genderOf(voiceSlug(id)),
      recommended: i < 6,
      ...(i === 0 ? { sampleUrl: "/mock/samples/current.mp3" } : {}),
    })),
    listenRate: { stored: 1.1, pace: { fast: 1.15, normal: 1 } },
  };

  const byName = (c: Ctx, role: string, name: string) => c.find(role, name);
  // Every user event inside act() (as a browser event would flush), then the effects / fetches settle.
  const send = async (c: Ctx, el: FakeElement, t: string, init: Record<string, unknown> = {}) => {
    await act(async () => {
      fire(el, t, init);
    });
    await c.settle();
  };
  const type = async (c: Ctx, el: FakeElement, v: string) => {
    (el as unknown as { value: string }).value = v;
    await send(c, el, "input");
  };
  const click = (c: Ctx, el: FakeElement) => send(c, el, "click");

  const FIXTURES: Fixture[] = [
    {
      name: "admin-base",
      states: "admin view: presets + badge, pace off Normal (reset shown), 1 key term, 1 pronunciation, every dev / admin field, priced engine list, GPT-Live pointer, samples idle",
      props: { ...ADMIN, value: BASE },
      net: { costs: "priced", gptLive: { on: false, servable: true, cost: COST }, keys: ALL_KEYS },
      sensor: (t) => t.sections.top.controls.some((c) => c.name === "Réinitialiser"),
    },
    {
      name: "pace-custom-speed",
      states: "pace « Personnalisé » (exact speed 1.12, nearest notch Rapide): the word + aria-valuetext « Personnalisé »",
      props: { ...ADMIN, value: voice({ pace: "normal" }, { speed: 1.12 }) },
      net: { costs: "priced", keys: ALL_KEYS },
      sensor: (t) => t.sections.top.lines.includes("Personnalisé"),
    },
    {
      name: "pace-custom-on-normal",
      states: "pace « Personnalisé » with an exact speed NEAREST to Normal (1.02): the word, and « Réinitialiser » shown (speed set)",
      props: { ...ADMIN, value: voice({ pace: "normal" }, { speed: 1.02 }) },
      net: { costs: "priced", keys: ALL_KEYS },
      sensor: (t) => t.sections.top.lines.includes("Personnalisé") && t.sections.top.controls.some((c) => c.name === "Réinitialiser"),
    },
    {
      name: "pace-custom-touched",
      states: "pace « Personnalisé » then the slider touched on the same notch: the exact speed is cleared (word back to the notch, Rapide)",
      props: { ...ADMIN, value: voice({ pace: "normal" }, { speed: 1.12 }) },
      net: { costs: "priced", keys: ALL_KEYS },
      // A touch on the thumb that does NOT move it, as a browser fires it: pointerdown → pointerup → click (no
      // input / change: the value did not change).
      actions: async (c) => {
        const el = byName(c, "slider", "Rythme de parole");
        for (const t of ["pointerdown", "pointerup", "click"]) await send(c, el, t);
      },
      sensor: (t) => t.emitted.length === 1,
    },
    {
      // Q1 DECLARED EDIT (see the header): VoiceBrick took this key-up as a touch (pace-custom-touched's state).
      name: "pace-custom-tab-keyup",
      states: "pace « Personnalisé » then Tab's key-up lands on the slider (tabbing onto it): the exact speed STAYS (Q1)",
      props: { ...ADMIN, value: voice({ pace: "normal" }, { speed: 1.12 }) },
      net: { costs: "priced", keys: ALL_KEYS },
      actions: async (c) => {
        const el = byName(c, "slider", "Rythme de parole");
        await send(c, el, "keyup", { key: "Tab" });
      },
      sensor: (t) => t.emitted.length === 0 && t.sections.top.lines.includes("Personnalisé"),
    },
    {
      // Presence for the Q1 edit: a value key's key-up is still a touch, as VoiceBrick (no edit to the record).
      name: "pace-custom-arrow-keyup",
      states: "pace « Personnalisé » then an ArrowRight key-up on the slider (thumb at the end of its gesture): the exact speed is cleared",
      props: { ...ADMIN, value: voice({ pace: "normal" }, { speed: 1.12 }) },
      net: { costs: "priced", keys: ALL_KEYS },
      actions: async (c) => {
        const el = byName(c, "slider", "Rythme de parole");
        await send(c, el, "keyup", { key: "ArrowRight" });
      },
      sensor: (t) => t.emitted.length === 1 && t.sections.top.lines.includes("Rapide"),
    },
    {
      name: "pace-normal",
      states: "pace Normal, no exact speed: no « Réinitialiser »",
      props: { ...ADMIN, value: voice({ pace: "normal" }, { speed: null }) },
      net: { costs: "priced", keys: ALL_KEYS },
      sensor: (t) => !t.sections.top.controls.some((c) => c.name === "Réinitialiser"),
    },
    {
      name: "pace-reset-clicked",
      states: "« Réinitialiser » clicked: pace back to Normal, the reset hides",
      props: { ...ADMIN, value: BASE },
      net: { costs: "priced", keys: ALL_KEYS },
      actions: async (c) => click(c, byName(c, "button", "Réinitialiser")),
      sensor: (t) => t.emitted.length === 1 && !t.sections.top.controls.some((c) => c.name === "Réinitialiser"),
    },
    {
      name: "tenant-owner",
      states: "a tenant, developer mode off: no presets, no « Réglages développeur », no own-voice note (even with own-voice agents)",
      props: { isAdmin: false, asUserId: null, primaryLanguage: "fr", value: BASE, hasOwnVoiceAgents: true },
      net: { dev: false },
      sensor: (t) => t.sections.developer.controls.length === 0,
    },
    {
      name: "tenant-developer",
      states: "a tenant in developer mode: « Réglages développeur » with our limits + exact speed only (no admin block)",
      props: { isAdmin: false, asUserId: null, primaryLanguage: "fr", value: BASE },
      net: { dev: true },
      sensor: (t) => t.sections.developer.controls.some((c) => c.role === "spinbutton"),
    },
    {
      name: "own-voice-agents",
      states: "the « own voice agents » note (admin viewing an account with an own-voice agent)",
      props: { ...ADMIN, value: BASE, hasOwnVoiceAgents: true },
      net: { costs: "priced", keys: ALL_KEYS },
      sensor: (t) => t.sections.top.lines.some((l) => l.startsWith("[note]")),
    },
    {
      name: "toggles-and-ranges",
      states: "barge-in off / language lock on (their hints follow), patience 1 on screen, noise 3",
      props: { ...ADMIN, value: voice({ bargeIn: false, languageLock: true, patience: 5, noiseReduction: 3 }) },
      net: { costs: "priced", keys: ALL_KEYS },
      sensor: (t) => t.sections.more.controls.some((c) => c.role === "slider" && c.state["aria-valuetext"] === "1 / 5"),
    },
    {
      name: "key-terms-full",
      states: "key terms at their max (50): the input disabled",
      props: { ...ADMIN, value: voice({ keyTerms: Array.from({ length: 50 }, (_, i) => `mock-term-${i}`) }) },
      net: { costs: "priced", keys: ALL_KEYS },
      sensor: (t) => t.sections.more.controls.some((c) => c.name === "Mots à bien reconnaître" && c.state.disabled === "true"),
    },
    {
      name: "key-terms-empty",
      states: "no key term, no pronunciation: no list, « Ajouter » disabled while blank",
      props: { ...ADMIN, value: voice({ keyTerms: [], pronunciations: [] }) },
      net: { costs: "priced", keys: ALL_KEYS },
      sensor: (t) => t.sections.more.controls.filter((c) => c.name === "Ajouter").every((c) => c.state.disabled === "true"),
    },
    {
      name: "key-term-typed",
      states: "a key term typed: « Ajouter » enabled",
      props: { ...ADMIN, value: BASE },
      net: { costs: "priced", keys: ALL_KEYS },
      actions: async (c) => type(c, byName(c, "textbox", "Mots à bien reconnaître"), "mock-salon"),
      sensor: (t) => t.sections.more.controls.some((c) => c.name === "Ajouter" && c.state.disabled === "false"),
    },
    {
      name: "key-term-duplicate",
      states: "a duplicate key term (other case) added: nothing changes, the input clears",
      props: { ...ADMIN, value: BASE },
      net: { costs: "priced", keys: ALL_KEYS },
      actions: async (c) => {
        await type(c, byName(c, "textbox", "Mots à bien reconnaître"), "  KÉRATINE ");
        await click(c, c.find("button", "Ajouter", 0));
      },
      sensor: (t) => t.emitted.length === 0,
    },
    {
      name: "key-term-too-long",
      states: "a too-long key term (60 chars, past maxlength 40) added: capped to 40",
      props: { ...ADMIN, value: BASE },
      net: { costs: "priced", keys: ALL_KEYS },
      actions: async (c) => {
        await type(c, byName(c, "textbox", "Mots à bien reconnaître"), "x".repeat(60));
        await click(c, c.find("button", "Ajouter", 0));
      },
      sensor: (t) => t.emitted.length === 1 && t.emitted[0].includes(`"${"x".repeat(40)}"`),
    },
    {
      name: "pronunciations-full",
      states: "pronunciations at their max (50), both inputs typed: « Ajouter » stays disabled",
      props: { ...ADMIN, value: voice({ pronunciations: Array.from({ length: 50 }, (_, i) => ({ term: `MOCK${i}`, sayAs: `mock ${i}` })) }) },
      net: { costs: "priced", keys: ALL_KEYS },
      actions: async (c) => {
        await type(c, byName(c, "textbox", "Mot"), "NEW");
        await type(c, byName(c, "textbox", "À prononcer"), "nou");
      },
      sensor: (t) => t.sections.more.controls.filter((c) => c.name === "Ajouter")[1]?.state.disabled === "true",
    },
    {
      name: "pronunciation-replace",
      states: "a pronunciation for an existing term (other case): it replaces the entry",
      props: { ...ADMIN, value: BASE },
      net: { costs: "priced", keys: ALL_KEYS },
      actions: async (c) => {
        await type(c, byName(c, "textbox", "Mot"), "spa");
        await type(c, byName(c, "textbox", "À prononcer"), "esse-pé-a");
        await click(c, c.find("button", "Ajouter", 1));
      },
      sensor: (t) => t.emitted.length === 1,
    },
    {
      name: "invalid-merge",
      states: "the invalid-merge alert (a stored voice the merge refuses: any edit → role=alert line, nothing handed to the form)",
      props: { ...ADMIN, value: voice({ keyTerms: ["y".repeat(41)] }) },
      net: { costs: "priced", keys: ALL_KEYS },
      actions: async (c) => click(c, byName(c, "switch", "L'appelant peut couper la parole")),
      sensor: (t) => t.sections.top.lines.some((l) => l.startsWith("[alert]")),
    },
    {
      name: "engine-xai-hebrew",
      states: "engine Grok + Hebrew agent: the warning note, grokReasoning shown, the OpenAI selects (model, turn mode…) hidden",
      props: { ...ADMIN, primaryLanguage: "he", value: withEngine("xai") },
      net: { costs: "priced", keys: ALL_KEYS },
      sensor: (t) => t.sections.developer.lines.some((l) => l.startsWith("[note]")),
    },
    {
      name: "engine-gemini",
      states: "engine Gemini: no model / OpenAI / Grok selects",
      props: { ...ADMIN, value: withEngine("gemini") },
      net: { costs: "priced", keys: ALL_KEYS },
      sensor: (t) => !t.sections.developer.controls.some((c) => c.name === "Avancé : autre modèle OpenAI") && t.sections.developer.controls.some((c) => c.state.value === "gemini"),
    },
    {
      name: "turn-server-vad",
      states: "OpenAI turn mode server_vad: « Empressement » hidden",
      props: { ...ADMIN, value: voice({}, { openaiTurnMode: "server_vad" }) },
      net: { costs: "priced", keys: ALL_KEYS },
      sensor: (t) => t.sections.developer.controls.some((c) => c.state.value === "server_vad"),
    },
    {
      name: "custom-model",
      states: "a model no option matches: the « custom » engine option",
      props: { ...ADMIN, value: voice({ engine: "openai" }, { model: "mock-model-z" }) },
      net: { costs: "priced", keys: ALL_KEYS },
      sensor: (t) => t.sections.developer.controls.some((c) => c.state.value === "custom"),
    },
    {
      name: "prices-unavailable",
      states: "the catalogue fetch fails: no price list, no prices line",
      props: { ...ADMIN, value: BASE },
      net: { costs: "fail", keys: ALL_KEYS },
      sensor: (t) => !t.sections.developer.lines.some((l) => l.includes("$US")),
    },
    {
      name: "gpt-live-on",
      states: "GPT-Live on: the notice line",
      props: { ...ADMIN, value: BASE },
      net: { costs: "priced", gptLive: { on: true, servable: true, cost: COST }, keys: ALL_KEYS },
      sensor: (t) => t.sections.developer.lines.some((l) => l.includes("GPT-Live")),
    },
    {
      name: "gpt-live-leaving",
      states: "GPT-Live on + the engine select changed: « leaving » line",
      props: { ...ADMIN, value: BASE },
      net: { costs: "priced", gptLive: { on: true, servable: true, cost: COST }, keys: ALL_KEYS },
      actions: async (c) => {
        const sel = byName(c, "combobox", "Moteur vocal");
        (sel as unknown as { value: string }).value = "gemini";
        await send(c, sel, "change");
      },
      sensor: (t) => t.sections.developer.lines.some((l) => l.includes("quitte GPT-Live")),
    },
    {
      name: "samples-missing-key",
      states: "samples: an engine's key missing → the missing-key note, its button disabled",
      props: { ...ADMIN, value: BASE },
      net: { costs: "priced", keys: { ...ALL_KEYS, gemini: { keySet: false, env: "MOCK_GEMINI_KEY" } } },
      sensor: (t) => t.sections.developer.controls.some((c) => c.name === "Générer les extraits de voix" && c.state.disabled === "true"),
    },
    {
      name: "samples-ready-stale",
      states: "samples: all ready (button disabled) with a stale one counted",
      props: { ...ADMIN, value: BASE },
      net: {
        costs: "priced",
        keys: { ...ALL_KEYS, xai: { keySet: true, env: "MOCK_XAI_KEY", total: 1 } },
        samples: [
          { voiceId: xaiSlugs[0], style: "warm", language: "fr", url: "/mock/samples/x1.mp3" },
          { voiceId: xaiSlugs[1], style: "warm", language: "fr", url: "/mock/samples/x2.mp3", stale: true },
        ],
      },
      sensor: (t) => t.sections.developer.controls.some((c) => c.name === "Générer les extraits de voix" && c.state.disabled === "true"),
    },
    {
      name: "samples-run-stuck",
      states: "samples: a run that makes no progress → « stuck » + the failed voice line",
      props: { ...ADMIN, value: BASE },
      net: {
        costs: "priced",
        keys: ALL_KEYS,
        generate: () => ({ status: 200, body: { generated: 0, remaining: 3, failed: [{ voiceId: "liat", label: "Liat", style: "warm", language: "fr", error: "mock failure" }] } }),
      },
      actions: async (c) => click(c, c.find("button", "Générer les extraits de voix", 0)),
      sensor: (t) => t.sections.developer.lines.some((l) => l.includes("mock failure")),
    },
    {
      name: "samples-run-done",
      states: "samples: a run that finishes → « terminé », the button still clickable",
      props: { ...ADMIN, value: BASE },
      net: { costs: "priced", keys: ALL_KEYS, generate: () => ({ status: 200, body: { generated: 6, remaining: 0, failed: [] } }) },
      actions: async (c) => click(c, c.find("button", "Générer les extraits de voix", 0)),
      sensor: (t) => t.sections.developer.lines.some((l) => l.includes(DONE)),
    },
    {
      name: "samples-running",
      states: "samples: a run in flight → its button « en cours » + aria-busy, every engine's button disabled",
      props: { ...ADMIN, value: BASE },
      net: { costs: "priced", keys: ALL_KEYS, generate: () => "hang" },
      actions: async (c) => click(c, c.find("button", "Générer les extraits de voix", 0)),
      sensor: (t) => t.sections.developer.controls.some((c) => c.state["aria-busy"] === "true"),
    },
    {
      name: "samples-run-error",
      states: "samples: a run answered HTTP 500 → the error status",
      props: { ...ADMIN, value: BASE },
      net: { costs: "priced", keys: ALL_KEYS, generate: () => ({ status: 500, body: { error: "mock" } }) },
      actions: async (c) => click(c, c.find("button", "Générer les extraits de voix", 0)),
      sensor: (t) => t.sections.developer.lines.some((l) => l.includes("HTTP 500")),
    },
    {
      name: "listen",
      states: "« Écouter » shown (the selected voice has a sample), then playing (its name « Arrêter », Q2)",
      props: { ...ADMIN, value: BASE },
      net: { costs: "priced", keys: ALL_KEYS, samples: [{ voiceId: "liat", style: "warm", language: "fr", url: "/mock/samples/liat.mp3" }] },
      actions: async (c) => click(c, c.side === "today" ? c.find("button", "Écouter") : c.find("button", "Écouter Liat")),
      sensor: (t) => t.sections.top.controls.some((c) => c.name === "Arrêter"),
    },
    {
      name: "voices-all-and-filter",
      states: "« Voir les N voix » expanded (« Moins de voix »), then the « Masculine » filter",
      props: { ...ADMIN, value: BASE },
      net: { costs: "priced", keys: ALL_KEYS },
      actions: async (c) => {
        await click(c, c.find("button", findText(c, /^Voir les \d+ voix$/)));
        await click(c, c.find("radio", "Masculine"));
      },
      sensor: (t) => t.sections.top.controls.some((c) => c.state["aria-expanded"] === "true") && t.sections.top.controls.every((c) => !c.name.endsWith(", Féminine")),
    },
    {
      name: "choice-mode",
      states: "reception's served choice (V8c): its cards, the selected one = what calls use, its sample",
      props: { ...ADMIN, value: voice({ voiceId: voiceSlug("voice-101") }), choice },
      net: { costs: "priced", keys: ALL_KEYS },
      sensor: (t) => t.sections.top.controls.some((c) => c.role === "radio" && c.state["aria-checked"] === "true" && c.name.includes(", ")),
    },
    {
      name: "dev-fields-typed",
      states: "developer fields: a non-number exact speed (ignored), then an out-of-range limit (clamped)",
      props: { ...ADMIN, value: BASE },
      net: { costs: "priced", keys: ALL_KEYS },
      actions: async (c) => {
        const sp = byName(c, "textbox", "Vitesse exacte");
        await type(c, sp, "abc");
        await send(c, sp, "focusout");
        const lim = c.find("spinbutton", "Silence avant de raccrocher");
        await type(c, lim, "99999");
        await send(c, lim, "focusout");
      },
      sensor: (t) => t.emitted.length === 1 && t.emitted[0].includes('"idleHangupSec":'),
    },
    // ── The outbound agent editor (agent-editor.tsx: no showPace; « Tester en direct » to its Live Test only for a
    //    saved agent, replaced by the module's card: N6) and the « wow » preview (isAdmin false, nothing else) ──
    {
      name: "outbound-admin-saved",
      states: "outbound editor, admin, saved agent: no pace, every dev / admin field, priced engine list",
      props: { ...ADMIN, value: BASE },
      net: { costs: "priced", gptLive: { on: false, servable: true, cost: COST }, keys: ALL_KEYS },
      todayProps: { liveTestLink: { targetId: "agent-live-test", direction: "down" } },
      moduleProps: { surface: surfaces?.outboundAgentSurface("agent-example") },
      sensor: (t) => !t.sections.top.controls.some((c) => c.role === "slider") && t.sections.developer.controls.some((c) => c.name === "Moteur vocal"),
    },
    {
      name: "outbound-tenant-new",
      states: "outbound editor, a tenant, NEW agent (no link, no test): no pace, no presets, no developer section",
      props: { isAdmin: false, asUserId: null, primaryLanguage: "he", value: BASE },
      net: { dev: false },
      todayProps: {},
      moduleProps: { surface: surfaces?.outboundAgentSurface(null) },
      sensor: (t) => t.sections.developer.controls.length === 0 && !t.sections.top.controls.some((c) => c.role === "slider"),
    },
    {
      name: "outbound-tenant-developer",
      states: "outbound editor, a tenant in developer mode, saved agent: our limits + exact speed, no pace",
      props: { isAdmin: false, asUserId: null, primaryLanguage: "fr", value: BASE },
      net: { dev: true },
      todayProps: { liveTestLink: { targetId: "agent-live-test", direction: "down" } },
      moduleProps: { surface: surfaces?.outboundAgentSurface("agent-example") },
      actions: async (c) => click(c, byName(c, "switch", "L'appelant peut couper la parole")),
      sensor: (t) => t.sections.developer.controls.some((c) => c.role === "spinbutton") && t.emitted.length === 1,
    },
    {
      name: "wow-preview",
      states: "the « wow » preview: <VoiceBrick isAdmin={false} /> on the default voice, developer mode off",
      props: { isAdmin: false, value: CLIENT_DEFAULT_VOICE },
      net: { dev: false },
      todayProps: {},
      moduleProps: { isAdmin: wow?.WOW_PREVIEW_IS_ADMIN, surface: wow?.WOW_PREVIEW_SURFACE },
      sensor: (t) => t.sections.developer.controls.length === 0 && !t.sections.top.controls.some((c) => c.role === "slider"),
    },
  ];

  function findText(c: Ctx, re: RegExp): string {
    return (c as Ctx & { names(): string[] }).names().find((n) => re.test(n)) ?? "<none>";
  }

  // ── Rendering one side ────────────────────────────────────────────────────────────────────────────────────────
  const settle = async () => {
    for (let k = 0; k < 12; k++)
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
  };

  function installNet(net: Net = {}) {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
      if (url.startsWith("/api/dashboard/account")) return json({ developerMode: net.dev === true });
      if (url === "/api/admin/product-catalogue") {
        if (net.costs !== "priced") return json({ error: "mock" }, 500);
        return json({ engineOptions: { reception: { options: Object.entries(RECEPTION_OPTION_MATCH).map(([id, m]) => ({ ...m, cost: COSTS[id as keyof typeof COSTS] })) } } });
      }
      if (url.startsWith("/api/admin/users/")) return net.gptLive ? json({ gptLive: net.gptLive }) : json({}, 404);
      if (url === "/api/voice/samples") return json({ samples: net.samples ?? [], admin: { engines: net.keys ?? {} } });
      if (url.startsWith("/api/admin/voice-samples/generate") && init?.method === "POST") {
        const r = net.generate?.() ?? { status: 500, body: {} };
        if (r === "hang") return new Promise<Response>(() => {});
        return json(r.body, r.status);
      }
      return json({}, 404);
    }) as typeof fetch;
  }

  async function renderSide(side: "today" | "module", f: Fixture): Promise<{ snap: Snapshot; html: string }> {
    __resetSamples();
    __resetDeveloperModeStore();
    FakeAudio.played = [];
    installNet(f.net);
    const emitted: string[] = [];
    const { value, ...rest } = f.props as { value: ClientVoice } & Record<string, unknown>;
    function Host() {
      const [v, setV] = useState(value);
      const onChange = (next: ClientVoice) => {
        emitted.push(JSON.stringify(next));
        setV(next);
      };
      return side === "today"
        ? h(VoiceBrick as never, { ...(rest as object), value: v, onChange, ...(f.todayProps ?? { showPace: true, liveTestLink: { targetId: "live-test", direction: "up", className: "xl:hidden" } }) } as never)
        : h(ReceptionVoiceModule, {
            ...(rest as object),
            ...(f.moduleProps ?? {}),
            value: v,
            onChange,
            startTest: async () => {
              throw new Error("mock: no test transport");
            },
          } as never);
    }
    const container = doc.createElement("div");
    doc.body.appendChild(container);
    const root = createRoot(container as never);
    await act(async () => {
      root.render(h(NextIntlClientProvider as never, { locale: "fr", messages, timeZone: "UTC" } as never, h(Host)));
    });
    await settle();
    const scopeEls = () => container.all();
    const ctx: Ctx & { names(): string[] } = {
      side,
      find(role, name, nth = 0) {
        const hits = scopeEls().filter((e) => isControl(e) && roleOf(e) === role && nameOf(e, container) === name);
        const el = hits[nth];
        if (!el) throw new Error(`${f.name} (${side}): no ${role} « ${name} » #${nth}; controls: ${scopeEls().filter(isControl).map((e) => `${roleOf(e)} « ${nameOf(e, container)} »`).join(", ")}`);
        return el;
      },
      names: () => scopeEls().filter(isControl).map((e) => nameOf(e, container)),
      settle,
    };
    // Q3 (VP item 9, DECLARED in the header): the admin chunk mounts on the developer disclosure's FIRST OPEN. The
    // module side opens « Réglages développeur » (one real click) before the fixture's actions and its snapshot, as an
    // admin does to reach those fields; the disclosure buttons are not in a signature (snapshot skips them).
    if (side === "module") {
      const dev = scopeEls().find((e) => e.tagName === "button" && norm(e.textContent) === "Réglages développeur");
      if (dev) await click(ctx, dev);
    }
    if (f.actions) await f.actions(ctx);
    // No handler / effect may have thrown (React reports those through reportError, a browser logs them).
    assert.deepEqual(DOM_ERRORS.splice(0).map(String), [], `${f.name} (${side}): no error thrown in a handler or effect`);
    let region = container;
    const extra: FakeElement[] = [];
    if (side === "module") {
      // The module's panel only; the mic test card (new, its own column) is not a reception control of today.
      const panel = container.querySelector("[data-voice-panel]");
      assert.ok(panel, "the module's panel is rendered");
      region = panel;
      // Drawn AFTER the module by ReceptionVoiceModule, drawn in the TOP section by VoiceBrick: the own-voice note and
      // the invalid-merge alert (their position is the order unit's business; their presence and text are compared).
      const site = container.querySelector("[data-voice-site]")!;
      for (const c of site.children) if (!c.hasAttribute("data-voice-module")) extra.push(c);
    }
    const snap = snapshot(container, region, extra, emitted);
    const html = container.outerHTML;
    await act(async () => root.unmount());
    container.parentNode?.removeChild(container);
    return { snap, html };
  }

  // ── Run every fixture ─────────────────────────────────────────────────────────────────────────────────────────
  console.log("voice module × reception: every state today's VoiceBrick draws, on the module mount");
  if (RECORD) {
    const record: Record<string, Snapshot> = {};
    for (const f of FIXTURES) {
      record[f.name] = (await renderSide("today", f)).snap;
      console.log(`  recorded ${f.name}`);
    }
    const { writeFileSync } = req("node:fs") as typeof import("node:fs");
    writeFileSync(RECORD, JSON.stringify({ recordedFrom: process.env.VM_STATES_FROM ?? "?", fixtures: record }, null, 1) + "\n");
    return;
  }
  const RECORDED = JSON.parse(readFileSync(join(ROOT, "scripts/tests/fixtures/voice-brick-states/today.json"), "utf8")) as { recordedFrom: string; fixtures: Record<string, Snapshot> };
  assert.deepEqual(Object.keys(RECORDED.fixtures).sort(), FIXTURES.map((f) => f.name).sort(), "the record holds exactly this unit's fixtures (none skipped, none stale)");
  const all: string[] = [];
  const snaps: Record<string, { today: Snapshot; module: Snapshot }> = {};
  for (const f of FIXTURES) {
    const today = { snap: RECORDED.fixtures[f.name], html: "(recorded: VoiceBrick no longer exists)" };
    const mod = await renderSide("module", f);
    if (process.env.VM_STATES_DUMP === f.name) console.log(`--- today\n${today.html}\n--- module\n${mod.html}`);
    if (process.env.VM_STATES_SNAP === f.name) console.log(JSON.stringify({ today: today.snap, module: mod.snap }, null, 1));
    snaps[f.name] = { today: today.snap, module: mod.snap };
    // Sensor: the fixture produced its state TODAY (else its comparison proves nothing).
    if (f.sensor) assert.ok(f.sensor(today.snap), `sensor: fixture ${f.name} produced its state today (${f.states})`);
    // Sensor: each side saw real controls.
    assert.ok(today.snap.sections.top.controls.length >= 5 && mod.snap.sections.top.controls.length >= 5, `${f.name}: both sides rendered controls`);
    const d = compareSnapshots(f.name, normalise("today", today.snap), normalise("module", mod.snap));
    all.push(...d);
    console.log(`  ${d.length ? "✗" : "✓"} ${f.name}: ${f.states}${d.length ? ` — ${d.length} difference(s)` : ""}`);
  }

  // ── Presence: the comparator catches a planted removal, naming it ──────────────────────────────────────────────
  {
    const t = snaps["pace-custom-speed"].today;
    assert.deepEqual(compareSnapshots("planted", t, t), [], "presence: identical signatures → no difference");
    const stripped = structuredClone(t);
    stripped.sections.top.lines = stripped.sections.top.lines.filter((l) => l !== "Personnalisé");
    assert.ok(
      compareSnapshots("planted", t, stripped).some((m) => m.includes("line « Personnalisé » · present today, MISSING")),
      "presence: the « Personnalisé » word stripped from the module's render → RED naming it",
    );
    const noReset = structuredClone(snaps["admin-base"].module);
    noReset.sections.top.controls = noReset.sections.top.controls.filter((c) => c.name !== "Réinitialiser");
    assert.ok(
      compareSnapshots("planted", snaps["admin-base"].today, noReset).some((m) => m.includes("button « Réinitialiser » · present today, MISSING")),
      "presence: the reset stripped → RED naming it",
    );
    const enabled = structuredClone(snaps["key-terms-full"].module);
    for (const c of enabled.sections.more.controls) if (c.name === "Mots à bien reconnaître") c.state.disabled = "false";
    assert.ok(
      compareSnapshots("planted", snaps["key-terms-full"].today, enabled).some((m) => m.includes("Mots à bien reconnaître » · disabled: today \"true\" vs module \"false\"")),
      "presence: the full list's disabled input re-enabled → RED naming the state",
    );
    console.log("  ✓ presence: a planted removal (« Personnalisé », « Réinitialiser ») and a changed state (disabled) → RED, named");
  }

  // ── The verdict ───────────────────────────────────────────────────────────────────────────────────────────────
  if (all.length) {
    console.log(`\nDIFFERENCES (${all.length}): today vs module`);
    for (const m of all) console.log(`  ${m}`);
  }
  assert.deepEqual(all, [], "every state today's VoiceBrick draws is drawn the same on the module mount");
  console.log("\nvoice-module-reception-states: all passed");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e instanceof assert.AssertionError ? e.message.split("\n")[0] : e);
    process.exit(1);
  },
);
