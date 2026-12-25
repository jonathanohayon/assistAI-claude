// The agent page's one save button (walk-through 25/12, point 22): one half saved and the other refused is ONE message
// that names both, never « enregistrés » beside « n'a pas abouti ».   npx tsx scripts/tests/vox-save-answer.test.ts
import assert from "node:assert/strict";

import en from "../../messages/vox/en.json";
import fr from "../../messages/vox/fr.json";
import { barAnswer, saveAnswer, type AgentAnswer, type SavePart } from "../../components/vox/save-answer";
import type { VoiceAnswer } from "../../components/vox/voice-dirty";

const SAVED = { kind: "saved" } as const;
const agentNo = (refused: string): AgentAnswer => ({ kind: "refused", refused });
const voiceNo = (key: string | null, o: Partial<{ general: boolean; signedOut: boolean }> = {}): VoiceAnswer => ({ kind: "refused", key, general: false, signedOut: false, ...o });
const FAILED = voiceNo("account.voiceStyle.errors.failed", { general: true });
const OUT = voiceNo("account.settings.timeZone.errors.signed_out", { signedOut: true });
const at = (o: unknown, k: string) => k.split(".").reduce<unknown>((x, p) => (x as Record<string, unknown>)[p], o) as string;
const say = (m: typeof fr | typeof en, parts: SavePart[]) =>
  parts
    .map((p) => at(m.Vox, "half" in p ? `account.agent.halves.${p.half}` : "retry" in p ? "account.agent.halves.retry" : "voice" in p ? p.voice : `account.agent.refused.${p.agent}`))
    .join(" ")
    .replace(/\u00a0/g, " ");
const both = (a: AgentAnswer, v: VoiceAnswer) => {
  const r = saveAnswer(a, v);
  assert.ok(r);
  return { fr: say(fr, r), en: say(en, r) };
};

// Each half alone, or both saved: today's own sentences.
assert.equal(saveAnswer(SAVED, SAVED), null);
assert.equal(saveAnswer(SAVED, null), null);
assert.equal(saveAnswer(null, FAILED), null);
assert.equal(saveAnswer(agentNo("generic"), null), null);

// The approved words. No reason of its own: « not saved » is not said twice.
assert.deepEqual(both(SAVED, FAILED), { fr: "« Réglages » : enregistrés. « Voix et style » : pas enregistré. Réessayez dans un instant.", en: '"Settings": saved. "Voice and style": not saved. Try again in a moment.' });
assert.deepEqual(both(agentNo("generic"), SAVED), { fr: "« Voix et style » : enregistré. « Réglages » : pas enregistrés. Réessayez dans un instant.", en: '"Voice and style": saved. "Settings": not saved. Try again in a moment.' });
// A specific reason stays whole.
assert.ok(both(SAVED, voiceNo("account.voiceStyle.errors.stale")).fr.endsWith(`pas enregistré. ${fr.Vox.account.voiceStyle.errors.stale}`));
assert.ok(both(agentNo("name"), SAVED).fr.endsWith(`pas enregistrés. ${fr.Vox.account.agent.refused.name}`));
assert.equal(both(SAVED, voiceNo(null)).fr, "« Réglages » : enregistrés. « Voix et style » : pas enregistré.", "the reason is on the refused control");
// Both refused: one message, never « saved », the same reason once.
for (const [a, v] of [[agentNo("generic"), FAILED], [agentNo("signed_out"), OUT], [agentNo("name"), FAILED]] as const) {
  const m = both(a, v);
  assert.doesNotMatch(m.fr, /: enregistré/);
  assert.doesNotMatch(m.en, /: saved/);
}
assert.equal(both(agentNo("generic"), FAILED).fr, "« Réglages » : pas enregistrés. « Voix et style » : pas enregistré. Réessayez dans un instant.");
assert.equal(both(agentNo("signed_out"), OUT).fr.split("expiré").length, 2, "the session, once");
// Two different reasons: each right after its own half.
assert.equal(both(agentNo("name"), FAILED).fr, `« Réglages » : pas enregistrés. ${fr.Vox.account.agent.refused.name} « Voix et style » : pas enregistré. Réessayez dans un instant.`);
assert.equal(both(agentNo("generic"), voiceNo("account.voiceStyle.errors.invalid")).fr, `« Réglages » : pas enregistrés. Réessayez dans un instant. « Voix et style » : pas enregistré. ${fr.Vox.account.voiceStyle.errors.invalid}`);
// The session ended between the two: what was saved, then the way back in.
assert.equal(both(SAVED, OUT).fr, `« Réglages » : enregistrés. « Voix et style » : pas enregistré. ${fr.Vox.account.settings.timeZone.errors.signed_out}`);
assert.deepEqual(saveAnswer(SAVED, OUT)?.at(-1), { voice: "account.settings.timeZone.errors.signed_out", signedOut: true }, "with its link");

// What the bar says after a press.
{
  const A = {}, B = {}, both = { agent: true, voice: true };
  const now = (o: Partial<Parameters<typeof barAnswer>[0]>) => barAnswer({ saving: false, awaited: null, press: both, agent: SAVED, voice: { section: A, saves: 0, answer: null }, ...o });
  // Quiet until the report that carries the answer is in.
  assert.equal(now({ saving: true }).quiet, true);
  assert.deepEqual([now({ awaited: { section: A, saves: 1 } }).quiet, now({ awaited: { section: A, saves: 1 } }).voiceSpeaks], [true, false]);
  assert.equal(now({ awaited: { section: A, saves: 1 }, voice: { section: A, saves: 1, answer: FAILED } }).joint?.length, 3);
  // The section left, or left and came back counting from 0 (its block failed to load once): never quiet for ever.
  assert.equal(now({ awaited: { section: A, saves: 3 }, voice: null }).quiet, false, "the section left");
  const back = now({ awaited: { section: A, saves: 3 }, voice: { section: B, saves: 0, answer: null } });
  assert.deepEqual([back.quiet, back.agent, back.voiceSpeaks], [false, SAVED, true], "drawn again: its answers are said");
  assert.equal(now({ awaited: { section: B, saves: 1 }, voice: { section: B, saves: 0, answer: null } }).quiet, true, "and its own saves are waited for");
  // Only the halves this press sent: an older refusal is not said again.
  const stale = voiceNo("account.voiceStyle.errors.stale"), voice = { section: A, saves: 1, answer: stale };
  const settings = now({ press: { agent: true, voice: false }, voice });
  assert.deepEqual([settings.agent, settings.joint, settings.voiceSpeaks], [SAVED, null, false], "settings alone: nothing about the voice");
  const alone = now({ press: { agent: false, voice: true }, voice });
  assert.deepEqual([alone.agent, alone.joint, alone.voiceSpeaks], [null, null, true], "the voice alone: nothing about the settings");
}
console.log("vox-save-answer: all passed");
