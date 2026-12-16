// The voice module's style section: each capability off → nothing of it in the markup (with the presence control
// for each absence), every edit kind emitted by the real handlers, reset visibility, Hebrew is right-to-left.
// Mock data only. Run with:  npx tsx scripts/tests/voice-module-style.test.ts

import assert from "node:assert/strict";

import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { Disclosure } from "../../components/voice-module/Disclosure";
import { StyleSection, type StyleSectionProps } from "../../components/voice-module/StyleSection";
import { editPace, paceFill, paceTouch, paceTouchKey, radioKeyTarget, resetPace } from "../../components/voice-module/style-edits";
import { receptionApply, receptionDraft } from "../../components/voice-module-adapters/reception";
import { CLIENT_DEFAULT_VOICE, mergeClientVoice, VOICE_PACES, type ClientVoice } from "../../components/bricks/voice/voice-client";
import { voicePatch } from "../../components/bricks/voice/voice-ui";
import { STYLE_MESSAGES } from "../../components/voice-module/style-messages";
import type { VoiceModuleCapabilities, VoiceModuleDraft, VoiceModuleEdit } from "../../components/voice-module/types";

const ALL: VoiceModuleCapabilities = {
  engineRow: true,
  languageRow: true,
  presets: true,
  pace: true,
  fineScales: ["warmth", "emotion"],
  moreSettings: true,
  developer: true,
  admin: true,
  micTest: true,
};
const DRAFT: VoiceModuleDraft = { engineId: null, language: null, voiceId: "v-mock", preset: null, pace: null, scales: {} };

type Call = { next: VoiceModuleDraft; edit: VoiceModuleEdit };
function props(over: Partial<StyleSectionProps> = {}, calls: Call[] = []): StyleSectionProps {
  return {
    locale: "fr",
    capabilities: ALL,
    value: DRAFT,
    onChange: (next, edit) => calls.push({ next, edit }),
    moreSettingsSlot: createElement("div", { "data-slot-more": "" }, "slot-more"),
    developerSlot: createElement("div", { "data-slot-dev": "" }, "slot-dev"),
    ...over,
  };
}
const html = (p: StyleSectionProps) => renderToStaticMarkup(createElement(StyleSection, p));
const caps = (over: Partial<VoiceModuleCapabilities>) => ({ ...ALL, ...over });

// The element tree with the components expanded (all hook-free except Disclosure, whose children are walked as
// is): the host elements carry the real handlers the browser would call.
type Host = { type: string; props: Record<string, unknown> };
function hosts(node: ReactNode, out: Host[] = []): Host[] {
  if (Array.isArray(node)) {
    for (const n of node) hosts(n, out);
    return out;
  }
  if (!isValidElement(node)) return out;
  const el = node as ReactElement<Record<string, unknown>>;
  if (typeof el.type === "string") {
    out.push({ type: el.type, props: el.props });
    hosts(el.props.children as ReactNode, out);
  } else if (el.type === Disclosure) {
    hosts(el.props.children as ReactNode, out);
  } else if (typeof el.type === "function") {
    hosts((el.type as (p: unknown) => ReactNode)(el.props), out);
  } else {
    hosts(el.props.children as ReactNode, out);
  }
  return out;
}
const tree = (p: StyleSectionProps) => hosts(StyleSection(p));
const find = (hs: Host[], pred: (h: Host) => boolean, what: string) => {
  const h = hs.find(pred);
  assert.ok(h, `found: ${what}`);
  return h;
};

// 1. All on: every control present (the presence controls for section 2's absences)
{
  const out = html(props());
  assert.match(out, /data-vm-presets/);
  for (const w of ["Chaleureux", "Professionnel", "Dynamique", "Posé"]) assert.ok(out.includes(w), w);
  assert.match(out, /data-vm-pace/);
  assert.match(out, /type="range"/);
  assert.match(out, /data-vm-disclosure="more"/);
  assert.match(out, /data-vm-scale="warmth"/);
  assert.match(out, /data-vm-scale="emotion"/);
  assert.match(out, /data-slot-more/);
  assert.match(out, /data-vm-disclosure="developer"/);
  assert.match(out, /data-slot-dev/);
  assert.ok(out.includes("Plus de réglages") && out.includes("Réglages développeur"));
}

// 2. Each capability off → nothing of it in the markup
{
  const noPresets = html(props({ capabilities: caps({ presets: false }) }));
  assert.doesNotMatch(noPresets, /data-vm-presets|Chaleureux|Professionnel|Dynamique|Posé/);
  assert.match(noPresets, /data-vm-pace/, "the rest stays");

  const noPace = html(props({ capabilities: caps({ pace: false }) }));
  assert.doesNotMatch(noPace, /data-vm-pace|type="range"|Rythme de parole|Réinitialiser/);
  assert.match(noPace, /data-vm-presets/);

  const noWarmth = html(props({ capabilities: caps({ fineScales: ["emotion"] }) }));
  assert.doesNotMatch(noWarmth, /data-vm-scale="warmth"|Chaleur /);
  assert.match(noWarmth, /data-vm-scale="emotion"/);
  const noScales = html(props({ capabilities: caps({ fineScales: [] }) }));
  assert.doesNotMatch(noScales, /data-vm-scale|role="radiogroup" aria-label="Chaleur"|Expressivité/);
  assert.match(noScales, /data-slot-more/, "the slot stays without scales");

  const noMore = html(props({ capabilities: caps({ moreSettings: false }) }));
  assert.doesNotMatch(noMore, /data-vm-disclosure="more"|Plus de réglages|data-slot-more|data-vm-scale/, "no hidden-but-present scale");
  assert.match(noMore, /data-vm-disclosure="developer"/);

  const noDev = html(props({ capabilities: caps({ developer: false }) }));
  assert.doesNotMatch(noDev, /data-vm-disclosure="developer"|Réglages développeur|data-slot-dev/);
  assert.match(noDev, /data-vm-disclosure="more"/);

  const none = html(props({ capabilities: caps({ presets: false, pace: false, fineScales: [], moreSettings: false, developer: false }) }));
  assert.doesNotMatch(none, /<input|<button|data-slot/, "nothing interactive at all");
}

// 3. The admin badge: only for admin-only presets shown to an admin
{
  assert.match(html(props({ presetsAdminOnly: true })), /data-vm-admin-badge/);
  assert.doesNotMatch(html(props({ presetsAdminOnly: true, capabilities: caps({ admin: false }) })), /data-vm-admin-badge/);
  assert.doesNotMatch(html(props({ presetsAdminOnly: false })), /data-vm-admin-badge/);
  assert.doesNotMatch(html(props({ presetsAdminOnly: true, capabilities: caps({ presets: false }) })), /data-vm-admin-badge/);
}

// 4. Every edit kind, through the real handlers
{
  const calls: Call[] = [];
  const base: VoiceModuleDraft = { ...DRAFT, pace: 3, scales: { emotion: 1 } };
  const hs = tree(props({ value: base }, calls));

  const chip = find(hs, (h) => h.props["role"] === "radio" && h.props["data-id"] === "dynamic", "dynamic chip");
  (chip.props.onClick as () => void)();
  assert.deepEqual(calls.at(-1), { next: { ...base, preset: "dynamic" }, edit: { kind: "preset" } });

  const range = find(hs, (h) => h.type === "input" && h.props.type === "range", "pace range");
  (range.props.onChange as (e: unknown) => void)({ currentTarget: { value: "0", dataset: {} } });
  assert.deepEqual(calls.at(-1), { next: { ...base, pace: 0 }, edit: { kind: "pace" } });

  const reset = find(hs, (h) => h.props["data-vm-pace-reset"] !== undefined, "reset");
  (reset.props.onClick as () => void)();
  assert.deepEqual(calls.at(-1), { next: { ...base, pace: null }, edit: { kind: "paceReset" } });

  const warm = find(hs, (h) => h.props["data-stop"] === 4 && String(h.props["aria-label"]).startsWith("Chaleur"), "warmth stop 5");
  (warm.props.onClick as () => void)();
  assert.deepEqual(calls.at(-1), { next: { ...base, scales: { emotion: 1, warmth: 4 } }, edit: { kind: "scale", key: "warmth" } });

  const emo = find(hs, (h) => h.props["data-stop"] === 2 && String(h.props["aria-label"]).startsWith("Expressivité"), "emotion default");
  (emo.props.onClick as () => void)();
  assert.deepEqual(calls.at(-1), { next: { ...base, scales: { emotion: 2 } }, edit: { kind: "scale", key: "emotion" } });

  // Keyboard on the preset group: arrows select (rAF + focus are the browser's; stubbed here)
  const g = globalThis as unknown as { requestAnimationFrame?: unknown; CSS?: unknown };
  g.requestAnimationFrame = () => 0;
  const group = find(hs, (h) => h.props.role === "radiogroup" && h.props["aria-label"] === "Style", "preset group");
  (group.props.onKeyDown as (e: unknown) => void)({ key: "ArrowRight", preventDefault() {}, currentTarget: {} });
  assert.deepEqual(calls.at(-1)?.next.preset, "warm", "no preset yet → ArrowRight picks the first");
  assert.equal(calls.length, 6, "one onChange per edit");

  // Disabled: every control is disabled, the groups take no keys
  const dis = tree(props({ value: base, disabled: true }));
  for (const h of dis.filter((x) => x.type === "button" || x.type === "input")) {
    if (h.props["aria-expanded"] === undefined) assert.equal(h.props.disabled, true, `disabled ${h.type}`);
  }
  assert.ok(dis.filter((h) => h.props.role === "radiogroup").every((h) => h.props.onKeyDown === undefined));
}

// 5. Réinitialiser: only when the pace is set and off Normal
{
  const withPace = (pace: number | null) => html(props({ value: { ...DRAFT, pace } }));
  assert.doesNotMatch(withPace(null), /Réinitialiser|data-vm-pace-reset/);
  assert.doesNotMatch(withPace(2), /Réinitialiser/);
  assert.match(withPace(0), /data-vm-pace-reset/);
  assert.match(withPace(4), /Réinitialiser/);
  assert.match(withPace(null), /aria-valuetext="Normal"/, "unset reads Normal, in words");
  assert.match(withPace(1), /aria-valuetext="Lent"/);
  assert.match(withPace(1), /value="1"/);
}

// 6. Disclosures: native button, aria-expanded false, aria-controls → its hidden region, focus ring
{
  const out = html(props());
  const buttons = [...out.matchAll(/<button[^>]*aria-expanded="false"[^>]*>/g)].map((x) => x[0]);
  assert.equal(buttons.length, 2, "two disclosures, closed by default");
  for (const b of buttons) {
    assert.match(b, /type="button"/);
    assert.match(b, /focus-visible:focus-ring/);
    const ctl = /aria-controls="([^"]+)"/.exec(b)?.[1];
    assert.ok(ctl);
    assert.match(out, new RegExp(`id="${ctl.replace(/[:]/g, "\\:")}" role="region"[^>]*hidden`));
  }
  assert.match(out, /role="radiogroup" aria-label="Style"/);
  assert.match(out, /role="radio" aria-checked="false"[^>]*tabindex="0"/, "one tab stop when no preset is set");
}

// 7. Hebrew: right-to-left, its own words, the fill uses logical offsets; English words too
{
  const he = html(props({ locale: "he", value: { ...DRAFT, preset: "warm", pace: 4 } }));
  assert.match(he, /^<div data-vm-style="true" dir="rtl"/);
  for (const w of [STYLE_MESSAGES.he.paceLabel, STYLE_MESSAGES.he.preset.calm, STYLE_MESSAGES.he.moreSettings, STYLE_MESSAGES.he.paceReset]) {
    assert.ok(he.includes(w), w);
  }
  assert.match(he, /inset-inline-start:50%;width:50%/, "fill from the centre, mirrored by the direction");
  assert.doesNotMatch(he, /\bleft:|\bright:|margin-left|padding-left/);
  assert.match(html(props()), /dir="ltr"/);
  assert.match(html(props({ locale: "en" })), /Speaking pace/);
  // The keyboard mirrors in right-to-left
  assert.equal(radioKeyTarget("ArrowLeft", ["a", "b", "c"], "a", true), "b");
  assert.equal(radioKeyTarget("ArrowLeft", ["a", "b", "c"], "a", false), "c");
  assert.deepEqual(paceFill(0), { insetInlineStart: "0%", width: "50%" });
  assert.deepEqual(paceFill(2), { insetInlineStart: "50%", width: "0%" });
}

// 8. Colours only through the module's variables (no raw hex outside a var() fallback)
{
  const out = html(props({ presetsAdminOnly: true }));
  const raw = [...out.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].filter((x) => !/var\(--vm-[a-z-]+,$/.test(out.slice(Math.max(0, x.index - 30), x.index)));
  assert.deepEqual(raw.map((x) => x[0]), [], "raw colours");
}

// 9. « Custom » (PR 1 regression): an exact speed (dev.speed, « Vitesse exacte ») reads « Custom »; the first touch
//    emits ONE edit that clears it and sets the notch; reception's PUT body is VoiceBrick's, byte for byte.
{
  const CUSTOM_WORD = { fr: "Personnalisé", en: "Custom", he: "מותאם אישית" } as const;
  const exact: VoiceModuleDraft = { ...DRAFT, pace: 3, dev: { speed: 1.14 } };
  for (const locale of ["fr", "en", "he"] as const) {
    const on = html(props({ locale, value: exact }));
    assert.match(on, /data-vm-pace-custom/, `${locale}: custom state`);
    assert.ok(on.includes(`aria-valuetext="${CUSTOM_WORD[locale]}"`), `${locale}: « ${CUSTOM_WORD[locale]} » in words`);
    // Presence both ways: no exact speed (null, or no dev at all) → the notch's own word, no custom state.
    for (const dev of [{ speed: null }, undefined]) {
      const off = html(props({ locale, value: { ...DRAFT, pace: 3, dev } }));
      assert.doesNotMatch(off, /data-vm-pace-custom/, `${locale}: no custom state`);
      assert.ok(!off.includes(CUSTOM_WORD[locale]), `${locale}: no « Custom » word`);
      assert.ok(off.includes(`aria-valuetext="${STYLE_MESSAGES[locale].pace.fast}"`), `${locale}: the notch's word`);
    }
  }
  assert.match(html(props({ locale: "he", value: exact })), /^<div data-vm-style="true" dir="rtl"/, "he: right-to-left");
  // Reset shows on an exact speed even on the Normal notch (VoiceBrick: pace !== normal || speed !== null).
  assert.match(html(props({ value: { ...DRAFT, pace: 2, dev: { speed: 1.02 } } })), /data-vm-pace-reset/);
  assert.doesNotMatch(html(props({ value: { ...DRAFT, pace: 2, dev: { speed: null } } })), /data-vm-pace-reset/);

  // The real handlers: a touch that doesn't move the thumb (pointer-up) → ONE edit, the exact speed cleared.
  const range = (v: VoiceModuleDraft, calls: Call[]) => find(tree(props({ value: v }, calls)), (h) => h.type === "input" && h.props.type === "range", "range");
  {
    const calls: Call[] = [];
    const r = range(exact, calls);
    (r.props.onPointerUp as (e: unknown) => void)({ currentTarget: { value: "3", dataset: {} } });
    assert.equal(calls.length, 1, "one edit");
    assert.deepEqual(calls[0], { next: { ...exact, pace: 3, dev: { speed: null } }, edit: { kind: "pace", clearsExactSpeed: true } });
  }
  // A drag / arrow key that moves the notch: change + pointer-up / key-up of the same gesture → still ONE edit.
  for (const up of ["onPointerUp", "onKeyUp"] as const) {
    const calls: Call[] = [];
    const r = range(exact, calls);
    const target = { value: "4", dataset: {} as Record<string, string> };
    (r.props.onChange as (e: unknown) => void)({ currentTarget: target });
    (r.props[up] as (e: unknown) => void)({ currentTarget: target, key: "ArrowRight" });
    assert.equal(calls.length, 1, `${up}: one edit per gesture`);
    assert.deepEqual(calls[0].edit, { kind: "pace", clearsExactSpeed: true });
    assert.equal(calls[0].next.pace, 4);
    assert.equal(calls[0].next.dev?.speed, null);
  }
  // Without an exact speed a touch emits nothing (only a move does).
  {
    const calls: Call[] = [];
    const r = range({ ...DRAFT, pace: 3, dev: { speed: null } }, calls);
    (r.props.onPointerUp as (e: unknown) => void)({ currentTarget: { value: "3", dataset: {} } });
    assert.equal(calls.length, 0, "no exact speed → a touch is no edit");
    assert.equal(paceTouch(true, false, 3), 3);
    assert.equal(paceTouch(true, true, 3), null, "the gesture already emitted");
  }
  // Q1 (VP item 1), flipping PR 1's pin « PR 1 keeps VoiceBrick: a Tab key-up clears the exact speed (Q1 changes
  // this) »: a key-up is a touch only for a key that CHANGES the value; Tab (tabbing onto the slider), Shift and the
  // modifiers leave the exact speed alone. Presence control: an ArrowRight key-up still clears it.
  {
    const saved: ClientVoice = { ...CLIENT_DEFAULT_VOICE, voiceId: "liat", style: "warm", pace: "normal", advanced: { ...CLIENT_DEFAULT_VOICE.advanced, speed: 1.14 } };
    const shown = receptionDraft(saved);
    for (const key of ["Tab", "Shift", "Control", "Alt", "Meta", "Escape", "Enter", " "]) {
      const calls: Call[] = [];
      const r = range(shown, calls);
      (r.props.onKeyUp as (e: unknown) => void)({ currentTarget: { value: String(shown.pace), dataset: {} }, key });
      assert.equal(calls.length, 0, `Q1: a ${JSON.stringify(key)} key-up is no edit: the exact speed stays`);
    }
    // A Tab key-up between a gesture's change and its own value key-up does not eat the « moved » mark: still ONE edit.
    {
      const calls: Call[] = [];
      const r = range(shown, calls);
      const target = { value: "4", dataset: {} as Record<string, string> };
      (r.props.onChange as (e: unknown) => void)({ currentTarget: target });
      (r.props.onKeyUp as (e: unknown) => void)({ currentTarget: target, key: "Tab" });
      (r.props.onKeyUp as (e: unknown) => void)({ currentTarget: target, key: "ArrowRight" });
      assert.equal(calls.length, 1, "change + Tab key-up + ArrowRight key-up: one edit");
    }
    // Presence: every value key's key-up is still a touch that clears it, with VoiceBrick's PUT body.
    for (const key of ["ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]) {
      const calls: Call[] = [];
      const r = range(shown, calls);
      (r.props.onKeyUp as (e: unknown) => void)({ currentTarget: { value: String(shown.pace), dataset: {} }, key });
      assert.equal(calls.length, 1, `presence: a ${key} key-up is ONE edit`);
      assert.deepEqual(calls[0].edit, { kind: "pace", clearsExactSpeed: true }, `presence: a ${key} key-up clears the exact speed`);
      assert.equal(calls[0].next.dev?.speed, null, "the speed cleared");
      const mod = receptionApply(saved, calls[0].next, calls[0].edit);
      const brick = mergeClientVoice(saved, { pace: VOICE_PACES[shown.pace as number] });
      assert.ok(mod.ok && brick.ok);
      assert.equal(mod.value.advanced.speed, null);
      assert.equal(JSON.stringify(voicePatch(saved, mod.value)), JSON.stringify(voicePatch(saved, brick.value)), `${key} key-up: the same PUT body as mergeClientVoice(saved, { pace })`);
    }
    // The pointer is unchanged: a pointer-up still clears it.
    {
      const calls: Call[] = [];
      (range(shown, calls).props.onPointerUp as (e: unknown) => void)({ currentTarget: { value: String(shown.pace), dataset: {} } });
      assert.equal(calls.length, 1, "a pointer-up is still a touch");
    }
    assert.equal(paceTouchKey("Tab"), false);
    assert.equal(paceTouchKey("ArrowRight"), true);
  }
  // Reset clears it too.
  assert.deepEqual(resetPace(exact), [{ ...exact, pace: null, dev: { speed: null } }, { kind: "paceReset", clearsExactSpeed: true }]);

  // Reception: the module's touch → receptionApply → the SAME ClientVoice and voicePatch (PUT body) as VoiceBrick's
  // touch (onPace(PACES[i]) → apply → mergeClientVoice), byte for byte, on every notch, moved or not.
  const saved: ClientVoice = { ...CLIENT_DEFAULT_VOICE, voiceId: "liat", style: "warm", pace: "normal", advanced: { ...CLIENT_DEFAULT_VOICE.advanced, speed: 1.14 } };
  const shown = receptionDraft(saved);
  assert.equal(shown.dev?.speed, 1.14, "the reception draft carries the exact speed");
  assert.match(html(props({ value: shown })), /data-vm-pace-custom/, "reception shows « Custom »");
  VOICE_PACES.forEach((pace, i) => {
    const [next, edit] = editPace(shown, i);
    assert.deepEqual(edit, { kind: "pace", clearsExactSpeed: true });
    const mod = receptionApply(saved, next, edit);
    const brick = mergeClientVoice(saved, { pace });
    assert.ok(mod.ok && brick.ok);
    assert.equal(JSON.stringify(mod.value), JSON.stringify(brick.value), `${pace}: the same ClientVoice`);
    assert.equal(JSON.stringify(voicePatch(saved, mod.value)), JSON.stringify(voicePatch(saved, brick.value)), `${pace}: the same PUT body`);
    assert.equal(mod.value.advanced.speed, null, `${pace}: the exact speed cleared`);
    assert.equal(receptionDraft(mod.value).dev?.speed, null, `${pace}: « Custom » gone on the next render`);
  });
  {
    const [next, edit] = resetPace(shown);
    const mod = receptionApply(saved, next, edit);
    const brick = mergeClientVoice(saved, { pace: "normal" });
    assert.ok(mod.ok && brick.ok);
    assert.equal(JSON.stringify(voicePatch(saved, mod.value)), JSON.stringify(voicePatch(saved, brick.value)), "reset: the same PUT body");
  }

  // Vox: no exact speed exists (its draft has no dev) → never « Custom », the pace edit is the plain one.
  const voxLike: VoiceModuleDraft = { engineId: null, language: "fr", voiceId: "liat", preset: null, pace: 3, scales: { warmth: 4, emotion: 2 } };
  assert.doesNotMatch(html(props({ value: voxLike })), /data-vm-pace-custom/);
  assert.deepEqual(editPace(voxLike, 1), [{ ...voxLike, pace: 1 }, { kind: "pace" }], "vox: unchanged edit");
  assert.deepEqual(resetPace(voxLike), [{ ...voxLike, pace: null }, { kind: "paceReset" }]);
}

console.log("voice-module-style: all passed");
