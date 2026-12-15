// No user-facing copy claims « we don't keep your voice / words », « never the
// address itself » or « not recorded » (VP 15/12, after tamaraVlad's audit:
// the worker's SDK logs may carry the caller's words, platform request logs
// hold client IPs). The pattern list lives in ./false-retention-claims.ts.
//
// Scanned: every string leaf of messages/**/*.json (app + vox + vox/calls), and
// every string literal of lib/marketing/landings/*.ts and content/vox-legal.ts
// (the vox legal / privacy pages).

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

import { FALSE_RETENTION_CLAIMS, retentionClaimOffenders } from "./false-retention-claims";

const ROOT = path.resolve(__dirname, "..", "..");

type CopyString = { file: string; where: string; text: string };
type Offender = CopyString & { claims: string[] };

/**
 * Known matches that are NOT a retention claim about the caller, or that an open
 * PR already removes. Each entry must still match (a stale entry is RED), so the
 * list shrinks as the copy is fixed.
 */
const PRIVACY_TRANSCRIPT_FR =
  " : le numéro de l'appelant, la date, la durée, la transcription de la conversation et son résumé, les temps de réponse mesurés. Nous ne conservons pas l'enregistrement audio des appels : seule la transcription est gardée.";
const PRIVACY_TRANSCRIPT_EN =
  ": the caller's number, the date, the duration, the transcript of the conversation and its summary, the measured response times. We do not keep the audio recording of calls: only the transcript is kept.";

const PRIVACY_DELETION_FR =
  "Les données de votre compte et de vos appels sont conservées tant que votre compte existe ; il n'y a pas d'effacement automatique avant cela. Quand vous supprimez votre compte, vos agents, leurs numéros, vos appels, leurs transcriptions et leurs résumés sont supprimés. Trois traces subsistent, sans lien avec votre identité : une empreinte irréversible de votre adresse e-mail (elle ne permet pas de la relire), afin qu'un essai gratuit ne soit accordé qu'une fois par adresse ; le registre technique des numéros de téléphone attribués puis rendus ; des événements techniques détachés de votre compte.";
const PRIVACY_DELETION_EN =
  "Your account data and your call data are kept for as long as your account exists; there is no automatic deletion before then. When you delete your account, your agents, their numbers, your calls, their transcripts and their summaries are deleted. Three traces remain, with no link to your identity: an irreversible fingerprint of your e-mail address (it cannot be read back), so that a free trial is granted only once per address; the technical register of the phone numbers assigned and then released; technical events detached from your account.";

const ALLOWED: ReadonlyArray<{ file: string; where: string; reason: string }> = [
  // pending the vox privacy PR (VP 15/12: « une empreinte de votre adresse e-mail, qui ne permet pas de la relire »): that PR removes this entry
  { file: "content/vox-legal.ts", where: PRIVACY_DELETION_FR, reason: "vox privacy page, after deletion (fr): « empreinte irréversible »" },
  // pending the vox privacy PR: that PR removes this entry
  { file: "content/vox-legal.ts", where: PRIVACY_DELETION_EN, reason: "vox privacy page, after deletion (en twin)" },
  // pending the vox privacy PR (VP 15/12): that PR removes this entry
  { file: "content/vox-legal.ts", where: PRIVACY_TRANSCRIPT_FR, reason: "vox privacy page (fr), pinned by vox-legal.test.ts" },
  // pending the vox privacy PR (VP 15/12): that PR removes this entry
  { file: "content/vox-legal.ts", where: PRIVACY_TRANSCRIPT_EN, reason: "vox privacy page (en twin of the same sentence)" },
  {
    file: "messages/fr.json",
    where: "DashboardNav.previewNote",
    reason: "the dashboard's sample-data preview: nothing the visitor clicks there is saved; not a claim about calls, voice or addresses",
  },
  {
    file: "messages/vox/calls/en.json",
    where: "VoxCalls.list.unknownAgent",
    reason: "a data-missing label (« Not recorded » = no agent name on the row), not a retention claim",
  },
  {
    file: "messages/vox/calls/en.json",
    where: "VoxCalls.detail.durationUnknown",
    reason: "a data-missing label (« not recorded » = no duration on the row), not a retention claim",
  },
];

function jsonLeaves(o: unknown, at: string[] = []): Array<{ where: string; text: string }> {
  if (typeof o === "string") return [{ where: at.join("."), text: o }];
  if (Array.isArray(o)) return o.flatMap((v, i) => jsonLeaves(v, [...at, String(i)]));
  if (o && typeof o === "object") return Object.entries(o).flatMap(([k, v]) => jsonLeaves(v, [...at, k]));
  return [];
}

/** Every string literal / template text in a TS source; `where` is the text itself. */
function tsStrings(source: string): string[] {
  const sf = ts.createSourceFile("copy.ts", source, ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) out.push(n.text);
    else if (ts.isTemplateExpression(n)) {
      out.push(n.head.text);
      for (const s of n.templateSpans) out.push(s.literal.text);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

function files(dir: string, ext: string, recursive: boolean): string[] {
  return readdirSync(path.join(ROOT, dir), { recursive, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(ext))
    .map((e) => path.relative(ROOT, path.join(e.parentPath, e.name)))
    .sort();
}

function collect(override?: (file: string, text: string) => string): CopyString[] {
  const read = (f: string) => {
    const raw = readFileSync(path.join(ROOT, f), "utf8");
    return override ? override(f, raw) : raw;
  };
  const out: CopyString[] = [];
  for (const f of files("messages", ".json", true)) {
    for (const l of jsonLeaves(JSON.parse(read(f)))) out.push({ file: f, where: l.where, text: l.text });
  }
  for (const f of [...files("lib/marketing/landings", ".ts", false), "content/vox-legal.ts"]) {
    for (const s of tsStrings(read(f))) out.push({ file: f, where: s, text: s });
  }
  return out;
}

function offenders(strings: CopyString[]): Offender[] {
  return strings
    .map((s) => ({ ...s, claims: retentionClaimOffenders(s.text) }))
    .filter((o) => o.claims.length > 0 && !ALLOWED.some((a) => a.file === o.file && a.where === o.where));
}

// ── 1. Presence controls: the scan reads every source it claims to read ──────
const all = collect();
const seenFiles = new Set(all.map((s) => s.file));
for (const f of ["messages/fr.json", "messages/en.json", "messages/he.json", "messages/vox/fr.json", "messages/vox/en.json", "messages/vox/calls/en.json", "lib/marketing/landings/sales.ts", "lib/marketing/landings/connect.ts", "content/vox-legal.ts"]) {
  assert.ok(seenFiles.has(f), `presence: ${f} is scanned`);
}
assert.ok(all.some((s) => s.file === "lib/marketing/landings/sales.ts" && s.text.startsWith("On ne peut pas écouter les appels aujourd'hui")), "presence: the sales FAQ « listen » answer (fr) is read");
assert.ok(all.some((s) => s.where === "Vox.tryAgent.voice.tip.record"), "presence: the try card's record line is read");
assert.ok(FALSE_RETENTION_CLAIMS.length >= 13, "the pattern list is loaded");
console.log(`✓ presence: ${all.length} strings from ${seenFiles.size} files`);

// ── 2. The rule: no forbidden claim outside the allow-list ───────────────────
const found = offenders(all);
assert.deepEqual(
  found.map((o) => `${o.file} ${o.where}: ${o.claims.join(", ")}`),
  [],
  "a page claims the voice / words / address are not kept, or that something is not recorded (VP 15/12): say what is processed and kept instead",
);
for (const a of ALLOWED) {
  const hit = all.find((s) => s.file === a.file && s.where === a.where);
  assert.ok(hit && retentionClaimOffenders(hit.text).length > 0, `stale allow-list entry (no longer matches, remove it): ${a.file} ${a.where}`);
}
console.log(`✓ no false retention claim in the copy (${ALLOWED.length} allow-listed, each still matching)`);

// ── 3. Mutants ───────────────────────────────────────────────────────────────
const OLD_RECORD_FR = "Nous ne conservons ni votre voix ni vos mots : ils sont traités en direct, y compris par nos fournisseurs de voix, pour vous répondre. Nous gardons la date et la durée de l'essai, au plus {days} jours.";
const OLD_RECORD_EN = "We don't keep your voice or your words: they are processed live, including by our voice suppliers, to answer you. We keep the try's date and length, for at most {days} days.";

function withLeaf(file: string, keyPath: string, edit: (old: string) => string) {
  return (f: string, raw: string) => {
    if (f !== file) return raw;
    const json = JSON.parse(raw) as Record<string, unknown>;
    const keys = keyPath.split(".");
    let o = json as Record<string, unknown>;
    for (const k of keys.slice(0, -1)) o = o[k] as Record<string, unknown>;
    const last = keys[keys.length - 1];
    assert.equal(typeof o[last], "string", `mutant target exists: ${file} ${keyPath}`);
    o[last] = edit(o[last] as string);
    return JSON.stringify(json);
  };
}

// The old try-card sentence back (fr, then en): RED.
for (const [file, old] of [["messages/vox/fr.json", OLD_RECORD_FR], ["messages/vox/en.json", OLD_RECORD_EN]] as const) {
  const m = offenders(collect(withLeaf(file, "Vox.tryAgent.voice.tip.record", () => old)));
  assert.equal(m.length, 1, `mutant: the old try-card record line back in ${file} is RED`);
  assert.equal(m[0].where, "Vox.tryAgent.voice.tip.record");
}
// « jamais l'adresse elle-même » back in tip.kept: RED.
{
  const m = offenders(collect(withLeaf("messages/vox/fr.json", "Vox.tryAgent.voice.tip.kept", (s) => s.replace("connexion,", "connexion, jamais l'adresse elle-même,"))));
  assert.deepEqual(m.map((o) => o.claims), [["jamais l'adresse"]], "mutant: « jamais l'adresse elle-même » back in tip.kept is RED");
}
// The same with a curly apostrophe: still RED.
assert.deepEqual(retentionClaimOffenders("jamais l’adresse elle-même"), ["jamais l'adresse"], "mutant: a curly apostrophe does not dodge the rule");
// A landing string with « Rien n'est enregistré »: RED (proves the TS scan is a sensor).
{
  const m = offenders(collect((f, raw) => (f === "lib/marketing/landings/sales.ts" ? raw.replace("On ne peut pas écouter les appels aujourd'hui", "Rien n'est enregistré aujourd'hui") : raw)));
  assert.equal(m.length, 1, "mutant: « Rien n'est enregistré » in a landing string is RED");
  assert.equal(m[0].file, "lib/marketing/landings/sales.ts");
}
// « seule la transcription » in a new privacy sentence (not the allow-listed one): RED.
{
  const m = offenders(collect((f, raw) => (f === "content/vox-legal.ts" ? raw.replace("seule la transcription est gardée.\",", "seule la transcription est gardée. Seule la transcription reste.\",") : raw)));
  assert.deepEqual(m.map((o) => [o.file, o.claims]), [["content/vox-legal.ts", ["seule la transcription"]]], "mutant: an edited privacy sentence leaves the allow-list and is RED");
}
// A harmless sentence with « voix »: not flagged.
assert.deepEqual(retentionClaimOffenders("Pendant l'essai, votre voix est traitée en direct par nos fournisseurs de voix."), [], "a harmless « voix » sentence is not flagged");
assert.deepEqual(retentionClaimOffenders("Choisissez la voix de votre agent."), [], "a harmless « voix » sentence is not flagged");
// The allow-list does not hide a new claim in the same file.
{
  const m = offenders(collect(withLeaf("messages/fr.json", "DashboardNav.previewTry", () => "Essayer : rien n'est enregistré.")));
  assert.equal(m.length, 1, "mutant: a new claim in a file with an allow-listed key is still RED");
}
console.log("✓ mutants: old try-card line (fr, en), « jamais l'adresse » in tip.kept, curly apostrophe, a landing string, an edited privacy sentence, a new key beside an allowed one: RED; harmless « voix »: clean");

// The fingerprint patterns (VP 15/12), each proven on its own, and scoped: an action that « is irreversible » is not a claim.
for (const [text, id] of [
  ["nous gardons une empreinte irréversible de votre adresse e-mail", "empreinte irréversible"],
  ["une empreinte non réversible de votre adresse de connexion", "empreinte irréversible"],
  ["we keep a one-way fingerprint of your connection address", "irreversible fingerprint"],
  ["an irreversible fingerprint of your e-mail address", "irreversible fingerprint"],
] as const) {
  assert.deepEqual(retentionClaimOffenders(text), [id], `the « ${id} » pattern catches: ${text}`);
}
for (const text of ["Supprimer la campagne ? Cette action est irréversible.", "Deleting your account is irreversible.", "une empreinte de votre adresse de connexion, qui ne permet pas de la relire"]) {
  assert.deepEqual(retentionClaimOffenders(text), [], `not a retention claim: ${text}`);
}
console.log("✓ the fingerprint patterns: 4 phrasings caught; « action irréversible » and the approved wording pass");
