// A message the caller dictated for the owner reaches the owner recap WORD FOR
// WORD (lib/owner-message.ts, lib/owner-recap-whatsapp.ts, lib/summarize.ts):
// quoted by the code, never rewritten; a WhatsApp recap over the limit is cut
// VISIBLY (never silently); no first name → "Message d'un appelant"; a stored
// summary prompt without `owner_message` → the recap exactly as before.
// The model is MOCKED (fetch stub): no OpenAI, Twilio or email call leaves
// the process. Mock data only (+1555, example.com, "Dana").
// Run with:  npx tsx scripts/tests/owner-message.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import type { RecapLocale, RecapStrings } from "../../lib/owner-recap-email";
import { ownerRecapText } from "../../lib/owner-recap-email";
import {
  ownerMessageLine,
  ownerMessageLineWithin,
  parseOwnerMessage,
  withOwnerMessage,
  type OwnerMessage,
} from "../../lib/owner-message";
import { OWNER_WHATSAPP_MAX, ownerRecapWhatsAppMessage, ownerRecapWhatsAppText } from "../../lib/owner-recap-whatsapp";
import { ltrIsolate } from "../../lib/phone-utils";
import { DEFAULT_SUMMARY_PROMPT, summarizeCall } from "../../lib/summarize";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const stringsFor = (locale: RecapLocale): RecapStrings => {
  const ns = (JSON.parse(read(`messages/${locale}.json`)) as { Email: { ownerRecap: Record<string, string> } }).Email.ownerRecap;
  return (key, vars) => ns[key]!.replace(/\{(\w+)\}/g, (_, k: string) => vars?.[k] ?? `{${k}}`);
};

const CALLER = "+15550001111";
const RECAP = "Prénom : Dana\nMotif : message pour le responsable\nTéléphone : +15550001111";
const WORDS = "Bonjour, pouvez-vous dire à Monsieur Levi que la livraison de jeudi doit passer à vendredi matin, merci.";
const DANA: OwnerMessage = { text: WORDS, firstName: "Dana" };
const ANON: OwnerMessage = { text: WORDS, firstName: null };
/** The text main built (lib/owner-recap-whatsapp.ts before this change). */
const mainBody = (forOwner: string) => `📞 Nouvel appel reçu\n\n${forOwner}\n\n— ${ltrIsolate(CALLER)}`;

async function main() {
  // ── 1. The quoted line: first name / no first name, per language ─────
  assert.equal(ownerMessageLine(DANA, "fr"), `Message de Dana : « ${WORDS} »`);
  assert.equal(ownerMessageLine(ANON, "fr"), `Message d'un appelant : « ${WORDS} »`);
  assert.equal(ownerMessageLine(DANA, "en"), `Message from Dana: "${WORDS}"`);
  assert.equal(ownerMessageLine(ANON, "en"), `Message from a caller: "${WORDS}"`);
  assert.equal(ownerMessageLine(DANA, "he"), `הודעה מאת Dana: "${WORDS}"`);
  assert.equal(ownerMessageLine(ANON, "he"), `הודעה ממתקשר: "${WORDS}"`);

  // ── 2. The summary fields → the message (fail-open) ──────────────────
  assert.deepEqual(parseOwnerMessage(`  ${WORDS}  `, " Dana "), DANA);
  assert.deepEqual(parseOwnerMessage(WORDS, null), ANON);
  assert.deepEqual(parseOwnerMessage(WORDS, ""), ANON);
  assert.deepEqual(parseOwnerMessage(WORDS, 42), ANON);
  for (const none of [undefined, null, "", "   ", 7, {}, ["x"]]) {
    assert.equal(parseOwnerMessage(none, "Dana"), null, `owner_message ${JSON.stringify(none)} → no message`);
  }

  // ── 3. WhatsApp: the message is quoted after the recap, the number last ─
  const t = stringsFor("fr");
  const withMsg = ownerRecapWhatsAppText({ forOwner: RECAP, fromNumber: CALLER, ownerMessage: DANA, locale: "fr" }, t);
  assert.equal(withMsg, `📞 Nouvel appel reçu\n\n${RECAP}\n\nMessage de Dana : « ${WORDS} »\n\n— ${ltrIsolate(CALLER)}`);
  const anon = ownerRecapWhatsAppText({ forOwner: RECAP, fromNumber: CALLER, ownerMessage: ANON, locale: "fr" }, t);
  assert.ok(anon.includes(`Message d'un appelant : « ${WORDS} »`));
  // No message → byte-identical to main.
  assert.equal(ownerRecapWhatsAppText({ forOwner: RECAP, fromNumber: CALLER, ownerMessage: null, locale: "fr" }, t), mainBody(RECAP));
  assert.equal(ownerRecapWhatsAppText({ forOwner: RECAP, fromNumber: CALLER }, t), mainBody(RECAP));

  // ── 4. A long message (> the template limit) is NEVER silently cut ────
  const sentence = "La livraison du jeudi doit passer au vendredi matin avant dix heures. ";
  const LONG = sentence.repeat(30).trim(); // ~2100 characters
  assert.ok(LONG.length > OWNER_WHATSAPP_MAX);
  for (const locale of ["fr", "en", "he"] as const) {
    for (const firstName of ["Dana", null]) {
      for (const forOwner of [RECAP, "x".repeat(1500), ""]) {
        const msg = { text: LONG, firstName };
        const body = ownerRecapWhatsAppText({ forOwner, fromNumber: CALLER, ownerMessage: msg, locale }, stringsFor(locale));
        assert.ok(body.length <= OWNER_WHATSAPP_MAX, `${locale}: within the limit (${body.length})`);
        // The cut is visible: "…" closes the quote, then the pointer to the call log.
        const more = { fr: "(suite dans le journal d'appels de votre tableau de bord)", en: "(continued in the call log on your dashboard)", he: "(ההמשך ביומן השיחות בלוח הבקרה)" }[locale];
        assert.ok(body.includes(more), `${locale}: the "continued in the call log" note is there`);
        const prefix = ownerMessageLine({ text: "", firstName }, locale).split(/«|"/)[0]!;
        assert.ok(body.includes(prefix), `${locale}: the prefix is kept`);
        // What is kept is the START of the caller's words, unchanged, and a real part of it.
        const open = locale === "fr" ? "« " : '"';
        const kept = body.slice(body.indexOf(open, body.indexOf(prefix)) + open.length, body.indexOf("…" + (locale === "fr" ? " »" : '"')));
        assert.ok(LONG.startsWith(kept), `${locale}: the kept part is the caller's words verbatim`);
        assert.ok(kept.length >= 100, `${locale}: a real part of the message is kept (${kept.length})`);
        // The caller's number still ends the recap.
        assert.ok(body.endsWith(`— ${ltrIsolate(CALLER)}`), `${locale}: the number follows`);
        // What is handed to the sender: the template {{1}} value is the whole body (no further cut).
        const sent = ownerRecapWhatsAppMessage(
          { to: "+15550002222", forOwner, fromNumber: CALLER, primaryLanguage: locale, ownerMessage: msg },
          stringsFor(locale),
          { WHATSAPP_OWNER_TEMPLATE_SID: "HX_MOCK" },
        );
        assert.equal(sent.body, body);
        assert.equal(sent.templateVariables?.["1"], body, `${locale}: the template value is not cut further`);
      }
    }
  }
  // A message that just fits is not cut.
  const fits = ownerMessageLineWithin(DANA, "fr", 10_000);
  assert.equal(fits, ownerMessageLine(DANA, "fr"));

  // ── 5. Email: the full message, never cut ────────────────────────────
  const emailRecap = withOwnerMessage(RECAP, { text: LONG, firstName: "Dana" }, "fr");
  assert.equal(emailRecap, `${RECAP}\n\nMessage de Dana : « ${LONG} »`);
  const emailText = ownerRecapText({ locale: "fr", forOwner: emailRecap, fromNumber: CALLER, businessName: "Demo Business" }, t);
  assert.ok(emailText.includes(`« ${LONG} »`), "the email carries the whole message");
  assert.equal(withOwnerMessage(RECAP, null, "fr"), RECAP, "no message → the recap unchanged");

  // ── 6. summarizeCall: the model output is MOCKED ─────────────────────
  for (const k of Object.keys(process.env)) if (/^(OPENAI|REALTIME)/.test(k)) delete process.env[k];
  process.env.OPENAI_API_KEY = "sk-mock";
  let reply: Record<string, unknown> = {};
  let lastSystem = "";
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const u = String(input);
    if (!u.startsWith("https://api.openai.com/")) throw new Error(`unexpected fetch ${u}`);
    lastSystem = (JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> }).messages[0]!.content;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }), { status: 200 });
  }) as typeof fetch;
  const transcript = [
    { role: "assistant" as const, text: "Que souhaitez-vous lui faire passer ?" },
    { role: "user" as const, text: WORDS },
  ];
  // Default prompt: it asks for the exact words and the first name.
  reply = { summary: "s", for_client: "c", for_owner: RECAP, owner_message: WORDS, caller_first_name: "Dana" };
  const s1 = await summarizeCall(transcript, null, "fr", "");
  assert.match(lastSystem, /"owner_message"/);
  assert.match(lastSystem, /"caller_first_name"/);
  assert.deepEqual(s1.ownerMessage, DANA);
  assert.equal(s1.forOwner, RECAP, "the model's recap is untouched");
  assert.ok(DEFAULT_SUMMARY_PROMPT.includes("owner_message"));
  // No first name given → null → "Message d'un appelant".
  reply = { summary: "s", for_client: "c", for_owner: RECAP, owner_message: WORDS, caller_first_name: null };
  const s2 = await summarizeCall(transcript, null, "fr", "");
  assert.ok(ownerRecapWhatsAppText({ forOwner: s2.forOwner, fromNumber: CALLER, ownerMessage: s2.ownerMessage, locale: "fr" }, t).includes(`Message d'un appelant : « ${WORDS} »`));
  // A stored per-plan prompt WITHOUT owner_message: the model returns no such
  // field → no message → the WhatsApp recap byte-identical to main.
  reply = { summary: "s", for_client: "c", for_owner: RECAP };
  const s3 = await summarizeCall(transcript, "Prompt admin sans le champ. JSON summary / for_client / for_owner.", "fr", "");
  assert.equal(s3.ownerMessage, null);
  assert.equal(ownerRecapWhatsAppText({ forOwner: s3.forOwner, fromNumber: CALLER, ownerMessage: s3.ownerMessage, locale: "fr" }, t), mainBody(RECAP));
  assert.equal(withOwnerMessage(s3.forOwner, s3.ownerMessage, "fr"), RECAP);

  console.log("owner-message: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
