// « Ton » in the ONE voice module, and vox's use of it:
//   - closed by the server (no `tones` in the view): no word of it on the page, nothing in a save, the scales as before;
//   - open: the offered tones in the page's order, the two scales gone, the closed line says the tone;
//   - a tone chosen by hand (« Par défaut » included) goes with both scales emptied and never the speed; any other
//     save mentions neither the tone nor the scales; back to the saved tone = nothing to save;
//   - an older warmth / expressiveness setting reads « Réglage personnalisé », no card selected, until a choice;
//   - a refusal shows on the cards only when that save carried a tone; the lend-voice role says why there is no choice.
// Mock data only. Run with:  npx tsx scripts/tests/voice-module-tone.test.ts
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { StyleSection } from "../../components/voice-module/StyleSection";
import { TONE_MESSAGES, TONE_ORDER } from "../../components/voice-module/tone-messages";
import { planFieldErrors } from "../../components/voice-module/field-errors";
import type { VoiceModuleDraft, VoiceModuleEdit } from "../../components/voice-module/types";
import { micProfileFor, saveVoxVoice, stateDirty, stateForView, voxApply, voxModuleProps, voxSaveBody, type VoiceStyleState } from "../../components/voice-module-adapters/vox";
import { editedControls, testCoverage } from "../../components/voice-module/test-coverage";
import { VOX_TEST_CARRIES } from "../../components/voice-module-adapters/vox-more";
import { TONE_IN_TEST } from "../../components/voice-module-adapters/vox-tone";
import type { VoiceStyleIO } from "../../components/vox/voice-style-client";
import type { BrowserVoiceView } from "../../lib/voice/connector-voice-view";

const FOUR = ["default", "professional", "dynamic", "calm"];
const ctl = (key: string, stop: number) => ({ key, inTest: false, stop, isDefault: stop === 2, fromPreset: false });
const viewOf = (o: { tones?: string[]; tone?: string; warmth?: number } = {}): BrowserVoiceView =>
  ({
    profile: { voiceId: "liat", ...(o.tone ? { tone: o.tone } : {}), style: { speed: 3, ...(o.warmth === undefined ? {} : { warmth: o.warmth }) } },
    engineTag: "tag-1",
    ifMatch: "m1",
    display: { controls: [ctl("speed", 3), ctl("warmth", o.warmth ?? 2), ctl("emotion", 2)], languages: [{ code: "fr", isDefault: true }] },
    byLanguage: {},
    ...(o.tones ? { tones: o.tones } : {}),
  }) as unknown as BrowserVoiceView;
const VIEWER = { admin: false, micTest: true, labels: { autoEngine: "AUTO", language: (c: string) => c } };
const open = (o: Parameters<typeof viewOf>[0]) => stateForView(viewOf(o), "liat", false);
const props = (s: VoiceStyleState, role: "lead" | "voice" = "lead") => voxModuleProps(s, null, {}, VIEWER, role);
const pick = (s: VoiceStyleState, tone: VoiceModuleDraft["tone"]) => voxApply(s, { ...props(s).value, tone }, { kind: "tone" });
const TONE: VoiceModuleEdit = { kind: "tone" };
const html = (s: VoiceStyleState, role: "lead" | "voice" = "lead", locale: "fr" | "en" = "fr", testShown = true) => {
  const p = props(s, role);
  return renderToStaticMarkup(createElement(StyleSection, { locale, capabilities: p.capabilities, value: p.value, saved: p.saved, onChange() {}, testShown })).replaceAll("&#x27;", "'");
};
const cards = (h: string) => [...h.matchAll(/data-id="([a-z]+)"/g)].map((m) => m[1]).filter((id) => (TONE_ORDER as readonly string[]).includes(id));

async function main() {
  // Closed.
  const closed = open({ warmth: 4 });
  assert.equal("tone" in props(closed).capabilities, false);
  assert.equal("tone" in props(closed).value, false);
  assert.deepEqual(props(closed).capabilities.fineScales, ["warmth", "emotion"]);
  assert.doesNotMatch(html(closed), /data-vm-tone|data-vm-disclosure-aside|>Ton</);
  assert.equal(voxSaveBody(pick(closed, "calm"), closed.draft, [TONE]), null, "closed: a tone is never sent");
  console.log("  ✓ closed: the page is what it was");

  // Open.
  const s = open({ tones: ["calm", "default", "dynamic", "professional", "later"], tone: "default" });
  assert.deepEqual(cards(html(s)), FOUR, "the page's order; an unknown tone is not drawn");
  assert.deepEqual(cards(html(open({ tones: ["default", "welcoming", "professional", "dynamic", "calm"], tone: "default" }))), [...TONE_ORDER], "« Chaleureux » appears by itself");
  assert.deepEqual(props(s).capabilities.fineScales, []);
  assert.match(html(s), /data-vm-disclosure-aside[^>]*>Ton : Par défaut</);
  assert.match(html(s, "lead", "en"), /data-vm-disclosure-aside[^>]*>Tone: Default</);
  assert.ok(html(s).indexOf("data-vm-tone") < html(s).indexOf("data-vm-field") || !html(s).includes("data-vm-field"), "first in the section");
  assert.match(html(s), /Pour l'entendre, utilisez <button[^>]*>Tester en direct<\/button>\./);
  assert.match(html(s, "lead", "en"), /To hear it, use <button[^>]*>Test it live<\/button>\./);
  assert.doesNotMatch(html(s, "lead", "fr", false), /data-vm-tone-hear/, "no live test on screen: nothing sends there");
  console.log("  ✓ open: the cards, the closed line, the way to the live test");

  // Saving.
  const calm = pick(s, "calm");
  assert.equal(stateDirty(s), false);
  assert.equal(stateDirty(calm), true);
  assert.match(html(calm), />Ton : Posé</);
  assert.deepEqual(voxSaveBody(calm, calm.draft, [TONE])!.profile, { tone: "calm", style: { warmth: null, emotion: null } });
  const welcoming = pick(open({ tones: ["default", "welcoming"], tone: "default" }), "warm");
  assert.equal((voxSaveBody(welcoming, welcoming.draft, [TONE])!.profile as { tone?: string }).tone, "welcoming");
  const faster = voxApply(calm, { ...props(calm).value, pace: 4 }, { kind: "pace" });
  assert.deepEqual(voxSaveBody(faster, faster.draft, [TONE, { kind: "pace" }])!.profile, { tone: "calm", style: { speed: 4, warmth: null, emotion: null } }, "with a pace edit: both");
  const paceOnly = voxApply(s, { ...props(s).value, pace: 4 }, { kind: "pace" });
  assert.deepEqual(voxSaveBody(paceOnly, paceOnly.draft, [{ kind: "pace" }])!.profile, { style: { speed: 4 } }, "another save never mentions the tone");
  const back = pick(calm, "default");
  assert.equal(stateDirty(back), false);
  assert.equal(voxSaveBody(back, back.draft, [TONE, TONE]), null, "back to the saved tone: nothing to save");
  assert.equal(voxSaveBody(calm, calm.draft, [TONE], "voice"), null, "lend-voice: never sent");
  assert.equal(TONE_IN_TEST, true);
  assert.deepEqual(micProfileFor(calm), { tone: "calm", style: { warmth: null, emotion: null } }, "the live test plays the tone on screen, not saved yet");
  assert.deepEqual(micProfileFor(s), {}, "nothing chosen: the test mentions no tone");
  const c = props(calm);
  assert.equal(testCoverage(editedControls(c.value, c.saved, c.capabilities), [...VOX_TEST_CARRIES, "tone"]), "all", "so the card has nothing to ask to save first");
  console.log("  ✓ saving: the tone with both scales emptied, the speed untouched, nothing else mentioned");

  // An older setting.
  const old = open({ tones: FOUR, tone: "default", warmth: 4 });
  assert.match(html(old), />Ton : Réglage personnalisé</);
  assert.doesNotMatch(html(old), /aria-checked="true"[^>]*data-id="default"/);
  assert.ok(html(old).includes(TONE_MESSAGES.fr.customNote));
  assert.equal(stateDirty(old), false);
  const cleared = pick(old, "default");
  assert.deepEqual(voxSaveBody(cleared, cleared.draft, [TONE])!.profile, { tone: "default", style: { warmth: null, emotion: null } }, "« Par défaut » chosen clears the scales");
  assert.match(html(open({ tones: FOUR, tone: "no-such-tone" })), />Ton : Par défaut</);
  console.log("  ✓ an older setting is kept and named until a tone is chosen");

  // The scales' own stops can show a tone's (or an old preset's) positions: only what is STORED makes it « personnalisé ».
  const shown = viewOf({ tones: FOUR, tone: "default" });
  for (const c of shown.display.controls) Object.assign(c, { stop: 3, isDefault: false, fromPreset: true });
  assert.match(html(stateForView(shown, "liat", false)), />Ton : Par défaut</);

  // Refusals.
  const io = { saveVoice: async () => ({ status: 400, body: { error: "invalid_profile", fields: ["voice.style"] } }) } as unknown as VoiceStyleIO;
  const fieldsAfter = async (st: VoiceStyleState, edits: VoiceModuleEdit[]) => {
    const out = await saveVoxVoice(st, edits, { io, connectorId: "c1" });
    assert.equal(out?.status?.kind, "error");
    const ids = out!.status!.kind === "error" ? out!.status!.fields : [];
    return planFieldErrors(ids, props(out!), "fr", "x").tone?.text;
  };
  assert.equal(await fieldsAfter(calm, [TONE]), TONE_MESSAGES.fr.refused);
  assert.equal(await fieldsAfter(paceOnly, [{ kind: "pace" }]), undefined, "a save without a tone never blames it");
  assert.ok(html(s, "voice").includes(TONE_MESSAGES.fr.closed.role) && cards(html(s, "voice")).length === 0);
  assert.ok(html(open({ tones: [] })).includes(TONE_MESSAGES.fr.closed.engine));
  console.log("  ✓ a refusal on the cards, and why there is no choice");

  for (const l of ["fr", "en", "he"] as const) for (const id of TONE_ORDER) assert.ok(TONE_MESSAGES[l].names[id] && TONE_MESSAGES[l].lines[id], `${l} ${id}`);
  console.log("voice-module-tone: ok");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
