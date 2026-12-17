// The voice module's « Réglages développeur » fields (components/voice-module/dev-fields/), ported from reception's
// VoiceBrick level 3 as MODULE-OWNED controls:
//   1. each capability off → its control ABSENT from the DOM; on → present (presence control); developer off → none;
//      the admin chunk (React.lazy) renders once resolved (prerender waits for it);
//   2. each control's edit moves ONLY draft.dev (no other key in the onChange diff), with its own kind; the commit
//      rules = VoiceBrick NumberField / SpeedField;
//   3. reception: the capabilities as gated today (developer mode vs admin); receptionApply per field = VoiceBrick's
//      own patch through mergeClientVoice → the next ClientVoice AND the form's voicePatch byte-identical;
//   4. vox: every dev capability false, its draft carries no `dev`, a dev edit never reaches its save body;
//   5. the module's language-hint ids = lib/voice-profile LANGUAGE_HINTS; strings = today's message keys.
// Mock data only. Run with:  npx tsx scripts/tests/voice-module-dev-fields.test.ts
import assert from "node:assert/strict";
import Module from "node:module";
import { createElement } from "react";

import { DEFAULT_VOICE_V2, parseVoiceV2 } from "tamara-voice";

import { commitLimit, commitSpeed, editFillers, editLanguageHint, editLimit, editSpeakingStyle, editSpeed } from "../../components/voice-module/dev-fields/dev-edits";
import { ADMIN_MESSAGES } from "../../components/voice-module/dev-fields/admin-messages";
import { DEV_MESSAGES } from "../../components/voice-module/dev-fields/dev-messages";
import { DEV_LIMIT_KEYS, LANGUAGE_HINT_IDS, type VoiceModuleCapabilities, type VoiceModuleDraft, type VoiceModuleEdit, type VoiceModuleProps } from "../../components/voice-module/types";
import { receptionApply, receptionCapabilities, receptionDraft, receptionModuleProps } from "../../components/voice-module-adapters/reception";
import { voxCapabilities, voxDraft, voxSaveBody, type VoiceStyleState } from "../../components/voice-module-adapters/vox";
import { CLIENT_DEFAULT_VOICE, mergeClientVoice, type ClientVoice } from "../../components/bricks/voice/voice-client";
import { ADVANCED_LIMITS, OUR_ADVANCED_FIELDS, SPEED_LIMITS, voicePatch } from "../../components/bricks/voice/voice-ui";
import { draftFromView } from "../../components/vox/voice-style-draft";
import { LANGUAGE_HINTS } from "../../lib/voice-profile";
import { tenantVoiceProfile, toBrowserView } from "../../lib/voice/connector-voice-view";

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const DEV_KEYS = ["devLimits", "devSpeed", "adminLanguageHint", "adminFillers", "adminSpeakingStyle"] as const;
type DevCap = (typeof DEV_KEYS)[number];
const MARKER: Record<DevCap, RegExp[]> = {
  devLimits: [/data-vm-dev="limits-hint"/, /data-vm-dev-key="minInterruptionMs"/, /data-vm-dev-key="idleHangupSec"/, /data-vm-dev-key="maxDurationMin"/],
  devSpeed: [/data-vm-dev="speed"/],
  adminLanguageHint: [/data-vm-dev="languageHint"/],
  adminFillers: [/data-vm-dev="fillers"/],
  adminSpeakingStyle: [/data-vm-dev="speakingStyle"/],
};

// Mock voice: the full admin voice (all advanced fields served).
const ADMIN_VOICE = {
  ...CLIENT_DEFAULT_VOICE,
  voiceId: "liat",
  style: "warm",
  advanced: { ...CLIENT_DEFAULT_VOICE.advanced, languageHint: "auto", fillers: true, speakingStyle: "Mock style." },
} as ClientVoice;

const BASE_CAPS: VoiceModuleCapabilities = {
  engineRow: false,
  languageRow: false,
  presets: false,
  pace: false,
  fineScales: [],
  moreSettings: false,
  developer: true,
  admin: true,
  micTest: false,
};
const ALL_OFF = Object.fromEntries(DEV_KEYS.map((k) => [k, false])) as Record<DevCap, boolean>;

async function render(caps: VoiceModuleCapabilities, value: VoiceModuleDraft = receptionDraft(ADMIN_VOICE), locale: "fr" | "en" | "he" = "fr"): Promise<string> {
  const { VoiceModule } = await import("../../components/voice-module/VoiceModule");
  const { prerenderToNodeStream } = await import("react-dom/static");
  const props: VoiceModuleProps = { locale, capabilities: caps, voices: [], value, onChange: () => {}, devFields: { limitRanges: ADVANCED_LIMITS, speedRange: SPEED_LIMITS } };
  // prerender WAITS for the lazy admin chunk (renderToStaticMarkup would print its fallback). Q3 (VP item 9): the
  // chunk mounts on the developer disclosure's first open; a server render cannot click, so DisclosurePrimed mounts it
  // (the disclosure stays closed). The click path itself: scripts/tests/voice-module-q3-style.test.ts.
  const { DisclosurePrimed } = await import("../../components/voice-module/Disclosure");
  const { prelude } = await prerenderToNodeStream(createElement(DisclosurePrimed.Provider, { value: true }, createElement(VoiceModule, props)));
  let html = "";
  for await (const c of prelude) html += c.toString();
  return html;
}

const changedKeys = (a: VoiceModuleDraft, b: VoiceModuleDraft) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify((a as never)[k]) !== JSON.stringify((b as never)[k]));

async function main() {
  console.log("voice module × « Réglages développeur » fields");
  // VoiceModule imports its structure sheet (voice-module.css), which Node cannot load: a no-op loader for .css.
  (Module as unknown as { _extensions: Record<string, () => void> })._extensions[".css"] = () => {};

  await test("each capability: off → its control absent, on → present (presence control); developer off → none", async () => {
    const none = await render({ ...BASE_CAPS, ...ALL_OFF });
    assert.match(none, /data-vm-disclosure="developer"/, "presence control: the developer disclosure itself renders");
    assert.doesNotMatch(none, /data-vm-dev/, "all off → no developer field at all");
    for (const k of DEV_KEYS) {
      const on = await render({ ...BASE_CAPS, ...ALL_OFF, [k]: true });
      for (const re of MARKER[k]) assert.match(on, re, `${k} on → present`);
      for (const other of DEV_KEYS.filter((o) => o !== k)) for (const re of MARKER[other]) assert.doesNotMatch(on, re, `${k} alone → ${other} absent`);
      const offOnly = await render({ ...BASE_CAPS, ...Object.fromEntries(DEV_KEYS.map((o) => [o, o !== k])) });
      for (const re of MARKER[k]) assert.doesNotMatch(offOnly, re, `${k} off (others on) → absent`);
    }
    const allOn = { ...BASE_CAPS, ...Object.fromEntries(DEV_KEYS.map((o) => [o, true])) };
    const noDeveloper = await render({ ...allOn, developer: false });
    assert.doesNotMatch(noDeveloper, /data-vm-dev|data-vm-disclosure="developer"/, "developer off → no disclosure, no field, whatever the dev capabilities");
    const full = await render(allOn);
    assert.match(full, /Profil vocal[\s\S]*data-vm-admin-badge/, "the admin chunk: title + admin badge");
    assert.ok(full.indexOf('data-vm-dev="languageHint"') < full.indexOf('data-vm-dev="limits-hint"'), "reception's order: admin fields first, then our limits");
    assert.ok(full.indexOf('data-vm-dev-key="maxDurationMin"') < full.indexOf('data-vm-dev="speed"'), "then the exact speed");
    // No value served (a tenant's draft has no admin fields) → the admin control stays absent even when on.
    const noAdminValue = await render(allOn, { ...receptionDraft(ADMIN_VOICE), dev: { limits: receptionDraft(ADMIN_VOICE).dev!.limits, speed: null } });
    assert.doesNotMatch(noAdminValue, /data-vm-dev-admin/, "no value → no admin field");
    assert.match(noAdminValue, /data-vm-dev="speed"/, "presence control: the speed still renders");
  });

  // Since the follow-up PR the module is the SINGLE source of its developer strings: the VoiceBrick keys they were
  // copied from are gone (scripts/tests/voice-module-strings-single-source.test.ts). The AdminVoiceProfile keys stay
  // (read elsewhere), so the admin words stay pinned equal to them.
  await test("the module's strings: fr / en / he; VoiceBrick copies gone (single source), AdminVoiceProfile copies equal (kept)", async () => {
    for (const l of ["fr", "en", "he"] as const) {
      const msgs = (await import(`../../messages/${l}.json`, { with: { type: "json" } })).default as Record<string, Record<string, unknown>>;
      const vb = msgs.VoiceBrick as Record<string, unknown>;
      const p = msgs.AdminVoiceProfile as Record<string, Record<string, Record<string, string>> & string>;
      const d = DEV_MESSAGES[l];
      const filled = (o: Record<string, string>, keys: readonly string[]) => keys.every((k) => typeof o[k] === "string" && o[k].length > 0);
      assert.ok(d.hint && d.speedFollowsPace, `${l}: hint + speedFollowsPace`);
      assert.ok(filled(d.label, [...DEV_LIMIT_KEYS, "speed"]) && filled(d.hintOf, [...DEV_LIMIT_KEYS, "speed"]) && filled(d.unit, ["ms", "s", "min"]), `${l}: labels, hints, units`);
      for (const k of ["developerHint", "advanced", "advancedHint", "unit", "speedFollowsPace"]) assert.ok(!(k in vb), `${l}: VoiceBrick.${k} gone`);
      // AdminVoiceProfile stays (the voice-profile copy contract reads it): the admin words stay EQUAL to it.
      const a = ADMIN_MESSAGES[l];
      // Q3: the title moved to DEV_MESSAGES (drawn by the admin chunk's fallback too), same words.
      assert.equal(d.adminTitle, p.title);
      assert.equal(a.languageHint, p.fields.languageHint.label);
      assert.deepEqual(a.languageHintOptions, p.options.languageHint);
      assert.equal(a.fillers, p.fields.fillers.label);
      assert.equal(a.on, p.on);
      assert.equal(a.off, p.off);
      assert.equal(a.speakingStyle, p.fields.speakingStyle.label);
    }
    const he = await render({ ...BASE_CAPS, ...Object.fromEntries(DEV_KEYS.map((o) => [o, true])) }, receptionDraft(ADMIN_VOICE), "he");
    assert.match(he, /פרופיל קולי/);
    assert.match(he, /מהירות מדויקת/);
    assert.deepEqual([...LANGUAGE_HINT_IDS], [...LANGUAGE_HINTS], "the module's hint ids = lib/voice-profile LANGUAGE_HINTS");
    assert.deepEqual([...DEV_LIMIT_KEYS], [...OUR_ADVANCED_FIELDS], "the limits = VoiceBrick's OUR_ADVANCED_FIELDS, same order");
  });

  await test("each edit moves ONLY draft.dev, with its own kind; commits = VoiceBrick's NumberField / SpeedField", () => {
    const d = receptionDraft(ADMIN_VOICE);
    const cases: Array<[readonly [VoiceModuleDraft, VoiceModuleEdit], VoiceModuleEdit]> = [
      [editLimit(d, "idleHangupSec", 45), { kind: "devLimit", key: "idleHangupSec" }],
      [editSpeed(d, 1.1), { kind: "devSpeed" }],
      [editLanguageHint(d, "he"), { kind: "adminLanguageHint" }],
      [editFillers(d, false), { kind: "adminFillers" }],
      [editSpeakingStyle(d, "Mock 2."), { kind: "adminSpeakingStyle" }],
    ];
    for (const [[next, edit], kind] of cases) {
      assert.deepEqual(edit, kind);
      assert.deepEqual(changedKeys(d, next), ["dev"], `${kind.kind}: only dev changes`);
    }
    assert.deepEqual(editLimit(d, "idleHangupSec", 45)[0].dev!.limits, { ...d.dev!.limits, idleHangupSec: 45 }, "one limit, the others kept");
    const r = ADVANCED_LIMITS.idleHangupSec;
    assert.equal(commitLimit("", 30, r), null, "empty → nothing");
    assert.equal(commitLimit("abc", 30, r), null, "not a number → nothing");
    assert.equal(commitLimit("33", 30, r), 35, "rounded to the step");
    assert.equal(commitLimit("999", 30, r), 120, "clamped to max");
    assert.equal(commitLimit("1", 30, r), 10, "clamped to min");
    assert.equal(commitLimit("30", 30, r), null, "the stored value → nothing");
    assert.equal(commitSpeed("", null, SPEED_LIMITS), undefined, "empty, no speed → nothing");
    assert.equal(commitSpeed(" ", 1.2, SPEED_LIMITS), null, "empty with a speed → null (follows the pace)");
    assert.equal(commitSpeed("1,1", null, SPEED_LIMITS), 1.1, "a comma reads as a decimal point");
    assert.equal(commitSpeed("1.234", null, SPEED_LIMITS), 1.23, "rounded to 0.01");
    assert.equal(commitSpeed("9", null, SPEED_LIMITS), 4, "clamped");
    assert.equal(commitSpeed("x", null, SPEED_LIMITS), undefined, "not a number → nothing");
    assert.equal(commitSpeed("1.2", 1.2, SPEED_LIMITS), undefined, "the stored value → nothing");
  });

  await test("reception: capabilities as gated today (developer mode → limits + speed; admin → + the profile fields)", () => {
    const tenant = receptionCapabilities({ isAdmin: false, developerMode: false });
    const dev = receptionCapabilities({ isAdmin: false, developerMode: true });
    const admin = receptionCapabilities({ isAdmin: true, developerMode: false });
    const pick = (c: VoiceModuleCapabilities) => Object.fromEntries(DEV_KEYS.map((k) => [k, c[k]]));
    assert.deepEqual(pick(tenant), ALL_OFF, "a tenant: none");
    assert.deepEqual(pick(dev), { ...ALL_OFF, devLimits: true, devSpeed: true }, "developer mode: our limits + speed, never an admin field");
    assert.deepEqual(pick(admin), Object.fromEntries(DEV_KEYS.map((k) => [k, true])), "an admin: all");
    const p = receptionModuleProps({ value: ADMIN_VOICE, isAdmin: true, developerMode: false });
    assert.equal(p.devFields.limitRanges, ADVANCED_LIMITS, "the ranges ARE VoiceBrick's ADVANCED_LIMITS");
    assert.equal(p.devFields.speedRange, SPEED_LIMITS, "the speed clamp IS SPEED_LIMITS");
  });

  await test("reception: receptionApply per field = VoiceBrick's own patch → next ClientVoice + voicePatch byte-identical", () => {
    const d = receptionDraft(ADMIN_VOICE);
    const cases: Array<[readonly [VoiceModuleDraft, VoiceModuleEdit], Record<string, unknown>, Record<string, unknown>]> = [
      [editLimit(d, "minInterruptionMs", 700), { advanced: { minInterruptionMs: 700 } }, { advanced: { minInterruptionMs: 700 } }],
      [editLimit(d, "idleHangupSec", 45), { advanced: { idleHangupSec: 45 } }, { advanced: { idleHangupSec: 45 } }],
      [editLimit(d, "maxDurationMin", 12), { advanced: { maxDurationMin: 12 } }, { advanced: { maxDurationMin: 12 } }],
      [editSpeed(d, 1.1), { advanced: { speed: 1.1 } }, { advanced: { speed: 1.1 } }],
      [editLanguageHint(d, "he"), { advanced: { languageHint: "he" } }, { advanced: { languageHint: "he" } }],
      [editFillers(d, false), { advanced: { fillers: false } }, { advanced: { fillers: false } }],
      [editSpeakingStyle(d, "Mock 2."), { advanced: { speakingStyle: "Mock 2." } }, { advanced: { speakingStyle: "Mock 2." } }],
    ];
    for (const [[next, edit], oldPatch, body] of cases) {
      const mine = receptionApply(ADMIN_VOICE, next, edit);
      const brick = mergeClientVoice(ADMIN_VOICE, oldPatch);
      assert.ok(mine.ok && brick.ok, `${edit.kind}: valid`);
      assert.equal(JSON.stringify(mine.value), JSON.stringify(brick.value), `${edit.kind}: the next ClientVoice is byte-identical`);
      assert.equal(JSON.stringify(voicePatch(ADMIN_VOICE, mine.value)), JSON.stringify(voicePatch(ADMIN_VOICE, brick.value)), `${edit.kind}: the PUT's voice patch is byte-identical`);
      assert.deepEqual(voicePatch(ADMIN_VOICE, mine.value), body, `${edit.kind}: only that field in the body`);
    }
    // Speed back to « follows the pace »: null, as SpeedField sends it.
    const withSpeed = mergeClientVoice(ADMIN_VOICE, { advanced: { speed: 1.2 } });
    assert.ok(withSpeed.ok);
    const cleared = receptionApply(withSpeed.value, editSpeed(receptionDraft(withSpeed.value), null)[0], { kind: "devSpeed" });
    assert.ok(cleared.ok && cleared.value.advanced.speed === null, "an empty speed → null");
    // Presence control: a mutant mapping (another field) differs.
    const mutant = mergeClientVoice(ADMIN_VOICE, { advanced: { idleHangupSec: 45 } });
    const real = receptionApply(ADMIN_VOICE, editLimit(d, "maxDurationMin", 45)[0], { kind: "devLimit", key: "maxDurationMin" });
    assert.ok(mutant.ok && real.ok && JSON.stringify(mutant.value) !== JSON.stringify(real.value), "mutant → RED");
    // A non-dev edit never carries a dev field into the body.
    const voiceEdit = receptionApply(ADMIN_VOICE, { ...d, voiceId: "noa" }, { kind: "voice" });
    assert.ok(voiceEdit.ok);
    assert.deepEqual(voicePatch(ADMIN_VOICE, voiceEdit.value), { voiceId: "noa" }, "a voice edit: only voiceId");
  });

  await test("vox: every dev capability false, no `dev` in its draft, a dev edit never reaches its save body", () => {
    const parsed = parseVoiceV2({ ...DEFAULT_VOICE_V2, engine: "openai" });
    assert.ok(parsed.ok);
    const view = toBrowserView({ profile: tenantVoiceProfile(parsed.value), engine: "openai", model: "mock-model-1", ifMatch: "0000000000000001", display: { controls: [], languages: [] } });
    const state: VoiceStyleState = { view, draft: draftFromView(view, "liat"), status: null };
    for (const admin of [false, true]) {
      const caps = voxCapabilities(state, { admin, micTest: false });
      for (const k of DEV_KEYS) assert.equal(caps[k], false, `vox ${admin ? "admin" : "owner"}: ${k} false`);
    }
    assert.equal("dev" in voxDraft(state), false, "the vox draft carries no dev");
    for (const e of [{ kind: "devLimit", key: "idleHangupSec" }, { kind: "devSpeed" }, { kind: "adminLanguageHint" }, { kind: "adminFillers" }, { kind: "adminSpeakingStyle" }] as VoiceModuleEdit[]) {
      assert.equal(voxSaveBody(state, state.draft, [e]), null, `${e.kind}: nothing sent`);
    }
    const withVoice = { ...state, draft: { ...state.draft, pick: "noam" } };
    const body = voxSaveBody(withVoice, withVoice.draft, [{ kind: "voice" }, { kind: "devSpeed" }]);
    assert.ok(body, "presence control: a voice edit sends a body");
    const text = JSON.stringify(body);
    for (const key of ["speed\"", "minInterruptionMs", "idleHangupSec", "maxDurationMin", "languageHint", "fillers", "speakingStyle", "\"dev\""]) {
      assert.ok(!text.includes(key), `vox save body has no ${key}`);
    }
  });

  console.log(`\nvoice-module-dev-fields: ${passed} passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
