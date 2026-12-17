// Voice brick V8c: the receptionist picker reads the server's voice choice. Since the voice module (follow-up PR,
// VoiceBrick / VoiceAdminFields deleted): the picker is the module's cards fed by components/voice-module-adapters/
// reception.ts, the admin samples block is reception's described admin fields (reception-admin-fields.ts, drawn by
// the module's DescribedFields).
// Mock data only. Run with:  npx tsx scripts/tests/voice-choice-screen.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { choiceVoices, selectedChoice, type ServedVoiceChoice } from "../../components/bricks/voice/voice-ui";
import { tenantVoiceChoice } from "../../lib/voice/choice";
import { DEFAULT_VOICE } from "../../lib/voice/contract";
import { engineSamplePlan } from "../../lib/voice/engine-samples";
import { ANY_MODEL, DEFAULT_ENGINE_LANGUAGES } from "../../lib/engine-languages";
import { defaultEngineSamplePlan } from "../../lib/voice/default-sample-plan";
import { defaultEngineSampleCount } from "../../lib/voice/sample-plans";
import { SAMPLE_TOTALS, sampleEngineOf } from "../../components/bricks/voice/sample-engines";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

const opt = (id: string, _n: number, gender: "f" | "m", recommended: boolean) => ({ id, gender, recommended });
const choice: ServedVoiceChoice = {
  current: "voice-205",
  options: [
    opt("voice-201", 1, "f", false),
    opt("voice-202", 2, "m", true),
    opt("voice-203", 3, "f", true),
    opt("voice-204", 4, "m", true),
    opt("voice-205", 5, "f", false),
    opt("voice-206", 6, "f", true),
  ],
};

// 1. Short list = recommended, female | male per row; the selected one always shows
{
  const ids = (o: ReturnType<typeof choiceVoices>) => o.map((x) => x.id);
  assert.deepEqual(ids(choiceVoices(choice, { gender: "all", showAll: false, selected: null })), ["voice-203", "voice-202", "voice-206", "voice-204"]);
  assert.deepEqual(ids(choiceVoices(choice, { gender: "all", showAll: false, selected: "voice-205" })), ["voice-203", "voice-202", "voice-206", "voice-204", "voice-205"]);
  assert.deepEqual(ids(choiceVoices(choice, { gender: "m", showAll: false, selected: "voice-205" })), ["voice-202", "voice-204"], "the selected voice follows the filter");
  assert.equal(choiceVoices(choice, { gender: "all", showAll: true, selected: null }).length, 6);
}

// 2. Selection: the unsaved pick if it is one of ours, else what the calls use now
{
  // The screen holds a voice by its slug (#666): voice-202 = « daniel »; the served voice's slug off the list → the server's current.
  assert.equal(selectedChoice(choice, "liat"), "voice-205", "the served voice → the server's current");
  assert.equal(selectedChoice(choice, "daniel"), "voice-202");
  assert.equal(selectedChoice({ ...choice, current: null }, "marin"), null);
}

// 3. A voice is shown by its NAME (lib/voice/voice-label.ts), never a number: the served options carry none
{
  const served = tenantVoiceChoice(DEFAULT_VOICE, "openai");
  for (const o of served.options) assert.equal("number" in o, false, `${o.id}: no number served`);
  // The module's cards in choice mode (reception.ts receptionModuleProps, VoiceBrick's ChoicePicker before).
  const adapter = read("components/voice-module-adapters/reception.ts");
  const choiceBranch = adapter.slice(adapter.indexOf("if (choice) {"), adapter.indexOf("} else {", adapter.indexOf("if (choice) {")));
  assert.ok(choiceBranch.length > 50, "sensor: the choice branch is found");
  assert.match(choiceBranch, /name: nameOf\(o\.id\)/, "the card reads the option's name");
  assert.doesNotMatch(choiceBranch, /indexOf\(|n: i\b|i \+ 1|\.number\b/, "no numbering");
}

// 5. Listen only with the server's sample (the real voice); receptionist only; tenant-safe imports
{
  // Choice mode: each card's « Écouter » plays only the server's sample for that option (none → no listen button).
  const adapter = read("components/voice-module-adapters/reception.ts");
  const choiceBranch = adapter.slice(adapter.indexOf("if (choice) {"), adapter.indexOf("} else {", adapter.indexOf("if (choice) {")));
  assert.match(choiceBranch, /\.\.\.\(o\.sampleUrl \? \{ sampleUrl: o\.sampleUrl \} : \{\}\)/);
  assert.doesNotMatch(choiceBranch, /sampleUrl\?\.\(|input\.sampleUrl/, "choice mode never reads the listed samples");
  assert.doesNotMatch(
    adapter + read("components/bricks/voice/ReceptionVoiceModule.tsx") + read("components/bricks/voice/voice-ui.ts"),
    /from "@\/lib\/voice\/(choice|catalogue|choice-load)"/,
  );
  assert.match(read("app/[locale]/dashboard/config-form.tsx"), /choice=\{voiceChoice\}/);
  assert.match(read("app/[locale]/dashboard/config-form.tsx"), /setVoiceChoice\(saved\.voiceChoice\)/, "a save refreshes the choice");
  // The tile summary names the same voice as the picker (one helper), and the hero shows that SAME label.
  assert.match(read("app/[locale]/dashboard/config-form.tsx"), /summary: voiceSummary/);
  // Q2 (VP 17/12): the module's summary string over the served choice (one source, no gender).
  assert.match(read("app/[locale]/dashboard/config-form.tsx"), /receptionSummaryText\(moduleLocale\(locale\), \{ value: voice, isAdmin, choice: voiceChoice, nameOf: voiceNameOf \}\)/);
  assert.match(read("app/[locale]/dashboard/config-form.tsx"), /voiceLabel=\{voiceSummary\}/);
  assert.doesNotMatch(read("app/[locale]/dashboard/campaigns/agents/agent-editor.tsx"), /choice=/, "outbound keeps today's list");
  for (const p of ["app/[locale]/dashboard/config/config-page.tsx", "app/admin/users/[userId]/admin-config-page.tsx"]) assert.match(read(p), /voiceChoice: await voiceChoiceFor\(config,/, p);
}

// 6. Admin engine picker: one line saying the voice follows the engine (admin-only file, every language)
{
  assert.match(read("components/bricks/voice/reception-admin-fields.ts"), /\{ type: "note", id: "changes-voice", text: tE\("changesVoice"\) \}/);
  for (const l of ["fr", "en", "he"]) assert.ok(JSON.parse(read(`messages/${l}.json`)).AdminEngine.changesVoice, l);
}

// 7. Generate samples per engine: the screen's totals are the server's plans; keys sorted by engine
{
  const T = DEFAULT_ENGINE_LANGUAGES;
  assert.equal(defaultEngineSampleCount(T, ANY_MODEL), defaultEngineSamplePlan(T, ANY_MODEL).length, "the admin's count (no voice names) = the server's plan");
  assert.deepEqual(SAMPLE_TOTALS, { openai: defaultEngineSamplePlan(T, ANY_MODEL).length, gemini: engineSamplePlan("gemini", T).length, xai: engineSamplePlan("xai", T).length });
  for (const e of ["gemini", "xai"] as const) for (const k of engineSamplePlan(e, T)) assert.equal(sampleEngineOf(k.voiceId), e);
  for (const k of defaultEngineSamplePlan(T, ANY_MODEL)) assert.equal(sampleEngineOf(k.voiceId), "openai");
  // The listed samples name a voice by SLUG (#666): the block is read through the name map.
  assert.deepEqual(["liat", "alma", "ella", "unnamed"].map(sampleEngineOf), ["openai", "gemini", "xai", "openai"]);
  const src = read("components/bricks/voice/reception-admin-fields.ts");
  assert.match(src, /engine === "openai" \? "" : `&engine=\$\{engine\}`/, "OpenAI = the endpoint's default");
  assert.match(src, /return order\.flatMap\(\(e\): AdminField\[\] => \{/, "one row per engine");
  assert.match(src, /\{ type: "action", id: `samples\.\$\{e\}`/, "one button per engine");
  // A missing key says which variable to set; its NAME comes from the server (no supplier word in messages, which ship to tenants).
  assert.match(src, /keys\[e\] && !keys\[e\]!\.keySet \? keys\[e\]!\.env : \(refusedEnv\[e\] \?\? null\)/);
  assert.match(src, /json\?\.error === "missing_key" && json\.env\) set\(\(\) => \(refusedEnv\[engine\] = json\.env!\)\)/, "the route's refusal shows the same line");
  for (const l of ["fr", "en", "he"]) assert.match(JSON.parse(read(`messages/${l}.json`)).AdminVoiceProfile.samplesMissingKey, /<k>\{env\}<\/k>/, l);
  assert.match(src, /const first = sampleEngine\(\(voice as \{ engine\?: string \}\)\.engine\);\s*const order = \[first, \.\.\.SAMPLE_ENGINES\.filter/, "the account's engine first");
}

// 8. Design review: every engine row has the same layout (no flex-wrap, so text length can't move the button).
//    The row is the module's described action (components/voice-module/dev-fields/DescribedFields.tsx ActionField).
{
  const src = read("components/voice-module/dev-fields/DescribedFields.tsx");
  const action = src.slice(src.indexOf("function ActionField"));
  assert.ok(action.length > 100, "sensor: ActionField found");
  // Column → row at the module's own container width (@sm: the module splits on its container, not the viewport).
  assert.match(action, /className="flex flex-col items-start gap-2 @sm:flex-row @sm:items-center @sm:justify-between @sm:gap-3"/);
  assert.doesNotMatch(action, /flex-wrap/);
  assert.match(action, /min-h-11 shrink-0 cursor-pointer/, "the button never shrinks");
}

console.log("ALL VOICE-CHOICE-SCREEN TESTS PASSED");
