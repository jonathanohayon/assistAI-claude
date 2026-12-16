// Reception's voice tile mounts the ONE voice module (components/bricks/voice/ReceptionVoiceModule.tsx, mounted by
// app/[locale]/dashboard/config-form.tsx in place of VoiceBrick):
//   1. the tile renders ONE [data-voice-module] and ONE test card; the page's live-test column is not rendered
//      while the voice tile is open (liveTestColumn), and is for every other tile (presence control);
//   2. gating: an owner (non-admin, developer mode off) sees NO preset chips, NO « Réglages développeur », NO
//      engine row; an admin sees the chips and « Réglages développeur » (presence control);
//   3. editing pace / voice / preset gives the SAME next voice and voicePatch (the PUT body) as VoiceBrick's
//      apply() (mergeClientVoice + voicePatch, directly);
//   4. the mount: no slots, no className on the module, the reception theme imported after the module, the save
//      path (setVoice + setDirty) unchanged.
// Mock data only. Run with:  npx tsx scripts/tests/voice-module-reception-mount.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module from "node:module";
import { join } from "node:path";

import { NextIntlClientProvider } from "next-intl";
import { createElement, type ComponentType, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { liveTestColumn } from "../../app/[locale]/dashboard/config/sections";
import { CLIENT_DEFAULT_VOICE, mergeClientVoice, VOICE_PACES, VOICE_STYLES, type ClientVoice } from "../../components/bricks/voice/voice-client";
import { voicePatch, type ServedVoiceChoice } from "../../components/bricks/voice/voice-ui";
import type { VoiceModuleCapabilities, VoiceModuleDraft, VoiceTestSession } from "../../components/voice-module/types";
import { receptionDraft } from "../../components/voice-module-adapters/reception";
import { voiceSlug } from "../../lib/voice/voice-label";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

// Node cannot load CSS: a no-op loader for .css, and a missing .css (the reception theme, written on another
// branch) resolves to the module's own stylesheet. Then the components, imported after it.
const M = Module as unknown as {
  _extensions: Record<string, () => void>;
  _resolveFilename: (req: string, ...rest: unknown[]) => string;
};
M._extensions[".css"] = () => {};
const resolve = M._resolveFilename;
M._resolveFilename = (req: string, ...rest: unknown[]) => {
  try {
    return resolve(req, ...rest);
  } catch (e) {
    if (req.endsWith(".css")) return join(ROOT, "components/voice-module/voice-module.css");
    throw e;
  }
};
async function main() {
  const { ReceptionVoiceModule, receptionModuleEdit } = await import("../../components/bricks/voice/ReceptionVoiceModule");
  const { VoiceModule } = await import("../../components/voice-module/VoiceModule");

  const messages = JSON.parse(read("messages/fr.json"));
  const BASE: ClientVoice = { ...CLIENT_DEFAULT_VOICE, voiceId: "liat", style: "warm", pace: "normal" };
  const Intl = NextIntlClientProvider as unknown as ComponentType<{ locale: string; messages: unknown; timeZone?: string; children?: ReactNode }>;
  const noTest = (): Promise<VoiceTestSession> => Promise.reject(new Error("not in a unit"));
  const render = (over: { isAdmin?: boolean; developerMode?: boolean; dirty?: boolean } = {}) =>
    renderToStaticMarkup(
      createElement(
        Intl,
        { locale: "fr", messages, timeZone: "UTC" },
        createElement(ReceptionVoiceModule, {
          value: BASE,
          onChange: () => {},
          isAdmin: over.isAdmin ?? false,
          developerMode: over.developerMode ?? false,
          voiceDirty: over.dirty ?? false,
          startTest: noTest,
        }),
      ),
    );
  const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;

  console.log("reception voice tile × the ONE voice module");

  await test("ONE [data-voice-module] and ONE test card on the tile; the page column is off only for the voice tile", () => {
    const html = render();
    assert.equal(count(html, /data-voice-module(?=[\s>=])/g), 1, "one module");
    assert.equal(count(html, /data-vm-test=/g), 1, "one test card (the module's)");
    assert.equal(count(html, /data-voice-test-column/g), 1, "the card sits in the module's test column");
    // The page's LiveTestPanelLK is what liveTestColumn's `panel` gates; the grid (shown / beside) never moves.
    assert.deepEqual(liveTestColumn("agent", "voice"), { shown: true, beside: true, panel: false, span: true }, "voice open: the grid stays, no page panel");
    assert.deepEqual(liveTestColumn(undefined, "voice"), { shown: true, beside: true, panel: false, span: true });
    // Presence control: every other tile, and no tile, keeps the panel.
    for (const tile of [null, "persona", "business", "tools", "channels", "notifs", "prompt"])
      assert.deepEqual(liveTestColumn("agent", tile), { shown: true, beside: true, panel: true, span: false }, `${tile}: the panel stays`);
    assert.deepEqual(liveTestColumn("reception", null), { shown: true, beside: false, panel: true, span: false }, "reception (no tile): the panel, not beside");
    assert.deepEqual(liveTestColumn("sales", null), { shown: false, beside: false, panel: true, span: false });
  });

  await test("owner: no preset chips, no « Réglages développeur », no engine row; admin: chips + developer (presence)", () => {
    const owner = render();
    assert.doesNotMatch(owner, /data-vm-presets/, "owner: no preset chips");
    assert.doesNotMatch(owner, /data-vm-disclosure="developer"/, "owner: no developer disclosure");
    assert.doesNotMatch(owner, /Réglages développeur/);
    assert.doesNotMatch(owner, /data-voice-row="engine"/, "owner: no engine row");
    assert.match(owner, /data-voice-id="/, "presence: the owner's cards render");
    const admin = render({ isAdmin: true });
    assert.match(admin, /data-vm-presets/, "admin: the preset chips");
    assert.match(admin, /data-vm-admin-badge/, "admin: the chips carry the ADMIN badge");
    assert.match(admin, /data-vm-disclosure="developer"/, "admin: « Réglages développeur »");
    assert.match(admin, /Réglages développeur/);
    const dev = render({ developerMode: true });
    assert.match(dev, /data-vm-disclosure="developer"/, "owner in developer mode: « Réglages développeur »");
    assert.doesNotMatch(dev, /data-vm-presets/, "developer mode never opens the presets");
    // Reception keeps its engine inside the admin's developer fields (engineRow off for everyone): the sensor
    // for the engine row is proven on the module itself, with the row's capability on.
    const cap: VoiceModuleCapabilities = { engineRow: true, languageRow: false, presets: true, pace: true, fineScales: [], moreSettings: true, developer: true, admin: true, micTest: false };
    const draft: VoiceModuleDraft = { ...receptionDraft(BASE), engineId: "std" };
    const withRow = renderToStaticMarkup(createElement(VoiceModule, { locale: "fr", capabilities: cap, voices: [], engines: [{ id: "std", label: "Standard" }], value: draft, onChange: () => {} }));
    assert.match(withRow, /data-voice-row="engine"/, "presence: the sensor sees an engine row when one renders");
    assert.doesNotMatch(render({ isAdmin: true }), /data-voice-row="engine"/, "reception admin: still no engine ROW (engineRow off, as today)");
  });

  await test("unsaved changes (#765): the voice tile tests the DRAFT, the card says so as on vox (presence: absent when clean)", () => {
    const dirty = render({ dirty: true });
    assert.match(dirty, /data-vm-test-honest="draft"[^>]*>Vous testez vos réglages actuels, pas encore enregistrés\./);
    assert.doesNotMatch(dirty, /data-vm-test-honest="saved"/, "no « saved settings » line any more on the voice tile");
    assert.doesNotMatch(render(), /data-vm-test-honest/);
  });

  await test("outbound agent (agentId): its test runs the SAVED agent → the card's « save first » line when the editor is dirty", async () => {
    const { outboundAgentSurface } = await import("../../components/voice-module-adapters/outbound-agent");
    const agent = (over: { dirty?: boolean; voiceDirty?: boolean }) =>
      renderToStaticMarkup(
        createElement(
          Intl,
          { locale: "fr", messages, timeZone: "UTC" },
          createElement(ReceptionVoiceModule, { value: BASE, onChange: () => {}, isAdmin: false, developerMode: false, startTest: noTest, surface: outboundAgentSurface("agent-1"), ...over }),
        ),
      );
    const dirty = agent({ dirty: true });
    assert.match(dirty, /data-vm-test-honest="saved"/);
    assert.ok(dirty.includes(messages.LiveTest.saveFirst.replace(/'/g, "&#x27;")), "LiveTest.saveFirst, inside the card");
    assert.doesNotMatch(dirty, /data-vm-test-honest="draft"/, "never the draft line: an agent's test never carries a profile");
    assert.doesNotMatch(agent({ voiceDirty: true }), /data-vm-test-honest/, "voiceDirty alone does not drive the agent's card");
    assert.doesNotMatch(agent({}), /data-vm-test-honest/, "clean: no line");
    assert.doesNotMatch(dirty, /data-reception-save-first/, "no site line outside the module");
  });

  await test("pace / voice / preset: the SAME next voice and voicePatch (the PUT body) as VoiceBrick's apply()", () => {
    const same = (edit: Parameters<typeof receptionModuleEdit>[2], draft: VoiceModuleDraft, patch: Record<string, unknown>, ctx = {}) => {
      const got = receptionModuleEdit(BASE, draft, edit, ctx);
      const want = mergeClientVoice(BASE, patch);
      assert.ok(got && got.ok && want.ok, `${edit.kind}: accepted`);
      assert.equal(JSON.stringify(got.value), JSON.stringify(want.value), `${edit.kind}: the same ClientVoice`);
      assert.equal(JSON.stringify(voicePatch(BASE, got.value)), JSON.stringify(voicePatch(BASE, want.value)), `${edit.kind}: the same voicePatch`);
      return voicePatch(BASE, got.value);
    };
    VOICE_PACES.forEach((pace, i) => same({ kind: "pace" }, { ...receptionDraft(BASE), pace: i }, { pace }));
    assert.deepEqual(same({ kind: "pace" }, { ...receptionDraft(BASE), pace: 4 }, { pace: VOICE_PACES[4] }), { pace: VOICE_PACES[4] }, "only the pace travels");
    for (const s of VOICE_STYLES) same({ kind: "preset" }, { ...receptionDraft(BASE), preset: s }, { style: s });
    assert.deepEqual(same({ kind: "voice" }, { ...receptionDraft(BASE), voiceId: "noa" }, { voiceId: "noa" }), { voiceId: "noa" }, "the slug list: the voice travels");
    // Choice mode: a pick sends the slug; re-picking the served voice sends the voice AS SERVED.
    const CHOICE: ServedVoiceChoice = {
      current: "voice-101",
      options: [
        { id: "voice-101", gender: "f", recommended: true },
        { id: "voice-102", gender: "m", recommended: true },
      ],
    } as ServedVoiceChoice;
    same({ kind: "voice" }, { ...receptionDraft(BASE, CHOICE), voiceId: voiceSlug("voice-102") }, { voiceId: voiceSlug("voice-102") }, { choice: CHOICE, servedVoiceId: "liat" });
    same({ kind: "voice" }, { ...receptionDraft(BASE, CHOICE), voiceId: voiceSlug("voice-101") }, { voiceId: "liat" }, { choice: CHOICE, servedVoiceId: "liat" });
    // An edit with no reception control: nothing changes, nothing dirty.
    assert.equal(receptionModuleEdit(BASE, receptionDraft(BASE), { kind: "engine" }, {}), null, "engine: no reception control → null");
    // Presence control: a mutant mapping (pace i → i+1) differs from the brick's.
    const mutant = mergeClientVoice(BASE, { pace: VOICE_PACES[1] });
    const real = receptionModuleEdit(BASE, { ...receptionDraft(BASE), pace: 0 }, { kind: "pace" }, {});
    assert.ok(mutant.ok && real && real.ok && JSON.stringify(mutant.value) !== JSON.stringify(real.value), "mutant mapping → RED");
  });

  await test("the mount: config-form → ReceptionVoiceModule → VoiceModule, no slots, no className, theme after the module", () => {
    const form = read("app/[locale]/dashboard/config-form.tsx");
    const mount = read("components/bricks/voice/ReceptionVoiceModule.tsx");
    assert.doesNotMatch(form, /VoiceBrick|liveTestLink/, "config-form no longer mounts VoiceBrick nor its link");
    assert.equal(count(form, /<ReceptionVoiceModule\b/g), 1, "one mount");
    assert.match(form, /\{activeTile === "voice" && \([\s\S]{0,400}<ReceptionVoiceModule\s+value=\{voice\}\s+onChange=\{\(next\) => \{\s+setVoice\(next\);\s+setDirty\(true\);\s+\}\}/, "the same save path: setVoice + setDirty");
    assert.match(form, /withVoiceConfig\(agentFields, \[\], voicePatch\(voiceBase, voice\)\)/, "the PUT body: unchanged");
    assert.match(form, /liveTestColumn\(section, activeTile\)/, "the page column follows the open tile");
    assert.equal(count(form, /<LiveTestPanelLK\b/g), 1, "the page column itself stays (other tiles, reception)");
    const tag = mount.slice(mount.indexOf("<VoiceModule"), mount.indexOf("/>", mount.indexOf("<VoiceModule")));
    assert.doesNotMatch(tag, /slots=|className=/, "no slots, no className on the module");
    const a = mount.indexOf('from "@/components/voice-module/VoiceModule"');
    const b = mount.indexOf('import "./voice-module-theme.reception.css"');
    assert.ok(a > 0 && b > a, "the reception theme is imported after the module (CSS order)");
  });

  await test("a tile open writes NO inner scroll: the test boxes scroll only when a NEW line arrives (suite 91)", () => {
    const card = read("components/voice-module/TestCard.tsx");
    const effect = card.slice(card.indexOf("const shown = useRef(count);"), card.indexOf("}, [count]);"));
    assert.match(effect, /const grew = transcriptFollows\(shown\.current, count\);/, "TestCard: a new line = the count grew since the last render");
    assert.match(card, /export function transcriptFollows\(shown: number, count: number\): boolean \{\s*return count > shown;\s*\}/, "transcriptFollows = the count grew (voice-module-scroll-writers.test.ts runs it)");
    assert.match(effect, /if \(grew && el\) el\.scrollTop = el\.scrollHeight;/, "TestCard: the write only on a new line (never on mount)");
    assert.equal((card.match(/scrollTop\s*=/g) ?? []).length, 1, "TestCard: one scrollTop writer, the guarded one");
    const panel = read("components/LiveTestPanelLK.tsx");
    assert.match(panel, /if \(el && transcript\.length > 0\) el\.scrollTop = el\.scrollHeight;/, "LiveTestPanelLK: nothing on (re)mount, an empty transcript");
    assert.equal((panel.match(/scrollTop\s*=/g) ?? []).length, 1);
    // The cards never scroll on their own: focus moves only inside the key handler (an arrow key). Q2: ONE scroll
    // write in VoiceCards, the « Voir les N voix » click's (the selected card into view, a user action; the
    // scroll-writers unit classifies it as inside a user handler).
    const cardsSrc = read("components/voice-module/VoiceCards.tsx").replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, "");
    assert.equal((cardsSrc.match(/scrollIntoView\(/g) ?? []).length, 1, "VoiceCards: one scrollIntoView");
    assert.match(cardsSrc, /onShowAll=\{\(next, from\) => \{[^]*?if \(!next \|\| !selected \|\| !from\) return;[^]*?scrollIntoView\(\{ block: "nearest" \}\)/, "VoiceCards: the scroll is the expand click's, never on mount");
    assert.doesNotMatch(cardsSrc, /scrollTo\(|scrollTop\s*=/, "VoiceCards: no other scroll write");
    for (const f of ["radio-keys.ts", "VoiceModule.tsx", "StyleSection.tsx", "PaceSlider.tsx", "PresetChips.tsx", "Disclosure.tsx"]) {
      const src = read(`components/voice-module/${f}`);
      assert.doesNotMatch(src, /scrollIntoView|scrollTo\(|scrollTop\s*=/, `${f}: no scroll write`);
    }
  });

  await test("the mic button's focus sign: the app's ring + band, the ring outside the halo, >= 3:1 on the card", () => {
    const card = read("components/voice-module/TestCard.tsx");
    const tag = card.slice(card.indexOf("data-vm-test-button"), card.indexOf(">", card.indexOf("className={`inline-flex h-24 w-24")));
    assert.match(tag, /\$\{FOCUS\}/, "FOCUS = focus-visible:focus-ring (the app's ring + white band)");
    assert.doesNotMatch(tag, /focus-visible:outline-/, "no own outline that skips the band");
    const halo = Number(/\bring-(\d+)\b/.exec(tag)?.[1]);
    const band = Number(/\[--focus-band-width:(\d+)px\]/.exec(tag)?.[1]);
    assert.ok(halo > 0 && band > halo, `the ring is drawn past the ${halo}px halo (band ${band}px)`);
    const theme = read("components/bricks/voice/voice-module-theme.reception.css");
    const tok = (k: string) => new RegExp(`--${k}:\\s*(#[0-9a-f]{6})`, "i").exec(theme)?.[1] ?? "";
    const lum = (hex: string) => {
      const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const ratio = (a: string, b: string) => {
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
      return (x + 0.05) / (y + 0.05);
    };
    const ring = tok("vm-ring"), surface = tok("vm-surface");
    assert.ok(ring && surface, "reception's ring + surface tokens");
    assert.ok(ratio(ring, surface) >= 3, `reception: ring ${ring} on the card ${surface}: ${ratio(ring, surface).toFixed(2)}:1`);
    // Presence: the old placement (outline-offset 2 over the 40% halo) is the < 3:1 case suite 90 reported.
    const haloOnSurface = "#" + [1, 3, 5].map((i) => Math.round(0.4 * parseInt(ring.slice(i, i + 2), 16) + 0.6 * parseInt(surface.slice(i, i + 2), 16)).toString(16).padStart(2, "0")).join("");
    assert.ok(band <= halo || ratio(ring, haloOnSurface) < ratio(ring, surface), "presence: the halo lowers the ring's contrast");
  });

  console.log(`\n${passed} passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
