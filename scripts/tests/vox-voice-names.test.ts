// The voices' display names (lib/voice/display-names.ts, VP 14/12):
//   1. every catalogue id has exactly ONE name, and no name belongs to an id
//      the catalogue does not hold; the stored id is unchanged (display only);
//   2. no two names alike (case- and accent-insensitive);
//   3. a name is never a supplier word, a team / founder name or Tamara, nor
//      the product name of a voice assistant (the checked list below), and it
//      sits at an EDIT DISTANCE > 1 from every supplier voice name (the 71
//      OpenAI / Gemini / Grok names of the catalogue; Levenshtein, case- and
//      accent-insensitive: VP 14/12, a script rule, not an eye);
//   4. a retired id's name is never given again (VOICE_NAMES_RETIRED, empty
//      today, checked);
//   5. the map is client-safe (no import) and the vox pickers read it: «
//      {name}, voix féminine / masculine » / "{name}, female / male voice";
//      an id without a name reads « Voix féminine », never a number;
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
import { vmText } from "../../components/voice-module/messages";
import { VoicePicker } from "../../components/vox/VoicePicker";
import { voxVoiceChoiceView } from "../../components/vox/voices";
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

/** Levenshtein distance (insert / delete / substitute = 1). */
export function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

type Names = Readonly<Record<string, string>>;
function offenders(names: Names, retired: readonly string[]): string[] {
  const out: string[] = [];
  const ids = new Set(VOICE_CATALOGUE.map((v) => v.id));
  for (const id of ids) if (!names[id]) out.push(`${id}: no name`);
  for (const id of Object.keys(names)) if (!ids.has(id)) out.push(`${id}: not a catalogue id`);
  const seen = new Map<string, string>();
  const supplier = VOICE_CATALOGUE.map((v) => norm(v.name));
  const people = new Set(PEOPLE.map(norm));
  const assistants = new Set(ASSISTANT_NAMES.map(norm));
  const gone = new Set(retired.map(norm));
  for (const [id, name] of Object.entries(names)) {
    const n = norm(name);
    if (!/^\p{Lu}[\p{L}]{1,8}$/u.test(name)) out.push(`${id}: « ${name} » is not one short capitalised name`);
    if (seen.has(n)) out.push(`${id}: « ${name} » repeats ${seen.get(n)}`);
    seen.set(n, id);
    const near = supplier.find((sv) => editDistance(n, sv) <= 1);
    if (near !== undefined) out.push(`${id}: « ${name} » is within edit distance 1 of the supplier voice "${near}"`);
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
  // The swaps: the assistant-name check (Maya, Sarah, Nina, Clara, Lucie, Jules, Alex) and the distance rule
  // (Lina ~ luna, Léa ~ leda / leo, Felix ~ helix, Nora ~ nova).
  for (const [id, name] of [["voice-101", "Liat"], ["voice-104", "Shani"], ["voice-111", "Judith"], ["voice-207", "Carmel"], ["voice-212", "Ayala"], ["voice-217", "Esther"], ["voice-303", "Oren"], ["voice-310", "Joel"], ["voice-313", "Ronen"], ["voice-315", "Keren"]] as const) {
    assert.equal(voiceDisplayName(id), name, `${id}: the swap`);
  }
  assert.equal(voiceDisplayName("voice-999"), null, "an unknown id has no name");
  assert.equal(voiceDisplayName("toString"), null, "never an inherited key");
  assert.equal(editDistance("lina", "luna"), 1);
  assert.equal(editDistance("felix", "helix"), 1);
  assert.equal(editDistance("liat", "leda"), 3);
  ok("71 catalogue ids, one name each, none extra; no two alike; no team / Tamara / assistant name; every name at edit distance > 1 from every supplier voice; nothing retired reused");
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
  assert.deepEqual(mutate({ "voice-104": "Lina" }), ['voice-104: « Lina » is within edit distance 1 of the supplier voice "luna"'], "a planted « Lina » (1 from luna) is caught");
  assert.deepEqual(mutate({ "voice-104": "Siri" }), ["voice-104: « Siri » is a voice assistant's name"], "a planted « Siri » is caught");
  assert.deepEqual(mutate({ "voice-101": "Alexa" }), ["voice-101: « Alexa » is a voice assistant's name"]);
  assert.deepEqual(mutate({ "voice-102": "Inès" }), ["voice-210: « Ines » repeats voice-102"], "a repeat (accents ignored)");
  assert.deepEqual(mutate({ "voice-102": "LIAT" }), ["voice-102: « LIAT » repeats voice-101"], "a repeat (case ignored)");
  assert.deepEqual(mutate({ "voice-101": "Marin" }), ['voice-101: « Marin » is within edit distance 1 of the supplier voice "marin"'], "a supplier voice itself");
  assert.deepEqual(mutate({ "voice-101": "Léda" }), ['voice-101: « Léda » is within edit distance 1 of the supplier voice "leda"'], "an accent does not hide it");
  assert.deepEqual(mutate({ "voice-101": "Tamara" }), ["voice-101: « Tamara » is Tamara / the team / the founder"]);
  assert.deepEqual(mutate({ "voice-101": undefined }), ["voice-101: no name"]);
  assert.deepEqual(mutate({ "voice-999": "Zelda" }), ["voice-999: not a catalogue id"]);
  assert.deepEqual(mutate({}, ["Liat"]), ["voice-101: « Liat » was retired"], "a retired name given again");
  assert.deepEqual(mutate({ "voice-101": "Liat Rose" }), ["voice-101: « Liat Rose » is not one short capitalised name"]);
  assert.deepEqual(mutate({ "voice-101": "Openai" }), ["voice-101: « Openai » hits the supplier pattern"], "a supplier word");
  ok("mutants: « Lina » (1 from luna), « Siri », an assistant name, a repeat (accent / case), a supplier voice, Tamara, a missing / extra id, a retired name reused: each caught");
}

// 5. client-safe; the pickers read it
{
  const src = readFileSync(path.join(ROOT, "lib/voice/display-names.ts"), "utf8");
  assert.doesNotMatch(src, /^\s*import\b/m, "display-names.ts imports nothing (client-safe)");
  // The server's choice (our ids) as the page receives it (#666): slugs and names, through voxVoiceChoiceView.
  const choice = voxVoiceChoiceView({
    current: "voice-101",
    options: [
      { id: "voice-101", gender: "f" as const, recommended: true, sampleUrl: "/samples/mock-1.mp3" },
      { id: "voice-102", gender: "m" as const, recommended: true },
      { id: "voice-mock-7", gender: "f" as const, recommended: true },
    ],
  })!;
  const want: Record<VoxLocale, string[]> = {
    fr: ["Liat, voix féminine", "Noam, voix masculine", "Voix féminine"],
    en: ["Liat, female voice", "Noam, male voice", "Female voice"],
  };
  for (const l of VOX_LOCALES) {
    const html = renderToStaticMarkup(h(VoxIntlProvider, { locale: l, messages: voxMessages(l) }, h(VoicePicker, { idPrefix: "p", choice, value: "liat", onChange() {}, labelledBy: "x" })));
    const labels = [...html.matchAll(/<input type="radio" aria-label="([^"]*)"/g)].map((m) => m[1].replace(/&#x27;/g, "'"));
    assert.deepEqual(labels, want[l], `${l}: the labels`);
    // On screen: the name over the module's own word for the voice (one word on both pages); a voice without a name is that word alone.
    const [F, Ma] = [vmText(l, "genderFemale"), vmText(l, "genderMale")];
    const seen = [...html.matchAll(/<span class="vx-vcard__text">([\s\S]*?)<\/label>/g)].map((m) => [...m[1].matchAll(/>([^<]+)</g)].map((x) => x[1]));
    assert.deepEqual(seen, [["Liat", F], ["Noam", Ma], [want[l][2]]], `${l}: what the cards show`);
    // « Écouter » is beside the choice, never inside its label (a press on it picks nothing), and only on the voice with a recording.
    assert.deepEqual([...html.matchAll(/<\/label>(<button type="button" class="vx-vcard__listen")?/g)].map((m) => !!m[1]), [true, false, false], `${l}: the play button's place`);
    assert.match(html, /checked="" value="liat"/, `${l}: the radio's value is the name slug, the id stays in memory`);
    assert.doesNotMatch(html, /voice-10\d|voice-mock/, `${l}: no id in the page`);
    assert.match(html, new RegExp(`aria-label="${l === "fr" ? "Écouter Liat" : "Listen to Liat"}"`), `${l}: « Écouter » names the voice`);
  }
  // The vox surfaces read the names through ONE helper (lib/voice/voice-label.ts), like the reception dashboard.
  // « Voix et style » is the voice module now: its cards read the server's label (voxVoiceChoiceView, the shared helper).
  assert.match(readFileSync(path.join(ROOT, "components/voice-module-adapters/vox.ts"), "utf8"), /name: v\.label \|\| v\.slug/, "the vox adapter's cards: the server's name");
  for (const f of ["components/vox/VoicePicker.tsx", "components/vox/AgentEditor.tsx"]) {
    const code = readFileSync(path.join(ROOT, f), "utf8");
    assert.match(code, /voxVoice(?:Label|Current)\(t, /, `${f}: the name helper`);
    assert.doesNotMatch(code, /account\.wizard\.details\.voiceOption/, `${f}: no « Voix N » of its own`);
  }
  assert.match(readFileSync(path.join(ROOT, "components/vox/voices.ts"), "utf8"), /from "@\/lib\/voice\/voice-label"/, "vox's names come from the shared helper (the server's voxVoiceChoiceView sets each option's label)");
  assert.match(readFileSync(path.join(ROOT, "lib/use-voice-label.ts"), "utf8"), /from "@\/lib\/voice\/reception-voice-label"/, "the reception label: the reception side…");
  assert.match(readFileSync(path.join(ROOT, "lib/voice/reception-voice-label.ts"), "utf8"), /from "\.\/voice-label"/, "…of the same helper");
  ok("client-safe map; VoicePicker reads « {name}, voix féminine » / \"{name}, female voice\" (fr + en), « Voix féminine » without a name, never a number; vox and reception read ONE helper");
}

console.log(`vox-voice-names: all assertions passed (${passed} groups)`);
