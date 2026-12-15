// No per-voice tone word without a listening note (VP 15/12).
// The reception voice cards used to show an adjective per voice (« Souriante,
// posée », VoiceBrick.desc by name, VoiceBrick.voiceDesc by id). Nobody chose
// them by listening (one design-review commit) and the locales disagreed on
// the same voice, so they are gone: a card shows the NAME, then the gender.
// This guard keeps them gone. It scans every messages/**/*.json (reception and
// vox) for:
//   1. any entry of VoiceBrick.desc / VoiceBrick.voiceDesc;
//   2. any entry, under a voice namespace (a path segment containing "voice"),
//      keyed by a voice name slug (« liat ») or one of our ids (voice-NNN)
//      whose value is a string that is NOT that voice's name.
// An entry is allowed ONLY when scripts/tests/fixtures/voice-descriptors-listened.json
// lists it: { voice, locale, word, listenedBy, date } (empty today).
// Run with:  npx tsx scripts/tests/voice-descriptors-guard.test.ts

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative } from "node:path";

import { VOICE_DISPLAY_NAMES } from "../../lib/voice/display-names";
import { VOICE_SLUGS } from "../../lib/voice/public";
import { LRI, PDI, catalogueIdOfSlug, voiceName, voiceSlug } from "../../lib/voice/voice-label";

const ROOT = new URL("../../", import.meta.url).pathname;

type Listened = { voice: string; locale: string; word: string; listenedBy: string; date: string };
type Hit = { file: string; locale: string; path: string; voice: string; word: string };

const VOICE_KEYS = new Set<string>([...Object.keys(VOICE_DISPLAY_NAMES).map((id) => voiceSlug(id)), ...VOICE_SLUGS]);
const isVoiceId = (k: string) => /^voice-\d{3}$/.test(k);
const DESC_PATHS = new Set(["VoiceBrick.desc", "VoiceBrick.voiceDesc"]);

/** The voice's own name for a key (a slug or one of our ids), or null. */
function nameOf(key: string): string | null {
  const id = isVoiceId(key) ? key : catalogueIdOfSlug(key);
  return id ? voiceName(id) : null;
}
const bare = (s: string) => s.replaceAll(LRI, "").replaceAll(PDI, "").trim().toLowerCase();

/** Every per-voice word in one messages tree. */
export function voiceWords(tree: unknown, file: string, locale: string): Hit[] {
  const hits: Hit[] = [];
  const walk = (node: unknown, path: string[]) => {
    if (!node || typeof node !== "object" || Array.isArray(node)) return;
    const here = path.join(".");
    const descMap = DESC_PATHS.has(here);
    const voiceNs = path.some((seg) => /voice/i.test(seg));
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (descMap) {
        hits.push({ file, locale, path: `${here}.${k}`, voice: k, word: typeof v === "string" ? v : JSON.stringify(v) });
        continue;
      }
      if (typeof v === "string") {
        if (voiceNs && (VOICE_KEYS.has(k) || isVoiceId(k))) {
          const name = nameOf(k);
          if (!name || bare(v) !== bare(name)) hits.push({ file, locale, path: `${here}.${k}`, voice: k, word: v });
        }
      } else walk(v, [...path, k]);
    }
  };
  walk(tree, []);
  return hits;
}

/** The hits no listening note covers. */
export function unlistened(hits: Hit[], listened: Listened[]): Hit[] {
  return hits.filter(
    (h) =>
      !listened.some(
        (n) => n.voice === h.voice && n.locale === h.locale && n.word === h.word && n.listenedBy.trim() !== "" && /^\d{4}-\d{2}-\d{2}$/.test(n.date),
      ),
  );
}

function* jsonFiles(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* jsonFiles(p);
    else if (name.endsWith(".json")) yield p;
  }
}

const listened: Listened[] = JSON.parse(readFileSync(join(ROOT, "scripts/tests/fixtures/voice-descriptors-listened.json"), "utf8"));
assert.ok(Array.isArray(listened), "the listening notes are a list");
for (const n of listened) {
  for (const f of ["voice", "locale", "word", "listenedBy", "date"] as const) assert.equal(typeof n[f], "string", `a listening note has ${f}`);
}

// 1. The real messages: no per-voice word without a listening note.
const files = [...jsonFiles(join(ROOT, "messages"))];
assert.ok(files.length >= 5, `message files scanned (${files.length})`);
assert.ok(files.some((f) => f.includes("/vox/")), "the vox messages are scanned too");
const all: Hit[] = [];
for (const f of files) all.push(...voiceWords(JSON.parse(readFileSync(f, "utf8")), relative(ROOT, f), basename(f, ".json")));
const bad = unlistened(all, listened);
assert.deepEqual(bad, [], `per-voice words without a listening note:\n${bad.map((h) => `${h.file} ${h.path}: "${h.word}"`).join("\n")}`);

// 2. The guard's own cases, on a copy of the fr messages (against NO listening note, whatever the fixture holds).
{
  const NONE: Listened[] = [];
  // A clean base: the real fr messages without any desc map (so these cases do not depend on section 1).
  const fr = () => {
    const m = JSON.parse(readFileSync(join(ROOT, "messages/fr.json"), "utf8"));
    delete m.VoiceBrick.desc;
    delete m.VoiceBrick.voiceDesc;
    return m;
  };
  // a) One desc key re-added → RED.
  const m = fr();
  m.VoiceBrick.desc = { liat: "Souriante, posée" };
  const hits = unlistened(voiceWords(m, "messages/fr.json", "fr"), NONE);
  assert.deepEqual(hits.map((h) => [h.path, h.word]), [["VoiceBrick.desc.liat", "Souriante, posée"]], "a re-added desc key is caught");
  const byId = fr();
  byId.VoiceBrick.voiceDesc = { "voice-101": "Souriante, posée" };
  assert.equal(unlistened(voiceWords(byId, "messages/fr.json", "fr"), NONE).length, 1, "a re-added voiceDesc key is caught");
  const elsewhere = fr();
  elsewhere.VoiceBrick.tone = { liat: "Chaleureuse", "voice-201": "Grave" };
  assert.equal(unlistened(voiceWords(elsewhere, "messages/fr.json", "fr"), NONE).length, 2, "a per-voice map under another voice key is caught");
  // b) The same entry with a listening note → green; a note for another locale or another word does not cover it.
  const note: Listened = { voice: "liat", locale: "fr", word: "Souriante, posée", listenedBy: "a listener", date: "2026-12-15" };
  assert.deepEqual(unlistened(voiceWords(m, "messages/fr.json", "fr"), [note]), [], "listed in the fixture → allowed");
  assert.equal(unlistened(voiceWords(m, "messages/fr.json", "fr"), [{ ...note, locale: "en" }]).length, 1, "another locale's note does not cover fr");
  assert.equal(unlistened(voiceWords(m, "messages/fr.json", "fr"), [{ ...note, word: "Souriante" }]).length, 1, "another word's note does not cover it");
  assert.equal(unlistened(voiceWords(m, "messages/fr.json", "fr"), [{ ...note, listenedBy: " " }]).length, 1, "a note without a listener does not count");
  // c) Not flagged: a normal map under a voice namespace, a map of the voices' own NAMES, and a voice-keyed map outside any voice namespace.
  const normal = fr();
  normal.VoiceBrick.paceWords = { slow: "Lente", normal: "Normale", fast: "Rapide" };
  normal.VoiceBrick.names = { liat: "Liat", "voice-101": "Liat" };
  normal.Pricing = { ...normal.Pricing, liat: "Une offre" };
  assert.deepEqual(unlistened(voiceWords(normal, "messages/fr.json", "fr"), NONE), [], "normal maps are not flagged");
}

console.log(`voice-descriptors-guard: ok (${files.length} files, ${all.length} per-voice entries, ${listened.length} listening notes)`);
