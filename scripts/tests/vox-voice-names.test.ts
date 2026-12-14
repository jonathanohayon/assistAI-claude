// The voices' display names (lib/voice/display-names.ts, VP 14/12):
//   1. every catalogue id has exactly ONE name, and no name belongs to an id
//      the catalogue does not hold; the stored id is unchanged (display only);
//   2. no two names alike (case- and accent-insensitive);
//   3. a name is never a supplier's voice name (the 71 of the catalogue), a
//      supplier word, a team / founder name or Tamara, nor the product name
//      of a voice assistant (the checked list below);
//   4. a retired id's name is never given again (VOICE_NAMES_RETIRED, empty
//      today, checked);
//   5. the map is client-safe (no import) and the vox pickers read it: «
//      {name}, voix féminine / masculine » / "{name}, female / male voice", the
//      old « Voix N » only for an id without a name;
//   6. each rule fails on a mutant.
// Source + render only, no DB, no network. Mock data only.
// Run with:  npx tsx scripts/tests/vox-voice-names.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { VoicePicker } from "../../components/vox/VoicePicker";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { VOICE_CATALOGUE } from "../../lib/voice/catalogue";
import { VOICE_DISPLAY_NAMES, VOICE_NAMES_RETIRED, voiceDisplayName } from "../../lib/voice/display-names";
import { hits } from "../tenant-bundle-match.mjs";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

/** Tamara, the team's and the founder's names. */
const PEOPLE = ["Tamara", "Albert", "Henry", "Vlad", "Vladimir", "Jonathan", "Stéphane", "Ohayon"];
/**
 * The product names of the voice assistants (VP 14/12's list, extended): the
 * phone and speaker assistants, the AI chat assistants, their voices and
 * companions, and the vendors' named agents.
 */
export const ASSISTANT_NAMES = [
  "Siri", "Alexa", "Cortana", "Bixby", "Google Assistant", "Hey Google", "Gemini", "Copilot", "Claude", "ChatGPT", "Grok", "Pi",
  "Ani", "Rudi", "Valentine", "Mika", "Maya", "Miles", "Echo", "Alice", "Alisa", "Marusya", "Celia", "Xiaoice", "Xiao Ai",
  "Erica", "Watson", "Viv", "Nina", "Jules", "Leo", "Aria", "Rufus", "Lucie", "Sarah", "Clara", "Amy", "Ada", "Eliza", "Replika",
  "Jarvis", "Meta AI", "Le Chat", "Mistral", "Albert", "Zo", "Tay", "Cleo", "Olivia", "Sophia", "Ava", "Nova", "Gemma", "Kimi",
];

type Names = Readonly<Record<string, string>>;
function offenders(names: Names, retired: readonly string[]): string[] {
  const out: string[] = [];
  const ids = new Set(VOICE_CATALOGUE.map((v) => v.id));
  for (const id of ids) if (!names[id]) out.push(`${id}: no name`);
  for (const id of Object.keys(names)) if (!ids.has(id)) out.push(`${id}: not a catalogue id`);
  const seen = new Map<string, string>();
  const supplier = new Set(VOICE_CATALOGUE.map((v) => norm(v.name)));
  const people = new Set(PEOPLE.map(norm));
  const assistants = new Set(ASSISTANT_NAMES.map(norm));
  const gone = new Set(retired.map(norm));
  for (const [id, name] of Object.entries(names)) {
    const n = norm(name);
    if (!/^\p{Lu}[\p{L}]{1,8}$/u.test(name)) out.push(`${id}: « ${name} » is not one short capitalised name`);
    if (seen.has(n)) out.push(`${id}: « ${name} » repeats ${seen.get(n)}`);
    seen.set(n, id);
    if (supplier.has(n)) out.push(`${id}: « ${name} » is a supplier voice name`);
    if (people.has(n)) out.push(`${id}: « ${name} » is Tamara / the team / the founder`);
    if (assistants.has(n)) out.push(`${id}: « ${name} » is a voice assistant's name`);
    if (gone.has(n)) out.push(`${id}: « ${name} » was retired`);
    if (hits(name).size) out.push(`${id}: « ${name} » hits the supplier pattern`);
  }
  return out;
}

let passed = 0;
const ok = (what: string) => {
  passed++;
  console.log(`  ✓ ${what}`);
};

// 1–4. the rules on the shipped map
{
  assert.equal(VOICE_CATALOGUE.length, 71, "the catalogue's 71 voices");
  assert.equal(Object.keys(VOICE_DISPLAY_NAMES).length, 71, "71 names");
  assert.deepEqual(offenders(VOICE_DISPLAY_NAMES, VOICE_NAMES_RETIRED), []);
  assert.deepEqual([...VOICE_NAMES_RETIRED], [], "no voice retired today");
  // VP 14/12: voice-104 is « Lina »; the swaps of the assistant-name check hold.
  assert.equal(voiceDisplayName("voice-104"), "Lina");
  for (const [id, name] of [["voice-111", "Judith"], ["voice-207", "Carmel"], ["voice-212", "Ayala"], ["voice-217", "Esther"], ["voice-310", "Joel"], ["voice-313", "Ronen"]] as const) {
    assert.equal(voiceDisplayName(id), name, `${id}: the swap`);
  }
  assert.equal(voiceDisplayName("voice-999"), null, "an unknown id has no name");
  assert.equal(voiceDisplayName("toString"), null, "never an inherited key");
  ok("71 catalogue ids, one name each, none extra; no two alike; no supplier / team / Tamara / assistant name; nothing retired reused");
}

// 6. mutants
{
  const base = { ...VOICE_DISPLAY_NAMES };
  const mutate = (patch: Record<string, string | undefined>, retired: string[] = []) => {
    const m: Record<string, string> = { ...base };
    for (const [k, v] of Object.entries(patch)) if (v === undefined) delete m[k];
    else m[k] = v;
    return offenders(m, retired);
  };
  assert.deepEqual(mutate({ "voice-104": "Maya" }), ["voice-104: « Maya » is a voice assistant's name"], "Maya (VP's swap) is caught");
  assert.deepEqual(mutate({ "voice-101": "Alexa" }), ["voice-101: « Alexa » is a voice assistant's name"]);
  assert.deepEqual(mutate({ "voice-102": "Léa" }), ["voice-102: « Léa » repeats voice-101"], "a repeat (accents ignored)");
  assert.deepEqual(mutate({ "voice-102": "LEA" }), ["voice-102: « LEA » repeats voice-101"], "a repeat (case ignored)");
  assert.deepEqual(mutate({ "voice-101": "Marin" }), ["voice-101: « Marin » is a supplier voice name"]);
  assert.deepEqual(mutate({ "voice-101": "Tamara" }), ["voice-101: « Tamara » is Tamara / the team / the founder"]);
  assert.deepEqual(mutate({ "voice-101": undefined }), ["voice-101: no name"]);
  assert.deepEqual(mutate({ "voice-999": "Zelda" }), ["voice-999: not a catalogue id"]);
  assert.deepEqual(mutate({}, ["Léa"]), ["voice-101: « Léa » was retired"], "a retired name given again");
  assert.deepEqual(mutate({ "voice-101": "Léa Rose" }), ["voice-101: « Léa Rose » is not one short capitalised name"]);
  assert.deepEqual(mutate({ "voice-101": "Openai" }), ["voice-101: « Openai » hits the supplier pattern"], "a supplier word");
  ok("mutants: an assistant name, a repeat (accent / case), a supplier voice, Tamara, a missing / extra id, a retired name reused: each caught");
}

// 5. client-safe; the pickers read it
{
  const src = readFileSync(path.join(ROOT, "lib/voice/display-names.ts"), "utf8");
  assert.doesNotMatch(src, /^\s*import\b/m, "display-names.ts imports nothing (client-safe)");
  const choice = {
    current: "voice-101",
    options: [
      { id: "voice-101", number: 1, gender: "f" as const, recommended: true, sampleUrl: "/samples/mock-1.mp3" },
      { id: "voice-102", number: 2, gender: "m" as const, recommended: true },
      { id: "voice-mock-7", number: 7, gender: "f" as const, recommended: true },
    ],
  };
  const want: Record<VoxLocale, string[]> = {
    fr: ["Léa, voix féminine", "Noam, voix masculine", "Voix 7, féminine"],
    en: ["Léa, female voice", "Noam, male voice", "Voice 7, female"],
  };
  for (const l of VOX_LOCALES) {
    const html = renderToStaticMarkup(h(VoxIntlProvider, { locale: l, messages: voxMessages(l) }, h(VoicePicker, { idPrefix: "p", choice, value: "voice-101", onChange() {}, labelledBy: "x" })));
    const labels = [...html.matchAll(/<input type="radio"[^>]*\/><span>([^<]*)<\/span>/g)].map((m) => m[1].replace(/&#x27;/g, "'"));
    assert.deepEqual(labels, want[l], `${l}: the labels`);
    assert.match(html, /checked="" value="1"/, `${l}: the radio's value is unchanged (the number), the id stays in memory`);
    assert.match(html, new RegExp(`aria-label="${l === "fr" ? "Écouter Léa" : "Listen to Léa"}"`), `${l}: « Écouter » names the voice`);
  }
  // The vox surfaces read the names through ONE helper; the reception dashboard is not touched (a later PR).
  for (const f of ["components/vox/VoicePicker.tsx", "components/vox/VoiceStyleBlock.tsx", "components/vox/AgentEditor.tsx"]) {
    const code = readFileSync(path.join(ROOT, f), "utf8");
    assert.match(code, /voxVoice(?:Label|Current)\(t, /, `${f}: the name helper`);
    assert.doesNotMatch(code, /account\.wizard\.details\.voiceOption/, `${f}: no « Voix N » of its own`);
  }
  assert.doesNotMatch(readFileSync(path.join(ROOT, "lib/use-voice-label.ts"), "utf8"), /display-names/, "the reception label is unchanged (later PR)");
  ok("client-safe map; VoicePicker reads « {name}, voix féminine » / \"{name}, female voice\" (fr + en), « Voix N » only without a name; the reception label untouched");
}

console.log(`vox-voice-names: all assertions passed (${passed} groups)`);
