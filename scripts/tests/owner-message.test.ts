// A message the caller dictated for the owner reaches the owner recap WORD FOR
// WORD (lib/owner-message.ts, lib/owner-recap-whatsapp.ts, lib/summarize.ts):
// quoted by the code, never rewritten; a WhatsApp recap over the limit is cut
// VISIBLY (never silently); no first name → "Message d'un appelant"; a stored
// summary prompt without `owner_message` → the recap exactly as before
// (byte-identical to main's own builders, loaded with git show). The message
// comes FIRST on both channels: the quote, the caller's number, the model's
// recap; on WhatsApp the recap is trimmed before any of the message.
// The model is MOCKED (fetch stub): no OpenAI, Twilio or email call leaves
// the process. Mock data only (+1555, example.com, "Dana").
// Run with:  npx tsx scripts/tests/owner-message.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { RecapLocale, RecapStrings } from "../../lib/owner-recap-email";
import { ownerRecapText, renderOwnerRecapEmail } from "../../lib/owner-recap-email";
import { ownerMessageLine, ownerMessageLineWithin, parseOwnerMessage, type OwnerMessage } from "../../lib/owner-message";
import {
  MIN_QUOTE_ROOM,
  OWNER_WHATSAPP_MAX,
  ownerRecapWhatsAppMessage,
  ownerRecapWhatsAppText,
} from "../../lib/owner-recap-whatsapp";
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
/**
 * main's own recap builders, before "the message comes first": git show of
 * OWNER_MESSAGE_MAIN_REF (default: 32707f1, the main this change starts from)
 * into a git-ignored scripts/tests/.owner-message-main-ref-* folder, removed
 * on exit. Their other imports resolve to this tree's lib/.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MAIN_REF = process.env.OWNER_MESSAGE_MAIN_REF || "32707f17a86050116965bef08f015beaf2743ccd";
const COPIED = ["owner-message", "owner-recap-email", "owner-recap-whatsapp"];
let refDir = "";
async function loadMainRef() {
  refDir = mkdtempSync(path.join(ROOT, "scripts/tests/.owner-message-main-ref-"));
  for (const f of COPIED) {
    const src = execFileSync("git", ["show", `${MAIN_REF}:lib/${f}.ts`], { cwd: ROOT, encoding: "utf8" })
      .replace(/from "\.\/([\w-]+)"/g, (m, name: string) => (COPIED.includes(name) ? m : `from "${ROOT}/lib/${name}"`))
      .replaceAll('"@/', `"${ROOT}/`);
    writeFileSync(path.join(refDir, `${f}.ts`), src);
  }
  return {
    wa: (await import(path.join(refDir, "owner-recap-whatsapp.ts"))) as typeof import("../../lib/owner-recap-whatsapp"),
    email: (await import(path.join(refDir, "owner-recap-email.ts"))) as typeof import("../../lib/owner-recap-email"),
  };
}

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

  // ── 3. Order, both channels: the message, the caller's number, the recap ─
  const t = stringsFor("fr");
  const num = ltrIsolate(CALLER);
  const withMsg = ownerRecapWhatsAppText({ forOwner: RECAP, fromNumber: CALLER, ownerMessage: DANA, locale: "fr" }, t);
  assert.equal(withMsg, `📞 Nouvel appel reçu\n\nMessage de Dana : « ${WORDS} »\n\n— ${num}\n\n${RECAP}`);
  const anon = ownerRecapWhatsAppText({ forOwner: RECAP, fromNumber: CALLER, ownerMessage: ANON, locale: "fr" }, t);
  assert.equal(anon, `📞 Nouvel appel reçu\n\nMessage d'un appelant : « ${WORDS} »\n\n— ${num}\n\n${RECAP}`);
  // No recap from the model: the message, then the number.
  assert.equal(
    ownerRecapWhatsAppText({ forOwner: "  ", fromNumber: CALLER, ownerMessage: DANA, locale: "fr" }, t),
    `📞 Nouvel appel reçu\n\nMessage de Dana : « ${WORDS} »\n\n— ${num}`,
  );
  // he / en prefixes, same order, on both channels.
  const PREFIX = {
    fr: { named: "Message de Dana : « ", anon: "Message d'un appelant : « " },
    en: { named: 'Message from Dana: "', anon: 'Message from a caller: "' },
    he: { named: 'הודעה מאת Dana: "', anon: 'הודעה ממתקשר: "' },
  } as const;
  for (const locale of ["fr", "en", "he"] as const) {
    const ts = stringsFor(locale);
    for (const [kind, msg] of [["named", DANA], ["anon", ANON]] as const) {
      const wa = ownerRecapWhatsAppText({ forOwner: RECAP, fromNumber: CALLER, ownerMessage: msg, locale }, ts);
      const iMsg = wa.indexOf(PREFIX[locale][kind] + WORDS);
      const iNum = wa.indexOf(`— ${num}`);
      const iRecap = wa.indexOf(RECAP);
      assert.ok(wa.startsWith(`${ts("heading")}\n\n${PREFIX[locale][kind]}${WORDS}`), `${locale}/${kind} WhatsApp: the message right after the heading`);
      assert.ok(iMsg > 0 && iMsg < iNum && iNum < iRecap, `${locale}/${kind} WhatsApp: message → number → recap`);
      const email = renderOwnerRecapEmail({ locale, forOwner: RECAP, fromNumber: CALLER, businessName: "Demo Business", ownerMessage: msg }, ts);
      const callerLine = ts("caller", { number: num });
      const eMsg = email.text.indexOf(PREFIX[locale][kind] + WORDS);
      const eNum = email.text.indexOf(callerLine);
      const eRecap = email.text.indexOf(RECAP);
      assert.ok(email.text.startsWith(`${ts("heading")}\n\n${PREFIX[locale][kind]}${WORDS}`), `${locale}/${kind} email text: the message right after the heading`);
      assert.ok(eMsg > 0 && eMsg < eNum && eNum < eRecap, `${locale}/${kind} email text: message → number → recap`);
      const esc = (x: string) => x.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
      const hMsg = email.html.indexOf(esc(PREFIX[locale][kind] + WORDS));
      const hNum = email.html.indexOf(esc(CALLER));
      const hRecap = email.html.indexOf(esc(RECAP));
      assert.ok(hMsg > 0 && hMsg < hNum && hNum < hRecap, `${locale}/${kind} email HTML: message → number → recap`);
    }
  }

  // ── 4. No message → byte-identical to main's own functions ───────────
  const ref = await loadMainRef();
  const RECAPS = [RECAP, "", "  spaced recap  \n", "x".repeat(1500), "הודעה בעברית\nשורה שנייה", "<b>&'\"</b>"];
  for (const locale of ["fr", "en", "he"] as const) {
    const ts = stringsFor(locale);
    for (const fromNumber of [CALLER, "", null, undefined]) {
      for (const forOwner of RECAPS) {
        for (const ownerMessage of [undefined, null]) {
          const label = `${locale} ${JSON.stringify(fromNumber)} ${JSON.stringify(forOwner.slice(0, 12))} ${ownerMessage}`;
          assert.equal(
            ownerRecapWhatsAppText({ forOwner, fromNumber, ownerMessage, locale }, ts),
            ref.wa.ownerRecapWhatsAppText({ forOwner, fromNumber, ownerMessage, locale }, ts),
            `WhatsApp text byte-identical to main: ${label}`,
          );
          for (const env of [{}, { WHATSAPP_OWNER_TEMPLATE_SID: "HX_MOCK" }]) {
            const input = { to: "+15550002222", forOwner, fromNumber, primaryLanguage: locale, ownerMessage };
            assert.deepEqual(ownerRecapWhatsAppMessage(input, ts, env), ref.wa.ownerRecapWhatsAppMessage(input, ts, env), `WhatsApp message identical to main: ${label}`);
          }
          for (const businessName of ["Demo Business", ""]) {
            // main's email had no ownerMessage field: the route passed the bare recap.
            const mine = renderOwnerRecapEmail({ locale, forOwner, fromNumber: fromNumber ?? "", businessName, ownerMessage }, ts);
            const theirs = ref.email.renderOwnerRecapEmail({ locale, forOwner, fromNumber: fromNumber ?? "", businessName }, ts);
            assert.equal(mine.subject, theirs.subject, `email subject identical to main: ${label}`);
            assert.equal(mine.text, theirs.text, `email text byte-identical to main: ${label}`);
            assert.equal(mine.html, theirs.html, `email HTML byte-identical to main: ${label}`);
          }
        }
      }
    }
  }

  // ── 5. Long recap + long message: the recap is trimmed FIRST ─────────
  const sentence = "La livraison du jeudi doit passer au vendredi matin avant dix heures. ";
  const MORE = { fr: "(suite dans le journal d'appels de votre tableau de bord)", en: "(continued in the call log on your dashboard)", he: "(ההמשך ביומן השיחות בלוח הבקרה)" } as const;
  const LONG_RECAP = "Motif : livraison. ".repeat(80).trim(); // ~1500 characters
  for (const locale of ["fr", "en", "he"] as const) {
    const ts = stringsFor(locale);
    for (const len of [300, 600, 800]) {
      const text = sentence.repeat(20).slice(0, len).trim();
      const msg = { text, firstName: "Dana" };
      const body = ownerRecapWhatsAppText({ forOwner: LONG_RECAP, fromNumber: CALLER, ownerMessage: msg, locale }, ts);
      assert.ok(body.length <= OWNER_WHATSAPP_MAX, `${locale}/${len}: within the limit (${body.length})`);
      assert.ok(body.includes(ownerMessageLine(msg, locale)), `${locale}/${len}: the message is whole (not cut)`);
      assert.ok(!body.includes(MORE[locale]), `${locale}/${len}: no "continued" note, the message is not cut`);
      const after = body.slice(body.indexOf(`— ${num}\n\n`) + `— ${num}\n\n`.length);
      assert.ok(after.endsWith("…"), `${locale}/${len}: the recap is trimmed visibly`);
      assert.ok(LONG_RECAP.startsWith(after.slice(0, -1)), `${locale}/${len}: the kept recap is its start`);
      assert.ok(after.length > 50, `${locale}/${len}: the recap keeps the room left (${after.length})`);
      assert.ok(body.length >= OWNER_WHATSAPP_MAX - 3, `${locale}/${len}: the room is used up to the limit (${body.length})`);
    }
  }

  // ── 6. A message ALONE over 1000 characters: cut visibly ─────────────
  const LONG = sentence.repeat(30).trim(); // ~2100 characters
  assert.ok(LONG.length > OWNER_WHATSAPP_MAX);
  for (const locale of ["fr", "en", "he"] as const) {
    for (const firstName of ["Dana", null]) {
      for (const forOwner of [RECAP, LONG_RECAP, ""]) {
        const msg = { text: LONG, firstName };
        const body = ownerRecapWhatsAppText({ forOwner, fromNumber: CALLER, ownerMessage: msg, locale }, stringsFor(locale));
        assert.ok(body.length <= OWNER_WHATSAPP_MAX, `${locale}: within the limit (${body.length})`);
        // The cut is visible: "…" closes the quote, then the pointer to the call log.
        const close = locale === "fr" ? " »" : '"';
        assert.ok(body.includes(`…${close}\n${MORE[locale]}\n\n— ${num}`), `${locale}: "…", the "continued" note, then the number`);
        const prefix = ownerMessageLine({ text: "", firstName }, locale).split(/«|"/)[0]!;
        assert.ok(body.startsWith(`${stringsFor(locale)("heading")}\n\n${prefix}`), `${locale}: the message comes first`);
        // What is kept is the START of the caller's words, unchanged, and at least MIN_QUOTE_ROOM of it.
        const open = locale === "fr" ? "« " : '"';
        const kept = body.slice(body.indexOf(open, body.indexOf(prefix)) + open.length, body.indexOf(`…${close}`));
        assert.ok(LONG.startsWith(kept), `${locale}: the kept part is the caller's words verbatim`);
        assert.ok(kept.length >= MIN_QUOTE_ROOM, `${locale}: ≥ ${MIN_QUOTE_ROOM} characters of the message kept (${kept.length})`);
        // The recap gave way first: none of it is left.
        assert.ok(body.endsWith(`— ${num}`), `${locale}: the number ends the recap, the model's recap gave way`);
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
  assert.equal(ownerMessageLineWithin(DANA, "fr", 10_000), ownerMessageLine(DANA, "fr"));

  // ── 7. Email: the same order, the full message, never cut ────────────
  const longMail = renderOwnerRecapEmail({ locale: "fr", forOwner: LONG_RECAP, fromNumber: CALLER, businessName: "Demo Business", ownerMessage: { text: LONG, firstName: "Dana" } }, t);
  assert.equal(
    longMail.text,
    `📞 Nouvel appel reçu\n\nMessage de Dana : « ${LONG} »\n\n${t("caller", { number: num })}\n\n${LONG_RECAP}\n\n— Demo Business`,
  );
  assert.ok(longMail.html.includes(LONG) && longMail.html.includes(LONG_RECAP), "the email HTML carries both whole");
  assert.equal(
    ownerRecapText({ locale: "fr", forOwner: "", fromNumber: "", businessName: "", ownerMessage: ANON }, t),
    `📞 Nouvel appel reçu\n\nMessage d'un appelant : « ${WORDS} »\n\n${t("caller", { number: t("unknownNumber") })}`,
  );

  // ── 8. summarizeCall: the model output is MOCKED ─────────────────────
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
  assert.equal(
    renderOwnerRecapEmail({ locale: "fr", forOwner: s3.forOwner, fromNumber: CALLER, businessName: "Demo Business", ownerMessage: s3.ownerMessage }, t).text,
    ref.email.renderOwnerRecapEmail({ locale: "fr", forOwner: RECAP, fromNumber: CALLER, businessName: "Demo Business" }, t).text,
  );

  console.log("owner-message: all assertions passed");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => {
    if (refDir) rmSync(refDir, { recursive: true, force: true });
  });
