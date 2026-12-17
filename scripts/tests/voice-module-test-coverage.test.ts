// VP 18/12: the test card's honest line when the test runs the DRAFT. « Vous testez vos réglages actuels » is only
// true when every edited control is one the test carries (reception: voice + pace; vox: voice, language, engine,
// pace, style). Per case (all / some / none) on BOTH adapters' carried sets, rendered through TestCardView, with
// VP's wording verbatim in fr / en / he; then the module's own computation from value vs saved.
import assert from "node:assert/strict";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { TestCardView } from "../../components/voice-module/TestCard";
import { editedControls, shownCarries, testCoverage, type TestCarry } from "../../components/voice-module/test-coverage";
import type { VoiceModuleCapabilities, VoiceModuleDraft } from "../../components/voice-module/types";
import { VOX_TEST_CARRIES } from "../../components/voice-module-adapters/vox-more";

const RECEPTION: readonly TestCarry[] = ["voice", "pace"];
const IDLE = { phase: "idle", lines: [], failure: null, remainingMs: null, start: () => {}, stop: () => {}, canMute: false, muted: false, toggleMute: () => {} } as const;
const card = (locale: "fr" | "en" | "he", coverage: "all" | "some" | "none", carried: readonly TestCarry[]) =>
  renderToStaticMarkup(createElement(TestCardView, { locale, testUsesDraft: true, dirty: true, testCoverage: coverage, testCarried: carried, model: IDLE as never }));
const line = (html: string) => (/data-vm-test-honest="draft"[^>]*>([^<]*)</.exec(html)?.[1] ?? "").replace(/&#x27;/g, "'");

const ALL = { fr: "Vous testez vos réglages actuels, pas encore enregistrés.", en: "You're testing your current settings, not saved yet.", he: "אתם בודקים את ההגדרות הנוכחיות שלכם, שעדיין לא נשמרו." };
// VP's verbatim (reception's carried set: voice + pace).
const SOME_RECEPTION = {
  fr: "Le test utilise la voix et le rythme affichés. Enregistrez pour tester vos autres changements.",
  en: "The test uses the voice and pace shown. Save to test your other changes.",
  he: "הבדיקה משתמשת בקול ובקצב המוצגים. שמרו כדי לבדוק את שאר השינויים.",
};
const NONE = { fr: "Enregistrez pour tester ces changements.", en: "Save to test these changes.", he: "שמרו כדי לבדוק את השינויים האלה." };
// The SAME template over vox's carried set (voice, language, pace, style shown; engine only with the engine row).
const SOME_VOX = {
  fr: "Le test utilise la voix, la langue, le rythme et le style affichés. Enregistrez pour tester vos autres changements.",
  en: "The test uses the voice, language, pace and style shown. Save to test your other changes.",
  he: "הבדיקה משתמשת בקול, בשפה, בקצב ובסגנון המוצגים. שמרו כדי לבדוק את שאר השינויים.",
};

for (const l of ["fr", "en", "he"] as const) {
  assert.equal(line(card(l, "all", RECEPTION)), ALL[l], `${l}: all carried → today's sentence`);
  assert.equal(line(card(l, "some", RECEPTION)), SOME_RECEPTION[l], `${l}: reception, some not carried → VP's verbatim`);
  assert.equal(line(card(l, "none", RECEPTION)), NONE[l], `${l}: only non-carried → VP's verbatim`);
  assert.equal(line(card(l, "some", ["voice", "language", "pace", "style"])), SOME_VOX[l], `${l}: vox's carried set, same template`);
}

// The rule: from the edited controls and the carried set.
const BASE_CAP: VoiceModuleCapabilities = { engineRow: false, languageRow: true, presets: false, pace: true, fineScales: ["warmth"], moreSettings: true, developer: true, admin: false, micTest: true, patience: true, bargeIn: true, languageLock: true, noise: true, keyTerms: true, pronunciations: true, devLimits: true, devSpeed: true };
const SAVED: VoiceModuleDraft = { engineId: null, language: "fr", voiceId: "liat", preset: null, pace: 2, scales: { warmth: 2 }, patience: 3, bargeIn: true, languageLock: false, noiseReduction: 8, keyTerms: [], pronunciations: [], dev: { limits: { minInterruptionMs: 400, idleHangupSec: 30, maxDurationMin: 15 }, speed: null } };
const cov = (over: Partial<VoiceModuleDraft>, carries: readonly TestCarry[]) => testCoverage(editedControls({ ...SAVED, ...over }, SAVED, BASE_CAP), carries);
for (const [who, carries] of [["reception", RECEPTION], ["vox", VOX_TEST_CARRIES]] as const) {
  assert.equal(cov({}, carries), "all", `${who}: nothing edited → all (no extra sentence)`);
  assert.equal(cov({ voiceId: "noam" }, carries), "all", `${who}: the voice → all`);
  assert.equal(cov({ pace: 4 }, carries), "all", `${who}: the pace → all`);
  assert.equal(cov({ voiceId: "noam", patience: 1 }, carries), "some", `${who}: voice + patience → some`);
  assert.equal(cov({ patience: 1 }, carries), "none", `${who}: patience only → none`);
  assert.equal(cov({ keyTerms: ["Prestige"] }, carries), "none", `${who}: key terms only → none`);
  assert.equal(cov({ dev: { limits: { minInterruptionMs: 400, idleHangupSec: 60, maxDurationMin: 15 }, speed: null } }, carries), "none", `${who}: a limit only → none`);
}
// Where the two adapters differ: the language and the style are carried by vox's test, not reception's.
assert.equal(cov({ language: "en" }, RECEPTION), "none", "reception: a language change isn't carried");
assert.equal(cov({ language: "en" }, VOX_TEST_CARRIES), "all", "vox: a language change is carried");
assert.equal(cov({ scales: { warmth: 4 } }, RECEPTION), "none", "reception: a style scale isn't carried");
assert.equal(cov({ scales: { warmth: 4 } }, VOX_TEST_CARRIES), "all", "vox: a style scale is carried");
// No carried set given (a site that didn't declare it) → today's sentence, never a guess.
assert.equal(testCoverage(new Set(["patience"]), undefined), "all");
// The nouns the « some » sentence names: the carried categories this screen SHOWS.
assert.deepEqual(shownCarries(VOX_TEST_CARRIES, BASE_CAP), ["voice", "language", "pace", "style"], "vox without the engine row: no « moteur »");
assert.deepEqual(shownCarries(VOX_TEST_CARRIES, { ...BASE_CAP, engineRow: true }), ["voice", "language", "engine", "pace", "style"]);
assert.deepEqual(shownCarries(RECEPTION, BASE_CAP), ["voice", "pace"]);
// Presence: today's single sentence would be FALSE in the « some » / « none » cases.
assert.notEqual(line(card("fr", "some", RECEPTION)), ALL.fr);
assert.notEqual(line(card("fr", "none", RECEPTION)), ALL.fr);
console.log("voice-module-test-coverage: all / some / none × fr / en / he on both carried sets (VP's verbatim), the rule from value vs saved on both adapters");
