// The receptionist voice counts (lib/admin/voice-counts.ts), unit part:
//   1. the reader split (lib/voice/read.ts): readStoredVoice == its pure core
//      readStoredVoiceCore + exactly ONE event when the core says it fell back
//      (same reason / version / where / row), on every input below — v1, v2,
//      unreadable, future, not-an-object, a module that throws; the core
//      alone reports nothing; countVoices (which reads with the core) reports
//      nothing even on unreadable rows (a count writes nothing);
//   2. countVoices: warm / calm / NULL / a voiceId drift / a '' column
//      defaulting to the default voice / a v1 row with no style / a v2 row;
//      per account (distinct user_id);
//   2b. personaDiffers / personaDrift: "stored and different" — NULL and
//      unreadable personas count nowhere; the columns are read with
//      personaFromInbound's defaulting (an unknown language → fr); fields
//      with no column (languages, an auto greeting's kept text) are ignored;
//   3. the admin line: the FR copy is VERBATIM, EN + HE carry the same four
//      placeholders, and the formatter fills them; isVoiceCounts accepts only
//      the four integer keys; the FIFTH value (phone rows the carrier no
//      longer lists): FR / EN / HE verbatim, a count or the « not checked »
//      sentence (never a number); the SIXTH value (accounts with a stored
//      model on the retiring list): an ICU plural per locale (fr / en / he),
//      isVoiceCountsResponse = exactly six keys;
//   4. the import graph: only admin entries reach the server module (with the
//      database), no "use client" module does, and the admin line is a client
//      module reaching only the import-free policy and the sixth segment's
//      formatter (lib/admin/retiring-model-line.ts, next-intl only).
// Mock data only, no database.
// Run with:  npx tsx scripts/tests/voice-counts.test.ts

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { DEFAULT_VOICE, type Voice } from "../../lib/voice/contract";
import { DEFAULT_VOICE_ID } from "../../lib/voice/stored-defaults";
import {
  readStoredVoice,
  readStoredVoiceCore,
  reportVoiceContractFallback,
  setVoiceContractFallbackSink,
  voiceModule,
} from "../../lib/voice/read";
import { columnVoiceId, countVoices, personaDiffers, type VoiceCountRow } from "../../lib/admin/voice-counts";
import { personaFromInbound, type InboundPersonaColumns } from "../../lib/persona/adapters";
import type { Persona } from "../../lib/persona/contract";
import {
  CONFIG_FALLBACKS_WINDOW_DAYS,
  formatStaleNumbersLine,
  formatVoiceCountsLine,
  isVoiceCounts,
  isLanguageRowsValue,
  isVoiceCountsResponse,
  VOICE_COUNT_KEYS,
  VOICE_COUNTS_RESPONSE_KEYS,
} from "../../lib/admin/voice-counts-policy";
import { formatConfigFallbacksLine, formatLanguageRowsLine, formatRetiringModelLine } from "../../lib/admin/retiring-model-line";
import { defaultEngineLanguages, rowsDroppingDefaultLanguages } from "../../lib/engine-languages";
import { ADMIN_ONLY_NAMESPACES } from "../../i18n/public-namespaces";

const ROOT = path.resolve(__dirname, "..", "..");
const rel = (f: string) => path.relative(ROOT, f).split(path.sep).join("/");

const v1 = (over: Partial<Voice> = {}): Voice => ({ ...DEFAULT_VOICE, ...over });
const json = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const v2 = (over: Partial<Voice> = {}) => json(voiceModule.voiceV1ToV2(v1(over)));
/** A copy of `o` without `key`. */
const without = (o: object, key: string): Record<string, unknown> => {
  const c: Record<string, unknown> = { ...o };
  delete c[key];
  return c;
};
const noStyle = without(v1({ voiceId: "cedar" }), "style");

// ── 1. The reader split: wrapper == pure core + the event ────────────────
const inputs: Array<[string, unknown]> = [
  ["null", null],
  ["undefined", undefined],
  ["v1 warm", json(v1())],
  ["v1 calm", json(v1({ style: "calm" }))],
  ["v1 other voice", json(v1({ voiceId: "cedar" }))],
  ["v1 without style", json(noStyle)],
  ["v1 unknown style", { ...json(v1()), style: "angry" }],
  ["v2 warm", v2()],
  ["v2 dynamic", v2({ style: "dynamic", voiceId: "ash" })],
  ["v2 broken", { ...v2(), voiceId: 7 }],
  ["future version", { ...json(v1()), version: 3 }],
  ["no version", without(json(v1()), "version")],
  ["string", "marin"],
  ["array", [1, 2]],
];
const events: unknown[] = [];
const restore = setVoiceContractFallbackSink((e) => events.push(e));
const ROW = { kind: "agent_config" as const, id: "row-1", userId: "user-1" };
// SENSOR PROOF: the capture sees a real event before any "reports nothing".
reportVoiceContractFallback({ reason: "unreadable", version: 1, where: "sensor" });
assert.deepEqual(events, [{ reason: "unreadable", version: 1, where: "sensor" }], "sensor: the sink records a real event");
const check = (label: string, raw: unknown, withRow: boolean) => {
  events.length = 0;
  const core = readStoredVoiceCore(raw);
  assert.equal(events.length, 0, `the core reports nothing: ${label}`);
  const read = withRow ? readStoredVoice(raw, "voice_counts_test", ROW) : readStoredVoice(raw, "voice_counts_test");
  assert.deepEqual(read, core.read, `same reading: ${label}`);
  assert.deepEqual(
    events,
    core.fallback
      ? [{ reason: core.fallback.reason, version: core.fallback.version, where: "voice_counts_test", ...(withRow ? { row: ROW } : {}) }]
      : [],
    `the wrapper = the core + ONE event when it fell back: ${label}`,
  );
  return core;
};
let fellBack = 0;
try {
  for (const [label, raw] of inputs) {
    if (check(label, raw, false).fallback) fellBack++;
    check(`${label} (row)`, raw, true);
  }
  // The module throwing: each wrapped module function, once.
  for (const fn of ["parseVoiceV2", "toVoiceV1", "voiceV1ToV2"] as const) {
    const orig = voiceModule[fn];
    (voiceModule as Record<string, unknown>)[fn] = () => {
      throw new Error("boom");
    };
    try {
      const core = check(`${fn} throws`, fn === "voiceV1ToV2" ? json(v1()) : v2(), true);
      assert.equal(core.fallback?.reason, "module_threw", `${fn} throws → module_threw`);
    } finally {
      (voiceModule as Record<string, unknown>)[fn] = orig;
    }
  }
  assert.ok(fellBack >= 5, `the fallback inputs really fall back (${fellBack})`);
  // The counts read with the core: no event, even on unreadable rows.
  // Sensor first: the same capture sees the wrapper's event on such a row.
  events.length = 0;
  readStoredVoice(json(noStyle), "sensor");
  assert.equal(events.length, 1, "sensor: an unreadable row through the wrapper is seen");
  events.length = 0;
  countVoices(
    inputs.map(([, raw], i) => ({
      userId: `u${i}`,
      voice: "marin",
      voiceConfig: raw ?? null,
      personaConfig: null,
      agentName: "",
      primaryLanguage: "fr",
      greetingInstructions: "",
      aiDisclosureEnabled: true,
      aiDisclosureText: "",
    })),
  );
  assert.equal(events.length, 0, "countVoices reports nothing");
} finally {
  restore();
}
assert.equal(readStoredVoiceCore(json(noStyle)).read.v1, null, "a v1 row with no style is unreadable");
assert.equal(readStoredVoiceCore(v2({ style: "calm" })).read.v1?.style, "calm", "a v2 row's style = its v1 view (sampleStyle)");
console.log(`ok: readStoredVoice = readStoredVoiceCore + one event, on ${inputs.length} inputs × (row / no row) + 3 throwing modules; countVoices reports nothing`);

// ── 2. countVoices ──────────────────────────────────────────────────────
assert.equal(columnVoiceId(""), DEFAULT_VOICE_ID);
assert.equal(columnVoiceId(null), DEFAULT_VOICE_ID);
assert.equal(columnVoiceId("cedar"), "cedar");
const u = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const COLS: InboundPersonaColumns = {
  agentName: "Mock Agent",
  primaryLanguage: "fr",
  greetingInstructions: "Bonjour, mock.",
  aiDisclosureEnabled: true,
  aiDisclosureText: "",
};
const same = (c: InboundPersonaColumns = COLS): Persona => json(personaFromInbound(c));
const base = (r: Pick<VoiceCountRow, "userId" | "voice" | "voiceConfig">): VoiceCountRow => ({ ...COLS, personaConfig: null, ...r });
const voiceRows: Array<Pick<VoiceCountRow, "userId" | "voice" | "voiceConfig">> = [
  { userId: u(1), voice: "marin", voiceConfig: json(v1()) }, // warm, same voice: nothing
  { userId: u(2), voice: "marin", voiceConfig: json(v1({ style: "calm" })) }, // (a)
  { userId: u(3), voice: "marin", voiceConfig: null }, // (b)
  { userId: u(4), voice: "marin", voiceConfig: json(v1({ voiceId: "cedar" })) }, // (c)
  { userId: u(5), voice: "", voiceConfig: json(v1({ voiceId: DEFAULT_VOICE_ID })) }, // '' → default: no drift
  { userId: u(6), voice: "", voiceConfig: json(v1({ voiceId: "ash" })) }, // '' → default ≠ ash: (c)
  { userId: u(7), voice: "marin", voiceConfig: json(noStyle) }, // unreadable: nothing
  { userId: u(8), voice: "ash", voiceConfig: v2({ style: "dynamic", voiceId: "ash" }) }, // v2 (a)
  { userId: u(2), voice: "marin", voiceConfig: json(v1({ style: "professional" })) }, // same account again
];
// Persona cases on the same accounts: [account, persona_config, column overrides, differs?]
const personaCases: Array<[number, unknown, Partial<InboundPersonaColumns>, boolean]> = [
  [1, null, {}, false], // NULL: nowhere
  [2, same(), {}, false], // stored = columns
  [3, { ...same(), greeting: { mode: "custom", text: "Autre phrase." } }, {}, true], // greeting differs
  [4, { ...same(), greeting: { mode: "auto", text: "kept sentence" } }, { greetingInstructions: "" }, false], // auto: '' both sides
  [5, { ...same(), primaryLanguage: "fr" }, { primaryLanguage: "xx" }, false], // unknown column language → fr
  [6, { ...same(), primaryLanguage: "he" }, { primaryLanguage: "xx" }, true], // he ≠ fr
  [7, { not: "a persona" }, {}, false], // unreadable: nowhere
  [8, { ...same(), languages: ["en"] }, {}, false], // no column for languages
  [9, { ...same(), name: "Other" }, {}, true], // agentName
  [10, { ...same(), aiDisclosure: { enabled: false, text: "" } }, {}, true], // disclosure
];
for (const [n, cfg, over, differs] of personaCases) {
  assert.equal(personaDiffers(cfg, { ...COLS, ...over }), differs, `persona case ${n}`);
}
const rows: VoiceCountRow[] = [
  ...voiceRows.map(base),
  ...personaCases.map(([n, cfg, over]) => ({ ...base({ userId: u(0x100 + n), voice: "marin", voiceConfig: json(v1()) }), ...over, personaConfig: cfg })),
  { ...base({ userId: u(0x103), voice: "marin", voiceConfig: json(v1()) }), personaConfig: { ...same(), name: "Again" } }, // same account again
];
const counts = countVoices(rows);
assert.deepEqual(counts, { nonWarmStyle: 2, noStoredVoice: 1, voiceIdDrift: 2, personaDrift: 4 });
assert.deepEqual(countVoices([]), { nonWarmStyle: 0, noStoredVoice: 0, voiceIdDrift: 0, personaDrift: 0 });
console.log("ok: countVoices — warm, calm, NULL, drift, '' defaulting, no-style v1, v2, persona drift, per account");

// ── 3. The admin line + the response shape ──────────────────────────────
const FR_LINE =
  "Voix : {a} comptes avec un style non chaleureux · {b} sans voix enregistrée · {c} où la voix enregistrée diffère de la colonne · {d} où le persona enregistré diffère des colonnes";
const msgs = Object.fromEntries(
  ["fr", "en", "he"].map((l) => [l, JSON.parse(readFileSync(path.join(ROOT, `messages/${l}.json`), "utf8")) as Record<string, Record<string, string>>]),
);
assert.equal(msgs.fr!.AdminVoiceCounts!.line, FR_LINE, "FR copy verbatim");
for (const l of ["fr", "en", "he"]) {
  const ns = msgs[l]!.AdminVoiceCounts!;
  assert.deepEqual(Object.keys(ns).sort(), ["configFallbacks", "error", "languageRows", "languageRowsInvalid", "line", "loading", "numbers", "numbersNotChecked", "retiringModel"], `${l} keys`);
  assert.deepEqual(ns.numbers!.match(/\{[a-z]+\}/g), ["{n}"], `${l} numbers placeholder`);
  assert.equal(ns.numbersNotChecked!.match(/\{/g), null, `${l}: the not-checked sentence carries no number`);
  assert.ok(!/COPY PENDING/i.test(JSON.stringify(ns)), `${l}: no pending copy`);
  assert.deepEqual(ns.line!.match(/\{[a-z]+\}/g), ["{a}", "{b}", "{c}", "{d}"], `${l} placeholders`);
  assert.ok(!/תמרה/.test(JSON.stringify(ns)), `${l}: no Hebrew-script brand`);
}
assert.ok(ADMIN_ONLY_NAMESPACES.includes("AdminVoiceCounts"), "admin-only namespace");
assert.equal(
  formatVoiceCountsLine(FR_LINE, counts),
  "Voix : 2 comptes avec un style non chaleureux · 1 sans voix enregistrée · 2 où la voix enregistrée diffère de la colonne · 4 où le persona enregistré diffère des colonnes",
);
assert.ok(isVoiceCounts(counts));
assert.deepEqual(Object.keys(counts).sort(), [...VOICE_COUNT_KEYS].sort());
for (const bad of [
  null,
  [],
  { nonWarmStyle: 1, noStoredVoice: 2, voiceIdDrift: 3 },
  { ...counts, ids: [] },
  { ...counts, nonWarmStyle: 1.5 },
  { ...counts, voiceIdDrift: "2" },
  { ...counts, noStoredVoice: -1 },
]) assert.equal(isVoiceCounts(bad), false, JSON.stringify(bad));
// The FIFTH value (orphan phone rows): VP's wording VERBATIM, both states.
const NUMBERS = {
  fr: ["Numéros : {n} enregistrés chez nous que l'opérateur ne liste plus", "Numéros : vérification non faite au dernier passage"],
  en: ["Numbers: {n} recorded on our side that the carrier no longer lists", "Numbers: check not done on the last run"],
  he: ["מספרים: {n} רשומים אצלנו שספק הטלפוניה כבר לא מציג", "מספרים: הבדיקה לא בוצעה בהרצה האחרונה"],
} as const;
for (const [l, [numbers, notChecked]] of Object.entries(NUMBERS)) {
  const ns = msgs[l]!.AdminVoiceCounts!;
  assert.deepEqual([ns.numbers, ns.numbersNotChecked], [numbers, notChecked], `${l}: the fifth line verbatim`);
}
const frNs = msgs.fr!.AdminVoiceCounts! as { numbers: string; numbersNotChecked: string };
assert.equal(formatStaleNumbersLine(frNs, 3), "Numéros : 3 enregistrés chez nous que l'opérateur ne liste plus", "a count");
assert.equal(formatStaleNumbersLine(frNs, 0), "Numéros : 0 enregistrés chez nous que l'opérateur ne liste plus", "a checked zero is a zero");
assert.equal(formatStaleNumbersLine(frNs, null), "Numéros : vérification non faite au dernier passage", "skipped → the sentence, never a number");
assert.ok(!/\d/.test(formatStaleNumbersLine(frNs, null)), "skipped: no digit at all (never a stale zero)");
// The SIXTH value: an ICU plural through next-intl, per locale.
const RETIRING = {
  fr: [
    [0, "Modèles : 0 compte avec un modèle enregistré qu’OpenAI va retirer"],
    [1, "Modèles : 1 compte avec un modèle enregistré qu’OpenAI va retirer"],
    [3, "Modèles : 3 comptes avec un modèle enregistré qu’OpenAI va retirer"],
  ],
  en: [
    [0, "Models: 0 accounts with a stored model OpenAI is retiring"],
    [1, "Models: 1 account with a stored model OpenAI is retiring"],
    [3, "Models: 3 accounts with a stored model OpenAI is retiring"],
  ],
  he: [
    [1, "מודלים: חשבון אחד עם מודל שמור ש-OpenAI מוציאה משימוש"],
    [2, "מודלים: שני חשבונות עם מודל שמור ש-OpenAI מוציאה משימוש"],
    [3, "מודלים: 3 חשבונות עם מודל שמור ש-OpenAI מוציאה משימוש"],
  ],
} as const;
for (const [l, rows] of Object.entries(RETIRING)) {
  const template = msgs[l]!.AdminVoiceCounts!.retiringModel!;
  assert.match(template, /\{n, plural,/, `${l}: an ICU plural on {n}`);
  for (const [n, want] of rows) assert.equal(formatRetiringModelLine(template, n, l), want, `${l} n=${n}`);
}
assert.equal(
  formatRetiringModelLine(msgs.fr!.AdminVoiceCounts!.retiringModel!, 2),
  "Modèles : 2 comptes avec un modèle enregistré qu’OpenAI va retirer",
  "the admin console's default locale is fr",
);
// The SEVENTH value: the fallback-config uses in the last 30 days, an ICU plural.
const FALLBACKS = {
  fr: [
    [0, "Configuration de secours : 0 utilisation sur les 30 derniers jours"],
    [1, "Configuration de secours : 1 utilisation sur les 30 derniers jours"],
    [4, "Configuration de secours : 4 utilisations sur les 30 derniers jours"],
  ],
  en: [
    [0, "Fallback config: 0 uses in the last 30 days"],
    [1, "Fallback config: 1 use in the last 30 days"],
    [4, "Fallback config: 4 uses in the last 30 days"],
  ],
  he: [
    [1, "תצורת גיבוי: שימוש אחד ב-30 הימים האחרונים"],
    [2, "תצורת גיבוי: שני שימושים ב-30 הימים האחרונים"],
    [4, "תצורת גיבוי: 4 שימושים ב-30 הימים האחרונים"],
  ],
} as const;
for (const [l, rows] of Object.entries(FALLBACKS)) {
  const template = msgs[l]!.AdminVoiceCounts!.configFallbacks!;
  assert.match(template, /\{n, plural,/, `${l}: an ICU plural on {n}`);
  for (const [n, want] of rows) assert.equal(formatConfigFallbacksLine(template, n, l), want, `${l} n=${n}`);
}
assert.equal(CONFIG_FALLBACKS_WINDOW_DAYS, 30, "the window the copy names");
// The EIGHTH value: stored language rows dropping a default language (expected 0).
{
  const d = defaultEngineLanguages();
  assert.equal(rowsDroppingDefaultLanguages(d), 0, "the defaults drop nothing");
  assert.equal(rowsDroppingDefaultLanguages({ ...d, openai: { ...d.openai, "mock-model": ["fr", "en"] } }), 1, "an OpenAI model row without he → 1 (sensor)");
  assert.equal(rowsDroppingDefaultLanguages({ ...d, openai: { ...d.openai, "mock-model": ["fr", "en", "he", "es"] } }), 0, "a row ADDING a language drops nothing");
  assert.equal(rowsDroppingDefaultLanguages({ ...d, openai: { "*": ["fr", "en"] } }), 1, "the engine's own * without he → 1");
  assert.equal(rowsDroppingDefaultLanguages({ ...d, xai: { ...d.xai, "mock-grok": ["en"] } }), 1, "a Grok row without fr → 1");
  assert.equal(rowsDroppingDefaultLanguages({ ...d, xai: { ...d.xai, "mock-grok": ["fr", "en"] } }), 0, "a Grok row without he: he is no Grok default");
  assert.equal(
    rowsDroppingDefaultLanguages({ openai: { "*": ["fr", "en", "he"], a: ["fr"], b: ["he"] }, gemini: d.gemini, xai: d.xai }),
    2,
    "one per row",
  );
}
const LANG_ROWS = {
  fr: [
    [0, "Langues : 0 ligne enregistrée retire une langue par défaut (attendu : 0)"],
    [2, "Langues : 2 lignes enregistrées retirent une langue par défaut (attendu : 0)"],
  ],
  en: [
    [0, "Languages: 0 stored rows drop a default language (expected 0)"],
    [1, "Languages: 1 stored row drops a default language (expected 0)"],
  ],
  he: [
    [1, "שפות: שורה שמורה אחת משמיטה שפת ברירת מחדל (צפוי: 0)"],
    [2, "שפות: שתי שורות שמורות משמיטות שפת ברירת מחדל (צפוי: 0)"],
    [3, "שפות: 3 שורות שמורות משמיטות שפת ברירת מחדל (צפוי: 0)"],
  ],
} as const;
const LANG_INVALID = {
  fr: "Langues : la table enregistrée est invalide, valeurs par défaut en vigueur",
  en: "Languages: the stored table is invalid, defaults in force",
  he: "שפות: הטבלה השמורה אינה תקינה, ברירות המחדל בתוקף",
} as const;
for (const [l, rows] of Object.entries(LANG_ROWS)) {
  const ns = msgs[l]!.AdminVoiceCounts! as { languageRows: string; languageRowsInvalid: string };
  assert.match(ns.languageRows, /\{n, plural,/, `${l}: an ICU plural on {n}`);
  for (const [n, want] of rows) assert.equal(formatLanguageRowsLine(ns, { state: "ok", n }, l), want, `${l} n=${n}`);
  // The invalid table: its own sentence, verbatim, with NO digit (never a 0).
  const inv = formatLanguageRowsLine(ns, { state: "invalid" }, l);
  assert.equal(inv, LANG_INVALID[l as keyof typeof LANG_INVALID], `${l}: the invalid state verbatim`);
  assert.ok(!/\d/.test(inv), `${l}: the invalid state carries no number`);
}
assert.ok(isLanguageRowsValue({ state: "ok", n: 0 }) && isLanguageRowsValue({ state: "ok", n: 2 }) && isLanguageRowsValue({ state: "invalid" }));
for (const bad of [0, null, {}, { state: "ok" }, { state: "ok", n: -1 }, { state: "ok", n: 1.5 }, { state: "ok", n: "1" }, { state: "invalid", n: 0 }, { state: "other" }, { state: "ok", n: 0, rows: [] }]) {
  assert.equal(isLanguageRowsValue(bad), false, JSON.stringify(bad));
}
// The body: 4 voice counts + the fifth to the eighth, exactly eight keys.
assert.deepEqual([...VOICE_COUNTS_RESPONSE_KEYS], [...VOICE_COUNT_KEYS, "staleNumbers", "retiringModel", "configFallbacks30d", "languageRows"]);
assert.ok(isVoiceCountsResponse({ ...counts, staleNumbers: 2, retiringModel: 0, configFallbacks30d: 0, languageRows: { state: "ok", n: 0 } }));
assert.ok(isVoiceCountsResponse({ ...counts, staleNumbers: null, retiringModel: 3, configFallbacks30d: 5, languageRows: { state: "invalid" } }));
const full = { staleNumbers: 2, retiringModel: 0, configFallbacks30d: 0, languageRows: { state: "ok", n: 0 } };
for (const bad of [
  counts, // the 4-key body alone
  { ...counts, staleNumbers: 2 }, // the five-key body (no sixth value)
  { ...counts, staleNumbers: 2, retiringModel: 0 }, // the six-key body (no seventh value)
  { ...counts, staleNumbers: 2, retiringModel: 0, configFallbacks30d: 0 }, // the seven-key body (no eighth value)
  { ...counts, ...full, languageRows: 0 }, // a bare number: the invalid state could not be told apart
  { ...counts, ...full, languageRows: { state: "ok", n: -1 } },
  { ...counts, ...full, languageRows: { state: "invalid", n: 0 } },
  { ...counts, ...full, staleNumbers: -1 },
  { ...counts, ...full, staleNumbers: 1.5 },
  { ...counts, ...full, staleNumbers: "2" },
  { ...counts, ...full, staleNumbers: [] },
  { ...counts, ...full, numbers: ["+15550000001"] },
  { ...counts, ...full, retiringModel: -1 },
  { ...counts, ...full, retiringModel: 1.5 },
  { ...counts, ...full, retiringModel: null },
  { ...counts, ...full, retiringModel: "1" },
  { ...counts, ...full, models: ["mock-model"] },
  { ...counts, ...full, configFallbacks30d: -1 },
  { ...counts, ...full, configFallbacks30d: 0.5 },
  { ...counts, ...full, configFallbacks30d: null },
  { ...counts, ...full, configFallbacks30d: "3" },
  { nonWarmStyle: 1, noStoredVoice: 2, voiceIdDrift: 3, ...full },
]) assert.equal(isVoiceCountsResponse(bad), false, JSON.stringify(bad));
console.log("ok: FR line verbatim, EN/HE same placeholders, formatter, response shape (4 counts + the fifth: a count or « not checked »)");

// ── 4. The import graph ─────────────────────────────────────────────────
const SRC = /\.(ts|tsx|js|jsx|mjs)$/;
function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (SRC.test(name) && !name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}
const files = ["app", "lib", "components", "i18n"].filter((d) => existsSync(path.join(ROOT, d))).flatMap((d) => walk(path.join(ROOT, d), []));
for (const name of readdirSync(ROOT)) if (SRC.test(name)) files.push(path.join(ROOT, name));
const known = new Set(files);
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
const source = new Map(files.map((f) => [f, readFileSync(f, "utf8")]));
const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["']([^"']+)["']/g;
function resolveSpec(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = path.join(ROOT, spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
  else return null;
  for (const c of [base, ...[".ts", ".tsx", ".js", ".jsx", ".mjs"].map((e) => base + e), ...["index.ts", "index.tsx", "index.js"].map((i) => path.join(base, i))]) {
    if (known.has(c)) return c;
  }
  return null;
}
const edges = new Map<string, string[]>();
for (const f of files) {
  const out: string[] = [];
  for (const m of stripComments(source.get(f)!).matchAll(IMPORT_RE)) {
    const r = resolveSpec(f, m[1]!);
    if (r) out.push(r);
  }
  edges.set(f, out);
}
function reach(entry: string): Set<string> {
  const seen = new Set<string>([entry]);
  const stack = [entry];
  while (stack.length) {
    for (const n of edges.get(stack.pop()!) ?? []) {
      if (seen.has(n)) continue;
      seen.add(n);
      stack.push(n);
    }
  }
  return seen;
}
const SERVER = path.join(ROOT, "lib/admin/voice-counts.ts");
const POLICY = path.join(ROOT, "lib/admin/voice-counts-policy.ts");
const LINE = path.join(ROOT, "app/admin/voice-counts-line.tsx");
const DB = path.join(ROOT, "lib/db/index.ts");
assert.ok(known.has(SERVER) && known.has(POLICY) && known.has(LINE) && known.has(DB));
assert.ok(reach(SERVER).has(DB), "the walker follows the server module down to lib/db");
const ENTRY = /^(page|layout|route|template|default|loading|error|global-error|not-found|forbidden|unauthorized|opengraph-image|twitter-image|icon|apple-icon|sitemap|robots|manifest)\.(ts|tsx|js|jsx)$/;
const entries = files.filter((f) => (rel(f).startsWith("app/") && ENTRY.test(path.basename(f))) || /^(proxy|middleware|instrumentation)\.ts$/.test(rel(f)));
assert.ok(entries.length > 50, `entries found: ${entries.length}`);
const reaching = entries.filter((e) => reach(e).has(SERVER)).map(rel).sort();
assert.deepEqual(reaching, ["app/api/admin/voice-counts/route.ts"], "only the admin route reaches the counts query");
assert.ok(entries.filter((e) => reach(e).has(LINE)).map(rel).includes("app/admin/page.tsx"), "the admin page renders the line");
const isClient = (f: string) => /^\s*(?:(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)\s*)*["']use client["']/.test(source.get(f)!);
assert.ok(isClient(LINE), "the line is a client module (detector works)");
for (const c of files.filter(isClient)) assert.ok(!reach(c).has(SERVER), `client module ${rel(c)} reaches lib/admin/voice-counts.ts`);
assert.deepEqual([...reach(LINE)].map(rel).sort(), [
  "app/admin/voice-counts-line.tsx",
  "lib/admin/retiring-model-line.ts",
  "lib/admin/voice-counts-policy.ts",
]);
assert.deepEqual(edges.get(path.join(ROOT, "lib/admin/retiring-model-line.ts")), [], "the sixth segment's formatter imports no repo module");
assert.deepEqual(edges.get(POLICY), [], "the policy is import-free");
console.log(`ok: ${entries.length} entries walked; only the admin route reaches the counts query; no client module does`);
