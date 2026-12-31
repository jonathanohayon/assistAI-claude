// The vox claims (VP-approved draft, 14/12): every behaviour sentence of the
// vox copy says what the worker does, per role. One guard per row group, each
// shown to fail on a planted mutant:
//   M1–M6  the holding line exists ONLY when Tamara lends her voice (worker
//          src/holding-line.ts:39-43: "realtime" → skip); in lead there is
//          none (the caller hears a short silence, then the answer); the
//          OpenAPI document says so (x-tamara-hold-modes = ["voice"]);
//   M7     the request's `language` field: ONE text (contract-facts.ts
//          voxLanguageFieldText) for /fonctionnement AND the OpenAPI document;
//   M8     one POST per caller turn (voice) / each time Tamara decides to ask
//          (lead): no unqualified « par tour » / "per turn";
//   M9     « no transcription chain » / « voice to voice » is the LEAD role's;
//   C1–H10 no vox copy promises Hebrew SPEECH in voice mode (the TTS speaks
//          the account's language, worker agent.ts:827); /aide's hold table
//          names the TEXT, never what Tamara « dit » / "says";
//   U1     where we host: said ONCE (tech.hosting), pinned, servers + database
//          only; no other vox string says where we host;
//   C7     the mic test is promised only where the switch gates it.
// Messages + server renders + source reads only: no browser, no DB, no
// network. Mock data only.
// Run with:  npx tsx scripts/tests/vox-claims.test.ts
import "./lib/site-render-harness";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { StartGuide } from "../../app/vox-site/[locale]/aide/demarrer/StartGuide";
import { CALLER_HEBREW_LANGUAGE as HELP_HEBREW, REQUEST_METHOD, voxHelpFacts } from "../../app/vox-site/[locale]/aide/help-contract";
import { voxOpenApi } from "../../app/vox-site/[locale]/aide/openapi";
import { CALLER_HEBREW_LANGUAGE, VOX_HOLD_MODES, voxLanguageFieldText } from "../../components/vox/contract-facts";
import { VOX_MESSAGES, voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { ContractSection } from "../../components/vox/sections";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { CLIENT_AGENT_MODES } from "../../lib/tools/contract";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;");
const inIntl = (locale: VoxLocale, node: ReactNode) => renderToStaticMarkup(h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, node));

/** Every string of a message tree, as [dotted key, value]. */
function flat(o: unknown, p = ""): [string, string][] {
  if (typeof o === "string") return [[p, o]];
  if (o && typeof o === "object") return Object.entries(o).flatMap(([k, v]) => flat(v, p ? `${p}.${k}` : k));
  return [];
}
const sentences = (v: string) => v.split(/(?<=[.!?])\s+/);
const clauses = (v: string) => v.split(/[.;:]/);
/** The voice role named in words ("Tamara only lends her voice"). */
const VOICE = /prête (?:seulement )?sa voix|prêtez sa voix|lends? her voice|voix seule|voice[- ]only/i;
const LEAD = /\bmène\b|\bleads?\b/i;
const at = (m: unknown, key: string) => key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], m) as string;
const V = (l: VoxLocale) => VOX_MESSAGES[l] as unknown;

let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
};

// ── M1–M6: the holding line is the voice role's ──────────────────────────────
const HOLD = /phrase d['’]attente|holding line|hold phrase/i;
const NO_HOLD = /pas de phrase d['’]attente|no holding line/i;
/** A sentence that gives the lead role a holding line (it names the line and lead, and does not deny it). */
const leadHoldOffenders = (tree: unknown): string[] =>
  flat(tree).flatMap(([k, v]) => sentences(v).filter((s) => HOLD.test(s) && LEAD.test(s) && !NO_HOLD.test(s)).map((s) => `${k}: ${s}`));
/** The keys that describe the holding line itself: each names the voice role. */
const HOLD_KEYS = ["Vox.limits.hold", "Vox.timing.hold", "Vox.settings.holdValue", "Vox.help.limits.body", "Vox.help.limits.holdBody", "Vox.start.caller.hold"];
const holdRoleOffenders = (tree: unknown): string[] => HOLD_KEYS.filter((k) => !VOICE.test(at(tree, k) ?? ""));
/** VP's lead wording: the full sentence where the lead case is told, the short form in the tables. */
const LEAD_FULL: Record<VoxLocale, string> = {
  fr: "Quand Tamara mène, elle peut dire un mot d'attente pendant qu'elle interroge votre agent.",
  en: "When Tamara leads, she may say a few words while she asks your agent.",
};
const LEAD_SHORT: Record<VoxLocale, string> = { fr: "quand Tamara mène, elle peut dire un mot d'attente pendant qu'elle interroge votre agent", en: "when Tamara leads, she may say a few words while she asks your agent" };
const leadWordingOffenders = (tree: unknown, l: VoxLocale): string[] => {
  const out: string[] = [];
  for (const k of ["Vox.help.limits.body", "Vox.start.caller.hold"]) if (!(at(tree, k) ?? "").includes(LEAD_FULL[l])) out.push(`${k}: no full lead sentence`);
  for (const k of ["Vox.timing.holdWhat", "Vox.settings.holdNote"]) if (!(at(tree, k) ?? "").toLowerCase().includes(LEAD_SHORT[l].toLowerCase())) out.push(`${k}: no short lead form`);
  for (const [k, v] of flat(tree)) if (/parle elle-même|speaks herself/i.test(v)) out.push(`${k}: the replaced wording`);
  return out;
};
// M6 (deleted): the hold delay counted from when she decides to ask the agent.
const M6 = /partent du moment où elle décide|start when she decides to ask/i;

for (const l of VOX_LOCALES) {
  check(`${l}: M1–M6 no holding line in lead; each holding-line key names the voice role; VP's lead wording; M6 gone`, () => {
    assert.deepEqual(leadHoldOffenders(V(l)), []);
    assert.deepEqual(holdRoleOffenders(V(l)), []);
    assert.deepEqual(leadWordingOffenders(V(l), l), []);
    assert.deepEqual(flat(V(l)).filter(([, v]) => M6.test(v)).map(([k]) => k), []);
  });
}
check("M1–M6 mutants: the old copy is RED", () => {
  const fr = structuredClone(VOX_MESSAGES.fr) as { Vox: Record<string, Record<string, unknown>> };
  const oldBody =
    "Sans réponse après {hold}, Tamara dit une courte phrase d'attente : toujours la même dans une langue donnée, jamais deux tours de suite (quand Tamara mène, seulement si un moteur de voix est configuré). Quand Tamara mène, les {hold} de la phrase d'attente partent du moment où elle décide d'interroger votre agent.";
  assert.ok(leadHoldOffenders({ Vox: { help: { limits: { body: oldBody } } } }).length >= 2, "the old /aide body (lead clause + M6)");
  assert.ok(M6.test(oldBody), "M6's sentence is seen");
  assert.equal(leadHoldOffenders({ k: "Quand Tamara mène, Tamara dit une courte phrase d'attente." }).length, 1, "a planted lead holding line");
  (fr.Vox.limits as Record<string, string>).hold = "phrase d'attente, si votre agent n'a pas encore répondu";
  assert.deepEqual(holdRoleOffenders(fr), ["Vox.limits.hold"], "the old figure label (no role)");
  (fr.Vox.timing as Record<string, string>).holdWhat = "Tamara dit une courte phrase d'attente ; votre agent peut encore répondre. Quand Tamara mène, elle parle elle-même.";
  assert.ok(leadWordingOffenders(fr, "fr").length >= 2, "the replaced « elle parle elle-même » wording, without the short form");
});

// M1 in the contract document: x-tamara-hold-modes.
const holdModesOffenders = (doc: Record<string, unknown>): string[] => {
  const hold = doc["x-tamara-hold-modes"] as unknown;
  const modes = doc["x-tamara-modes"] as readonly string[];
  const out: string[] = [];
  if (JSON.stringify(hold) !== JSON.stringify(["voice"])) out.push(`hold modes ${JSON.stringify(hold)} ≠ ["voice"]`);
  if (!Array.isArray(hold) || !hold.every((m) => modes.includes(m))) out.push("a hold mode that is not a mode");
  return out;
};
check("M1: the OpenAPI document's x-tamara-hold-modes = [\"voice\"] (VOX_HOLD_MODES), a subset of x-tamara-modes", () => {
  assert.deepEqual([...VOX_HOLD_MODES], ["voice"]);
  assert.ok(VOX_HOLD_MODES.every((m) => (CLIENT_AGENT_MODES as readonly string[]).includes(m)), "a real mode");
  for (const l of VOX_LOCALES) assert.deepEqual(holdModesOffenders(voxOpenApi(voxHelpFacts, REQUEST_METHOD, l)), [], l);
  // Mutants: a lead holding line in the document, a mode that does not exist.
  assert.equal(holdModesOffenders(voxOpenApi({ ...voxHelpFacts, holdModes: ["voice", "lead"] }, REQUEST_METHOD)).length, 1, "planted [\"voice\",\"lead\"] is RED");
  assert.equal(holdModesOffenders(voxOpenApi({ ...voxHelpFacts, holdModes: ["relay"] }, REQUEST_METHOD)).length, 2, "planted [\"relay\"] is RED");
});

// ── M7: the language field, one source ───────────────────────────────────────
type Doc = { paths: Record<string, Record<string, { requestBody: { content: Record<string, { schema: { properties: Record<string, { description?: string }> } }> } }>> };
const languageDescription = (doc: Doc): string | undefined => {
  const op = Object.values(doc.paths)[0][REQUEST_METHOD.toLowerCase()];
  return op.requestBody.content["application/json"].schema.properties.language?.description;
};
/** A source that types the language field's words instead of reading voxLanguageFieldText. */
const typedLanguageTwin = (src: string) => /langue principale|main language|parle hébreu|speaks Hebrew/i.test(src.replace(/\/\/.*$/gm, ""));
check("M7: /fonctionnement's contract row and the OpenAPI description are voxLanguageFieldText(locale), the ONE source", () => {
  assert.equal(HELP_HEBREW, CALLER_HEBREW_LANGUAGE, "help-contract re-exports contract-facts' constant");
  for (const l of VOX_LOCALES) {
    const text = voxLanguageFieldText(l);
    assert.ok(text.startsWith(`"${CALLER_HEBREW_LANGUAGE}" `), `${l}: the text carries the constant`);
    assert.equal(text, l === "fr" ? `"he" si l'appelant parle hébreu, sinon la langue principale du compte.` : `"he" if the caller speaks Hebrew, otherwise the account's main language.`, `${l}: VP's words`);
    assert.equal(languageDescription(voxOpenApi(voxHelpFacts, REQUEST_METHOD, l) as unknown as Doc), text, `${l}: the OpenAPI description`);
    const row = /<code>language<\/code>[\s\S]*?<\/tr>/.exec(inIntl(l, h(ContractSection, { locale: l, n: 1, tabl: 1 })))?.[0] ?? "";
    assert.ok(row.includes(esc(text)), `${l}: the /fonctionnement contract row`);
  }
  assert.notEqual(voxLanguageFieldText("fr"), voxLanguageFieldText("en"), "the document follows the locale");
  for (const f of ["app/vox-site/[locale]/aide/openapi.ts", "components/vox/sections.tsx"]) {
    const src = read(f);
    assert.match(src, /voxLanguageFieldText\(locale\)/, `${f}: reads the one source`);
    assert.ok(!typedLanguageTwin(src), `${f}: no typed twin`);
  }
  assert.ok(typedLanguageTwin(`description: "the account's main language"`), "mutant: a typed twin in openapi.ts is RED");
  assert.match(read("app/vox-site/[locale]/aide/contrat/route.ts"), /voxOpenApi\(undefined, undefined, locale\)/, "the route passes its locale");
});

// ── M8: one POST per caller turn (voice) / each time Tamara decides (lead) ───
const PER_TURN = /\bpar tour\b|à chaque tour|\bper turn\b|on every turn|every caller turn/i;
// C4 (VP: left as is): the hero's measured response time, « à chaque tour de chaque appel ».
const PER_TURN_ALLOWED = ["Vox.hero.lede"];
const perTurnOffenders = (tree: unknown): string[] =>
  flat(tree)
    .filter(([k]) => !PER_TURN_ALLOWED.includes(k))
    .flatMap(([k, v]) => clauses(v).filter((c) => PER_TURN.test(c) && !VOICE.test(c)).map((c) => `${k}: ${c.trim()}`));
for (const l of VOX_LOCALES) {
  check(`${l}: M8 no unqualified per-turn POST; the h1 and the contract titles`, () => {
    assert.deepEqual(perTurnOffenders(V(l)), []);
    const m = V(l);
    // VP 14/12: the h1 has no « par tour »; the contract SECTION (full and short) is « Le contrat ».
    assert.equal(at(m, "Vox.pages.how.h1"), l === "fr" ? "Un POST signé, un JSON en retour" : "A signed POST, a JSON in return");
    assert.equal(at(m, "Vox.contract.title"), l === "fr" ? "Le contrat" : "The contract");
    assert.equal(at(m, "Vox.contractShort.title"), at(m, "Vox.contract.title"), "the short contract's title = the full one's");
    const short = at(m, "Vox.contractShort.text");
    assert.ok(VOICE.test(short) && LEAD.test(short), "the short contract names both roles");
  });
}
check("M8 mutants: the old copy is RED", () => {
  assert.equal(perTurnOffenders({ Vox: { pages: { how: { h1: "Un POST signé par tour, une voix au téléphone" } } } }).length, 1, "the old h1");
  assert.equal(perTurnOffenders({ Vox: { contract: { request: "request, on every turn" } } }).length, 1, "the old CodeBlock label");
  assert.equal(perTurnOffenders({ k: "On every caller turn, Tamara sends your agent a POST." }).length, 1, "a caller-turn claim with no role");
  assert.equal(perTurnOffenders({ k: "Identifiant de l'appel, le même à chaque tour." }).length, 1, "the old call_id row");
});

// ── M9: no transcription chain / voice to voice = the lead role ──────────────
const NO_CHAIN = /pas de (?:chaîne|étape de) transcription|sans étape de transcription|no (?:separate )?transcription|de voix à voix|voice to voice/i;
const chainOffenders = (tree: unknown): string[] =>
  flat(tree).flatMap(([k, v]) => sentences(v).filter((s) => NO_CHAIN.test(s) && !LEAD.test(s)).map((s) => `${k}: ${s}`));
for (const l of VOX_LOCALES) {
  check(`${l}: M9 every « no transcription » / « voice to voice » sentence names the lead role; tech.intro names both`, () => {
    assert.deepEqual(chainOffenders(V(l)), []);
    const intro = at(V(l), "Vox.tech.intro");
    assert.ok(LEAD.test(intro) && VOICE.test(intro), "both roles in the intro");
    assert.ok(flat(V(l)).some(([, v]) => NO_CHAIN.test(v)), "presence: the sensor still finds the lead claims");
  });
}
check("M9 mutants: the old copy is RED", () => {
  for (const old of [
    "Le moteur vocal temps réel travaille de voix à voix. Il n'y a pas de chaîne transcription, texte puis synthèse à traverser à chaque tour.",
    "No separate transcription step: it listens to the caller and answers in the agent's voice.",
    "moteur vocal temps réel, de voix à voix",
  ])
    assert.ok(chainOffenders({ k: old }).length >= 1, `RED: ${old}`);
});

// ── C1 / C2 / H1–H10: no Hebrew SPEECH in voice mode ─────────────────────────
const HE = /hébreu|hebrew|langue de l['’]appel\b(?!ant)|call['’]s language/i;
const VOICE_HOLD_KEYS = ["Vox.settings.holdValue", "Vox.settings.holdNote", "Vox.timing.holdWhat", "Vox.help.limits.holdBody", "Vox.start.caller.hold"];
const heSpeechOffenders = (tree: unknown, extra: string[] = []): string[] => {
  const out: string[] = [];
  for (const [k, v] of [...flat(tree), ...extra.map((x, i) => [`extra${i}`, x] as [string, string])])
    for (const c of clauses(v)) if (VOICE.test(c) && HE.test(c)) out.push(`${k}: ${c.trim()}`);
  for (const k of VOICE_HOLD_KEYS) if (/langue de l['’]appel\b(?!ant)|call['’]s language/i.test(at(tree, k) ?? "")) out.push(`${k}: the call's language on a voice-only line`);
  return out;
};
const C2: Record<VoxLocale, string> = { fr: "La voix de Tamara, qui dit les réponses de votre agent.", en: "Tamara's voice, saying your agent's answers." };
const H4_LABEL: Record<VoxLocale, string> = { fr: "Texte de la phrase d'attente, selon la langue de l'appelant", en: "Holding line text, by the caller's language" };
for (const l of VOX_LOCALES) {
  check(`${l}: C1/C2/H no vox copy (nor the OpenAPI document) promises Hebrew speech in voice mode; /aide's hold table says no « dit » / "says"`, () => {
    assert.deepEqual(heSpeechOffenders(V(l), [JSON.stringify(voxOpenApi(voxHelpFacts, REQUEST_METHOD, l))]), []);
    assert.equal(at(V(l), "Vox.start.caller.voice"), C2[l], "C2");
    const lim = (VOX_MESSAGES[l].Vox.help.limits as unknown) as { holdLabel: string; holdHead: Record<string, string> };
    assert.equal(lim.holdLabel, H4_LABEL[l], "H4 option A: the label names the text");
    for (const v of [lim.holdLabel, ...Object.values(lim.holdHead)]) assert.doesNotMatch(v, /\bdit\b|\bsays?\b/i, `H4: no « dit » / "says" on the table: ${v}`);
  });
}
check("C1/C2/H mutants: a Hebrew-speech promise in voice mode is RED; the C1 sentence is not", () => {
  assert.equal(heSpeechOffenders({ k: "Quand elle prête sa voix, un appelant qui parle hébreu est servi en hébreu." }).length, 1, "planted voice + Hebrew");
  const fr = structuredClone(VOX_MESSAGES.fr) as unknown as { Vox: { settings: { holdValue: string }; start: { caller: { voice: string } } } };
  fr.Vox.settings.holdValue = "dite par Tamara dans la langue de l'appel";
  assert.ok(heSpeechOffenders(fr).some((o) => o.startsWith("Vox.settings.holdValue")), "the old settings.holdValue");
  fr.Vox.start.caller.voice = "La voix de Tamara, dans la langue de l'appel, qui dit les réponses de votre agent.";
  assert.notEqual(fr.Vox.start.caller.voice, C2.fr, "the old start.caller.voice fails its pin");
  assert.match("Phrase d'attente : ce que dit Tamara", /\bdit\b/, "the old hold-table head is seen");
  for (const l of VOX_LOCALES) assert.deepEqual(heSpeechOffenders({ k: at(V(l), "Vox.home.features.languages.text") }), [], `${l}: the C1 sentence passes`);
});

// ── U1: the hosting line, ONE source, pinned; it must not grow ──────────────
// VP 14/12: WHERE our servers and database are is said in ONE place (tech.hosting), pinned here,
// and nowhere else: no other vox string names the place or "our servers / our database". The
// word « hébergement » / "hosting" stays allowed elsewhere because it means other things there: the
// closing band's « Votre agent garde son code et son hébergement » is the CUSTOMER's agent keeping
// its own hosting (the product's promise), and the legal page's description says the notice names
// the publisher and the host (French law). Neither says where WE host, so they cannot disagree.
const HOSTING_LINE: Record<VoxLocale, string> = {
  fr: "Nos serveurs et notre base de données sont hébergés en Europe (Pays-Bas).",
  en: "Our servers and our database are hosted in Europe (the Netherlands).",
};
const HOSTING_SOURCE = "Vox.tech.hosting";
const PLACE = /Pays-Bas|Netherlands|Europe|Amsterdam|France|Paris|États-Unis|United States|\bUSA?\b|Israël|Israel/i;
const OUR_HOSTING = /nos serveurs|notre base de données|our servers|our database|hébergé(?:e|s|es)? (?:en|aux?|à)(?=\s)|hosted in\b/i;
const hostingOffenders = (tree: unknown): string[] => {
  const out: string[] = [];
  for (const [k, v] of flat(tree)) {
    if (k === HOSTING_SOURCE) continue;
    if (OUR_HOSTING.test(v) && /héberg|hosted|hosting|serveur|server|base de données|database/i.test(v)) out.push(`${k}: says where we host (only ${HOSTING_SOURCE} may)`);
    else if (PLACE.test(v) && /héberg|hosted|hosting/i.test(v)) out.push(`${k}: a hosting place outside ${HOSTING_SOURCE}`);
  }
  return out;
};
for (const l of VOX_LOCALES) {
  check(`${l}: U1 where we host is said once (${HOSTING_SOURCE}), pinned, servers + database only`, () => {
    assert.equal(at(V(l), HOSTING_SOURCE), HOSTING_LINE[l]);
    assert.doesNotMatch(HOSTING_LINE[l], /sauvegarde|backup|journa|\blogs?\b|fichier|\bfiles?\b|e-?mail|enregistr|record/i, "scope: servers and database only");
    assert.deepEqual(hostingOffenders(V(l)), []);
    // The closing band keeps the product's promise (the customer's agent keeps its own hosting).
    assert.match(at(V(l), "Vox.end.text") ?? "", l === "fr" ? /garde son code et son hébergement/ : /keeps its code and its hosting/);
  });
}
check("U1 mutants: our hosting said a second time, a new place, the source reworded, are RED", () => {
  const plant = (patch: (v: Record<string, Record<string, unknown>>) => void) => {
    const fr = structuredClone(VOX_MESSAGES.fr) as unknown as { Vox: Record<string, Record<string, unknown>> };
    patch(fr.Vox);
    return hostingOffenders(fr);
  };
  assert.deepEqual(plant((v) => ((v.end as Record<string, string>).text += " Nos serveurs et notre base de données sont hébergés en Europe (Pays-Bas).")), [
    "Vox.end.text: says where we host (only Vox.tech.hosting may)",
  ]);
  assert.deepEqual(plant((v) => (v.planted = { x: "Vos données sont hébergées à Paris." })), ["Vox.planted.x: says where we host (only Vox.tech.hosting may)"]);
  assert.deepEqual(plant((v) => (v.planted = { x: "Hébergement : Amsterdam." })), ["Vox.planted.x: a hosting place outside Vox.tech.hosting"]);
  // The customer's agent's own hosting is NOT our hosting claim: allowed.
  assert.deepEqual(plant((v) => (v.planted = { x: "Votre agent garde son code et son hébergement." })), []);
  // The source reworded: the pin catches it.
  const reworded = structuredClone(VOX_MESSAGES.fr) as unknown as { Vox: { tech: { hosting: string } } };
  reworded.Vox.tech.hosting = "Nos serveurs sont hébergés en Europe.";
  assert.notEqual(at(reworded, HOSTING_SOURCE), HOSTING_LINE.fr);
});

// ── C7: the mic test is promised only where the switch gates it ──────────────
const MIC = /tes(?:te[zr]?|ting) au micro|\bau micro\b|(?:at|with) (?:the|your) mic(?:rophone)?\b|\{micLabel\}|microphone/i;
// Rendered only with the account's mic test on (lib/live-test/voice-test.ts voxMicTestEnabled):
// the home's card (FeatureGrid `micTest`) and the try card's invitation (voiceWay only when on), Path 1's
// mic step and Path 2 step 6's mic clause (s6Mic) on /aide/demarrer (StartGuide `micTest`), the agent page's « Tester au micro » block and its hint.
// #669: the try card's voice row (Vox.tryAgent.voice.*), rendered only when the home's server read
// PUBLIC_AGENT_TEST + the sample + VOICE_TRY all on (the source check below).
const MIC_GATED = [
  "Vox.home.features.mic.",
  "Vox.tryAgent.hear",
  "Vox.tryAgent.voice.",
  "Vox.start.guide.path1.s3",
  "Vox.start.guide.path2.s6Mic",
  "Vox.account.voiceStyle.mic.",
  "Vox.account.voiceStyle.voiceHintMic",
  // The set-up's last step (AgentWizard `micFirst`) and the list's card (AgentList `testCardTitle`), both off with the switch: vox-calls-paused.
  "Vox.account.wizard.number.talkFirst",
  "Vox.account.agents.answersByMic",
];
const micOffenders = (tree: unknown): string[] =>
  flat(tree)
    .filter(([k, v]) => MIC.test(v) && !MIC_GATED.some((g) => k === g || k.startsWith(g)))
    .map(([k]) => k);
for (const l of VOX_LOCALES) {
  check(`${l}: C7 no vox copy promises the mic test outside the switch-gated places`, () => {
    assert.deepEqual(micOffenders(V(l)), []);
    assert.ok(MIC.test(at(V(l), "Vox.home.features.mic.text")), "presence: the sensor reads the home card");
    assert.ok(MIC.test(at(V(l), "Vox.tryAgent.voice.limit")), "presence: the sensor reads the voice row's limit line (#669)");
  });
}
// VP 14/12: Path 2 step 6 keeps the step and « six étapes »; only its mic CLAUSE follows the switch.
// Rendered ON and OFF (fr + en): the step reads as a WHOLE sentence either way (never ends on a
// dangling connector), and the mic words show only when on.
const DANGLING = /(?:,|;|:|\bpuis|\bet|\bthen|\band|\bor|\bou)\s*$/i;
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const step6 = (l: VoxLocale, micTest: boolean): string => {
  const html = renderToStaticMarkup(
    h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale: l, messages: voxMessages(l) }, h(ToastProvider, null, h(StartGuide, { locale: l, firstN: 2, numbersOpen: false, sampleAgent: true, micTest })))),
  );
  const path2 = /data-start-path="2"[\s\S]*?<\/ol>/.exec(html)?.[0] ?? "";
  const items = [...path2.matchAll(/<li[^>]*data-numbers="(?:open|closed)"[^>]*>([\s\S]*?)<\/li>/g)].map((m) => m[1].replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&nbsp;|\u00a0/g, " ").trim());
  assert.equal(items.length, 1, `${l} micTest=${micTest}: Path 2 step 6 rendered once (in path 2's list)`);
  return items[0];
};
for (const l of VOX_LOCALES) {
  check(`${l}: Path 2 step 6 reads as a whole sentence with the mic test ON and OFF; the mic clause only when on`, () => {
    const on = step6(l, true);
    const off = step6(l, false);
    const clause = (s: string) => s.split(/(?<=[.!?])\s+/)[0];
    for (const [state, text] of [["on", on], ["off", off]] as const) {
      assert.doesNotMatch(clause(text), DANGLING, `${l} ${state}: step 6's first sentence ends on a connector: « ${clause(text)} »`);
      assert.match(clause(text), /[.!?]$/, `${l} ${state}: step 6's first sentence is closed: « ${clause(text)} »`);
    }
    assert.match(on, MIC, `${l} on: the mic clause shows`);
    assert.doesNotMatch(off, MIC, `${l} off: no mic promise`);
  });
}
check("Path 2 step 6 mutants: a dangling connector and an ungated clause are RED", () => {
  assert.match("Choisissez la voix, puis", DANGLING);
  assert.match("Choisissez la voix et", DANGLING);
  assert.match("Pick the voice:", DANGLING);
  assert.doesNotMatch("Choisissez la voix.", DANGLING);
  const planted = structuredClone(VOX_MESSAGES.fr) as unknown as { Vox: { start: { guide: { path2: Record<string, string> } } } };
  planted.Vox.start.guide.path2.s6 = "Choisissez la voix, testez au micro.";
  assert.deepEqual(micOffenders(planted), ["Vox.start.guide.path2.s6"], "the mic clause back in the ungated key is RED");
});
check("C7: the gated places read the switch; mutant: a new promise is RED", () => {
  const grid = read("components/vox/FeatureGrid.tsx");
  assert.ok(grid.indexOf("{micTest ? (") >= 0 && grid.indexOf("{micTest ? (") < grid.indexOf('data-vx-feat="mic"'), "FeatureGrid: the mic card only under micTest");
  assert.match(read("components/voice-module-adapters/VoxVoiceSection.tsx"), /micTest \? \(injectedStart \?\? createVoxStartTest\(/, "the module's mic card only with the mic test (VoxVoiceSection)");
  const home = read("app/vox-site/[locale]/page.tsx");
  assert.match(home, /const micTest = voxMicTestEnabled\(\);/, "the home reads the one reader");
  assert.match(home, /voiceWay=\{micTest \? \{/, "the try card's invitation only with the mic test (AgentTester renders tryAgent.hear only with voiceWay)");
  assert.match(read("app/vox-site/[locale]/aide/demarrer/StartGuide.tsx"), /\{micTest \? <li className=\{ITEM\}>\{t\("start\.guide\.path1\.s3"/, "Path 1's mic step only with the mic test");
  assert.match(read("app/vox-site/[locale]/aide/demarrer/page.tsx"), /micTest=\{voxMicTestEnabled\(\)\}/, "/aide/demarrer reads the one reader");
  const fr = structuredClone(VOX_MESSAGES.fr) as unknown as { Vox: Record<string, unknown> };
  fr.Vox.planted = "Testez au micro dès l'inscription.";
  assert.deepEqual(micOffenders(fr), ["Vox.planted"]);
});
// #669: the voice row is switch-gated on the SERVER: the home reads the route's one reader
// (lib/voice-try/handler.ts voiceTryEnabled) with the card's flag and the sample, and passes
// `voiceTry` only under it; AgentTester renders the row only with that prop (and the sample chosen).
const VOICE_TRY_GATE = /const voiceTry = flags\.tester && VOX_SAMPLE_AGENT_LIVE && voiceTryEnabled\(\) && \(VOICE_TRY_LOCALES as readonly string\[\]\)\.includes\(locale\);/;
const VOICE_TRY_PROP = /voiceTry=\{voiceTry \? \{ signupHref: signUpPath\("vox", locale\) \} : undefined\}/;
const voiceTryGateOk = (home: string, tester: string) =>
  VOICE_TRY_GATE.test(home) &&
  /import \{ voiceTryEnabled \} from "@\/lib\/voice-try\/handler";/.test(home) &&
  (home.match(/voiceTry=/g) ?? []).length === 1 &&
  VOICE_TRY_PROP.test(home) &&
  /const voice = sample && voiceTry \? voiceTry : null;/.test(tester) &&
  (tester.match(/<VoiceTry(?:View)? /g) ?? []).length === 2 &&
  /\{voice \? \(/.test(tester);
check("C7 (#669): the voice row is read on the server from every switch; mutants: an ungated prop, a missing switch, an ungated render are RED", () => {
  const home = read("app/vox-site/[locale]/page.tsx");
  const tester = read("components/vox/AgentTester.tsx");
  assert.ok(voiceTryGateOk(home, tester), "the home reads voiceTryEnabled() with the card's flag + the sample, and passes the row only under it");
  assert.equal(voiceTryGateOk(home.replace(VOICE_TRY_PROP, 'voiceTry={{ signupHref: signUpPath("vox", locale) }}'), tester), false, "mutant: the prop passed ungated");
  assert.equal(voiceTryGateOk(home.replace("&& voiceTryEnabled() ", ""), tester), false, "mutant: the VOICE_TRY switch dropped");
  assert.equal(voiceTryGateOk(home.replace("flags.tester && ", ""), tester), false, "mutant: PUBLIC_AGENT_TEST dropped");
  assert.equal(voiceTryGateOk(home, tester.replace("const voice = sample && voiceTry ? voiceTry : null;", "const voice = voiceTry ?? null;")), false, "mutant: the row without the sample chosen");
  // AgentTester reads no environment (the page does).
  assert.doesNotMatch(tester, /process\.env/, "AgentTester reads no environment");
  assert.doesNotMatch(read("components/vox/VoiceTry.tsx"), /process\.env/, "VoiceTry reads no environment");
});

console.log(`vox-claims: ${passed} checks passed`);
