// The two surfaces moved onto the ONE voice module in the follow-up PR, over reception's data
// (components/voice-module-adapters/outbound-agent.ts, wow-preview.ts):
//   1. capabilities = TODAY's VoiceBrick gating on each surface, exactly:
//        outbound editor: VoiceBrick { isAdmin, asUserId, primaryLanguage, liveTestLink only for a saved agent }, no
//          showPace → reception's rules with pace off, the test card only for a saved agent (agentId);
//        « wow » preview: VoiceBrick { isAdmin={false} } → an owner's view, no pace, no test card;
//   2. the SAVE PATH is byte-identical, per edit kind: the module's handler (receptionModuleEdit, what
//      ReceptionVoiceModule calls) gives the SAME next ClientVoice as VoiceBrick's apply() (mergeClientVoice) and so:
//        outbound: the SAME agents-workspace body, withVoiceConfig(draft, LEGACY_OUTBOUND_VOICE_FIELDS,
//          voicePatch(voiceBase, voice)), byte for byte;
//        wow: the SAME local state (setVoiceSettings(next); no save on that page);
//   3. the outbound test card: createReceptionStartTest gets { agentId } (the token body is pinned in
//      voice-module-test-card.test.ts), a new agent has none.
//   Presence: a mutant gating (pace opened on outbound / an admin field to a preview viewer) and a mutant mapping → RED.
// Mock data only. Run with:  npx tsx scripts/tests/voice-module-adapters-surfaces.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { VoiceModuleDraft, VoiceModuleEdit } from "../../components/voice-module/types";
import { receptionCapabilities, receptionDraft, RECEPTION_SURFACE } from "../../components/voice-module-adapters/reception";
import { outboundAgentCapabilities, outboundAgentSurface } from "../../components/voice-module-adapters/outbound-agent";
import { WOW_PREVIEW_IS_ADMIN, WOW_PREVIEW_SURFACE, wowPreviewCapabilities } from "../../components/voice-module-adapters/wow-preview";
import { LEGACY_OUTBOUND_VOICE_FIELDS, withVoiceConfig } from "../../components/bricks/voice/legacy-fields";
import { CLIENT_DEFAULT_VOICE, mergeClientVoice, VOICE_STYLES, type ClientVoice } from "../../components/bricks/voice/voice-client";
import { screenToPatience, voicePatch } from "../../components/bricks/voice/voice-ui";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const BASE: ClientVoice = { ...CLIENT_DEFAULT_VOICE, voiceId: "liat", style: "warm", pace: "normal", keyTerms: ["kératine"], pronunciations: [{ term: "SPA", sayAs: "spa" }] };
/** An outbound agent draft as agents-workspace holds it (mock), legacy voice fields included. */
const AGENT = { id: "agent-example", name: "Relance", agentName: "Sarah", voice: "liat", language: "fr", instructions: "", greeting: "", knowledge: "", knowledgeSources: [], personality: { warmth: 5 }, noiseReductionLevel: 3 };

/** Every module edit the two surfaces can emit, with VoiceBrick's own patch for it (its handler → apply()). */
const d = (over: Partial<VoiceModuleDraft>): VoiceModuleDraft => ({ ...receptionDraft(BASE), ...over });
const dev = (over: NonNullable<VoiceModuleDraft["dev"]>): VoiceModuleDraft => ({ ...receptionDraft(BASE), dev: { ...receptionDraft(BASE).dev, ...over } });
const EDITS: Array<{ name: string; edit: VoiceModuleEdit; draft: VoiceModuleDraft; brick: Record<string, unknown> }> = [
  { name: "voice", edit: { kind: "voice" }, draft: d({ voiceId: "noam" }), brick: { voiceId: "noam" } },
  ...VOICE_STYLES.filter((s) => s !== "warm").map((s) => ({ name: `preset ${s}`, edit: { kind: "preset" } as VoiceModuleEdit, draft: d({ preset: s }), brick: { style: s } })),
  { name: "patience", edit: { kind: "patience" }, draft: d({ patience: 5 }), brick: { patience: screenToPatience(5) } },
  { name: "bargeIn", edit: { kind: "bargeIn" }, draft: d({ bargeIn: !BASE.bargeIn }), brick: { bargeIn: !BASE.bargeIn } },
  { name: "languageLock", edit: { kind: "languageLock" }, draft: d({ languageLock: !BASE.languageLock }), brick: { languageLock: !BASE.languageLock } },
  { name: "noise", edit: { kind: "noise" }, draft: d({ noiseReduction: 9 }), brick: { noiseReduction: 9 } },
  { name: "keyTerms add", edit: { kind: "keyTerms" }, draft: d({ keyTerms: ["kératine", "balayage"] }), brick: { keyTerms: ["kératine", "balayage"] } },
  { name: "keyTerms remove", edit: { kind: "keyTerms" }, draft: d({ keyTerms: [] }), brick: { keyTerms: [] } },
  { name: "pronunciations", edit: { kind: "pronunciations" }, draft: d({ pronunciations: [] }), brick: { pronunciations: [] } },
  { name: "devLimit idleHangupSec", edit: { kind: "devLimit", key: "idleHangupSec" }, draft: dev({ limits: { ...BASE.advanced, idleHangupSec: 40 } as never }), brick: { advanced: { idleHangupSec: 40 } } },
  { name: "devLimit maxDurationMin", edit: { kind: "devLimit", key: "maxDurationMin" }, draft: dev({ limits: { ...BASE.advanced, maxDurationMin: 12 } as never }), brick: { advanced: { maxDurationMin: 12 } } },
  { name: "devLimit minInterruptionMs", edit: { kind: "devLimit", key: "minInterruptionMs" }, draft: dev({ limits: { ...BASE.advanced, minInterruptionMs: 600 } as never }), brick: { advanced: { minInterruptionMs: 600 } } },
  { name: "devSpeed", edit: { kind: "devSpeed" }, draft: dev({ speed: 1.1 }), brick: { advanced: { speed: 1.1 } } },
  { name: "adminLanguageHint", edit: { kind: "adminLanguageHint" }, draft: dev({ languageHint: "he" }), brick: { advanced: { languageHint: "he" } } },
  { name: "adminFillers", edit: { kind: "adminFillers" }, draft: dev({ fillers: BASE.advanced.fillers !== true }), brick: { advanced: { fillers: BASE.advanced.fillers !== true } } },
  { name: "adminSpeakingStyle", edit: { kind: "adminSpeakingStyle" }, draft: dev({ speakingStyle: "calme" }), brick: { advanced: { speakingStyle: "calme" } } },
];

async function main() {
  // Node cannot load CSS (ReceptionVoiceModule imports the reception theme).
  const Module = (await import("node:module")).default as unknown as { _extensions: Record<string, () => void> };
  Module._extensions[".css"] = () => {};
  const { receptionModuleEdit } = await import("../../components/bricks/voice/ReceptionVoiceModule");

  console.log("voice module × the outbound editor and the « wow » preview (reception's data)");

  const saved0 = () => outboundAgentCapabilities({ isAdmin: false, developerMode: false, agentId: "agent-example" }) as unknown as Record<string, unknown>;
  await test("outbound: TODAY's gating — reception's rules, no pace, the test card only for a saved agent", () => {
    for (const isAdmin of [false, true])
      for (const developerMode of [false, true]) {
        const saved = outboundAgentCapabilities({ isAdmin, developerMode, agentId: "agent-example" });
        assert.deepEqual(saved, { ...receptionCapabilities({ isAdmin, developerMode, showPace: true }), pace: false }, `admin=${isAdmin} dev=${developerMode}: reception's minus pace`);
        assert.equal(saved.micTest, true);
        const fresh = outboundAgentCapabilities({ isAdmin, developerMode, agentId: undefined });
        assert.deepEqual(fresh, { ...saved, micTest: false }, "a new agent: no link today → no card");
      }
    assert.deepEqual(outboundAgentSurface("agent-example"), { showPace: false, micTest: true, agentId: "agent-example" });
    assert.deepEqual(outboundAgentSurface(undefined), { showPace: false, micTest: false });
    // Q2 (VP 17/12): the module draws no summary line any more, so no surface needs hostNamesVoice / summaryVoice.
    assert.deepEqual(RECEPTION_SURFACE, { showPace: true, micTest: true }, "reception's own surface: no summary flag (Q2 removed it)");
    assert.ok(!("summaryVoice" in saved0()), "no summaryVoice capability anywhere");
    const mutant = { ...outboundAgentCapabilities({ isAdmin: false, developerMode: false, agentId: "a" }), pace: true };
    assert.ok(!same(mutant, outboundAgentCapabilities({ isAdmin: false, developerMode: false, agentId: "a" })), "mutant: pace opened on outbound → RED");
  });

  await test("wow: TODAY's gating — an owner's view (isAdmin false), no pace, no test card", () => {
    assert.equal(WOW_PREVIEW_IS_ADMIN, false);
    assert.deepEqual(WOW_PREVIEW_SURFACE, { showPace: false, micTest: false });
    for (const developerMode of [false, true]) {
      const c = wowPreviewCapabilities({ developerMode });
      assert.deepEqual(c, { ...receptionCapabilities({ isAdmin: false, developerMode, showPace: false }), micTest: false });
      assert.equal(c.presets || c.admin || c.adminEngine || c.adminFillers || c.adminLanguageHint || c.adminSpeakingStyle, false, "never an admin control");
      assert.equal(c.developer, developerMode, "level 3 = the viewer's developer mode, as VoiceBrick's showLevel3");
    }
    const mutant = { ...wowPreviewCapabilities({ developerMode: false }), adminEngine: true };
    assert.ok(!same(mutant, wowPreviewCapabilities({ developerMode: false })), "mutant: admin fields on the preview → RED");
  });

  await test(`save path, per edit kind (${EDITS.length}): the same next voice; outbound's body and wow's state byte-identical`, () => {
    for (const e of EDITS) {
      const got = receptionModuleEdit(BASE, e.draft, e.edit, {});
      const want = mergeClientVoice(BASE, e.brick);
      assert.ok(got && got.ok && want.ok, `${e.name}: accepted`);
      // wow: onChange = setVoiceSettings → the state IS the next voice.
      assert.equal(JSON.stringify(got.value), JSON.stringify(want.value), `${e.name}: the same ClientVoice (wow's state)`);
      // outbound: agents-workspace's PUT/POST body.
      const body = (v: ClientVoice) => JSON.stringify(withVoiceConfig(AGENT, LEGACY_OUTBOUND_VOICE_FIELDS, voicePatch(BASE, v)));
      assert.equal(body(got.value), body(want.value), `${e.name}: the same outbound body`);
      assert.ok(voicePatch(BASE, got.value) !== null, `${e.name}: something travels (the edit is not a no-op)`);
    }
    // pace / paceReset: the capability is off on both surfaces, so the module never emits them there.
    assert.equal(outboundAgentCapabilities({ isAdmin: true, developerMode: true, agentId: "a" }).pace, false);
    // Presence: a mutant mapping (another voice) gives another body.
    const mutant = mergeClientVoice(BASE, { voiceId: "noa" });
    const real = receptionModuleEdit(BASE, d({ voiceId: "noam" }), { kind: "voice" }, {});
    assert.ok(mutant.ok && real?.ok && JSON.stringify(withVoiceConfig(AGENT, LEGACY_OUTBOUND_VOICE_FIELDS, voicePatch(BASE, mutant.value))) !== JSON.stringify(withVoiceConfig(AGENT, LEGACY_OUTBOUND_VOICE_FIELDS, voicePatch(BASE, real.value))), "mutant mapping → RED");
  });

  await test("the mounts: agent-editor and wow pass their surface; the outbound save path and the Live Test column", () => {
    const editor = read("app/[locale]/dashboard/campaigns/agents/agent-editor.tsx");
    const ws = read("app/[locale]/dashboard/campaigns/agents/agents-workspace.tsx");
    const wow = read("app/[locale]/dashboard-preview/wow/client.tsx");
    const mount = read("components/bricks/voice/ReceptionVoiceModule.tsx");
    assert.doesNotMatch(editor + wow, /VoiceBrick|liveTestLink/, "no VoiceBrick, no link");
    assert.match(editor, /<ReceptionVoiceModule\s+value=\{voice\}\s+onChange=\{onVoiceChange\}\s+isAdmin=\{isAdmin\}\s+asUserId=\{asUserId \?\? null\}\s+primaryLanguage=\{draft\.language\}\s+dirty=\{dirty\}\s+surface=\{outboundAgentSurface\(draft\.id\)\}/);
    assert.match(ws, /withVoiceConfig\(draft, LEGACY_OUTBOUND_VOICE_FIELDS, voicePatch\(voiceBase, voice\)\)/, "the outbound body: unchanged");
    assert.match(ws, /onVoiceChange=\{\(v\) => \{\s+setVoice\(v\);/, "the outbound state: unchanged");
    assert.match(editor, /activeTile !== "voice" && \(\s+<div id="agent-live-test"/, "the Live Test is not rendered on the voice tile");
    assert.equal((editor.match(/<LiveTestPanelLK\b/g) ?? []).length, 1, "the Live Test stays for every other tile");
    assert.match(wow, /<ReceptionVoiceModule value=\{voiceSettings\} onChange=\{setVoiceSettings\} isAdmin=\{WOW_PREVIEW_IS_ADMIN\} surface=\{WOW_PREVIEW_SURFACE\} \/>/);
    assert.match(mount, /createReceptionStartTest\(\{ asUserId: asUserId \?\? undefined, \.\.\.\(agentId \? \{ agentId \} : \{\}\), dirty: voiceDirty \}\)/, "the card's transport gets the agent id");
    // DECLARED (VP 18/12): the spread also declares what the draft test carries (testCarries: voice + pace).
    assert.match(mount, /\{\.\.\.\(surface\.micTest\s*\?\s*(?:\/\/[^\n]*\n\s*)?\{\s*startTest,\s*dirty: agentId \? dirty : voiceDirty,\s*testUsesDraft: !agentId,[\s\S]*?testCarries: RECEPTION_TEST_CARRIES,\s*testAccountAction,?\s*\}\s*:\s*\{\}\)\}/, "no transport where the surface has no test");
  });

  console.log(`voice-module-adapters-surfaces: ${passed} passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
