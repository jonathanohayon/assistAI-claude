// The voice module's style section: each capability off → nothing of it in the markup (with the presence control
// for each absence), every edit kind emitted by the real handlers, reset visibility, Hebrew is right-to-left.
// Mock data only. Run with:  npx tsx scripts/tests/voice-module-style.test.ts

import assert from "node:assert/strict";

import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { Disclosure } from "../../components/voice-module/Disclosure";
import { StyleSection, type StyleSectionProps } from "../../components/voice-module/StyleSection";
import { paceFill, radioKeyTarget } from "../../components/voice-module/style-edits";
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
const DRAFT: VoiceModuleDraft = { voiceId: "v-mock", style: {} };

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
  const base: VoiceModuleDraft = { ...DRAFT, style: { speed: 3, emotion: 1 } };
  const hs = tree(props({ value: base }, calls));

  const chip = find(hs, (h) => h.props["role"] === "radio" && h.props["data-id"] === "dynamic", "dynamic chip");
  (chip.props.onClick as () => void)();
  assert.deepEqual(calls.at(-1), { next: { ...base, sampleStyle: "dynamic" }, edit: { kind: "preset" } });

  const range = find(hs, (h) => h.type === "input" && h.props.type === "range", "pace range");
  (range.props.onChange as (e: unknown) => void)({ currentTarget: { value: "0" } });
  assert.deepEqual(calls.at(-1), { next: { ...base, style: { speed: 0, emotion: 1 } }, edit: { kind: "pace" } });

  const reset = find(hs, (h) => h.props["data-vm-pace-reset"] !== undefined, "reset");
  (reset.props.onClick as () => void)();
  assert.deepEqual(calls.at(-1), { next: { ...base, style: { emotion: 1 } }, edit: { kind: "paceReset" } });

  const warm = find(hs, (h) => h.props["data-stop"] === 4 && String(h.props["aria-label"]).startsWith("Chaleur"), "warmth stop 5");
  (warm.props.onClick as () => void)();
  assert.deepEqual(calls.at(-1), { next: { ...base, style: { speed: 3, emotion: 1, warmth: 4 } }, edit: { kind: "scale", key: "warmth" } });

  const emo = find(hs, (h) => h.props["data-stop"] === 2 && String(h.props["aria-label"]).startsWith("Expressivité"), "emotion default");
  (emo.props.onClick as () => void)();
  assert.deepEqual(calls.at(-1), { next: { ...base, style: { speed: 3, emotion: 2 } }, edit: { kind: "scale", key: "emotion" } });

  // Keyboard on the preset group: arrows select (rAF + focus are the browser's; stubbed here)
  const g = globalThis as unknown as { requestAnimationFrame?: unknown; CSS?: unknown };
  g.requestAnimationFrame = () => 0;
  const group = find(hs, (h) => h.props.role === "radiogroup" && h.props["aria-label"] === "Style", "preset group");
  (group.props.onKeyDown as (e: unknown) => void)({ key: "ArrowRight", preventDefault() {}, currentTarget: {} });
  assert.deepEqual(calls.at(-1)?.next.sampleStyle, "warm", "no preset yet → ArrowRight picks the first");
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
  const withPace = (pace: number | null) => html(props({ value: { ...DRAFT, style: pace === null ? {} : { speed: pace } } }));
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
  const he = html(props({ locale: "he", value: { ...DRAFT, sampleStyle: "warm", style: { speed: 4 } } }));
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

console.log("voice-module-style: all passed");
