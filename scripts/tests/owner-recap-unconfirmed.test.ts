// The owner recap line for an unconfirmed write (lib/owner-recap/*):
//   1. the call-end payload key `unconfirmedWrites` (strict, optional);
//   2. "a fact beats a maybe": the call's own success event → *_DONE;
//   3. the approved sentences, verbatim, in fr / en / he, at a FIXED date,
//      identical in every process zone (run under TZ=UTC and
//      TZ=Asia/Jerusalem too); the he lines use « ל{day} » with no hyphen;
//   4. the block at the TOP of the WhatsApp text (it survives every cut) and
//      of the e-mail (plain + HTML);
//   5. the skip paths: a line-bearing recap goes out with no summary
//      (empty transcript / failed summary: the minimal recap), with a
//      one-entry transcript and inside the 5-minute dedup; one per call;
//   6. the ONE predicate: for every channel case, the session config's
//      `canDeliverOwnerRecap` == whether the recap senders actually send.
// The senders are INJECTED: no WhatsApp or e-mail provider is reached.
// Mock data only (+1555, example.com, "Demo Salon").
// Run with:  npx tsx scripts/tests/owner-recap-unconfirmed.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { parseCallEndBody } from "../../lib/call-end-body";
import { accountEmailSenderConfigured } from "../../lib/email-sender";
import { canDeliverOwnerRecapSafely, hasOwnerChannel } from "../../lib/owner-channel";
import type { RecapLocale, RecapStrings } from "../../lib/owner-recap-email";
import { ownerRecapText, renderOwnerRecapEmail } from "../../lib/owner-recap-email";
import { OWNER_WHATSAPP_MAX, ownerRecapWhatsAppDeps, ownerRecapWhatsAppMessage, ownerRecapWhatsAppText, sendOwnerRecapWhatsApp } from "../../lib/owner-recap-whatsapp";
import {
  formatRecapDay,
  parseUnconfirmedWrites,
  renderUnconfirmedBlock,
  renderUnconfirmedLine,
  resolveUnconfirmedLines,
  UNCONFIRMED_WRITES_MAX,
  type UnconfirmedLine,
  type UnconfirmedLineKey,
  type UnconfirmedWrite,
} from "../../lib/owner-recap/unconfirmed-lines";
import { LINES_SENT_EVENT, runOwnerRecap, type OwnerRecapRunDeps, type OwnerRecapRunInput } from "../../lib/owner-recap/run";
import { ltrIsolate } from "../../lib/phone-utils";
import type { LogEvent } from "../../lib/logger";
import type { Site } from "../../lib/sites";
import type { WhatsAppOptions } from "../../lib/whatsapp";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

/** next-intl-like `t` over messages/<locale>.json → Email.ownerRecap. */
const stringsFor = (locale: RecapLocale): RecapStrings => {
  const ns = (JSON.parse(read(`messages/${locale}.json`)) as { Email: { ownerRecap: Record<string, string> } }).Email.ownerRecap;
  return (key, vars) => (ns[key] ?? key).replace(/\{(\w+)\}/g, (_, k: string) => vars?.[k] ?? `{${k}}`);
};

const DATE = "2026-12-14"; // a Monday
const TIME = "14:30";
const CALLER = "+15550001111";
const OWNER = "+15550002222";
const USER = "00000000-0000-4000-8000-0000000000a1";
const ROW = "10000000-0000-4000-8000-000000000001";
const ROOM = "mock-room-hash-0001";

// The approved sentences, verbatim (FR / EN table, HE lines 1-7, the short
// forms 1′-6′), with {jour}/{day} = DAY[locale] and {heure}/{time} = 14:30.
const DAY = { fr: "lundi 14 décembre", en: "Monday 14 December", he: "יום שני, 14 בדצמבר" } as const;
const FULL: Record<RecapLocale, Record<UnconfirmedLineKey, string>> = {
  fr: {
    BOOK_DONE: "À vérifier : un rendez-vous a été enregistré le lundi 14 décembre à 14:30 pendant cet appel, mais nous n'avons pas pu le confirmer à la personne. Rappelez-la pour confirmer.",
    BOOK_NOT_KNOWN: "À vérifier : une demande de rendez-vous pour le lundi 14 décembre à 14:30 n'a pas pu être confirmée pendant cet appel. Vérifiez votre agenda et rappelez la personne.",
    CANCEL_DONE: "À vérifier : le rendez-vous du lundi 14 décembre à 14:30 a été annulé pendant cet appel, mais nous n'avons pas pu le confirmer à la personne. Rappelez-la pour confirmer.",
    CANCEL_NOT_KNOWN: "À vérifier : une demande d'annulation du rendez-vous du lundi 14 décembre à 14:30 n'a pas pu être confirmée. Vérifiez votre agenda et rappelez la personne.",
    MOVE_DONE: "À vérifier : un rendez-vous a été déplacé au lundi 14 décembre à 14:30 pendant cet appel, mais nous n'avons pas pu le confirmer à la personne. Rappelez-la pour confirmer.",
    MOVE_NOT_KNOWN: "À vérifier : une demande de déplacement de rendez-vous vers le lundi 14 décembre à 14:30 n'a pas pu être confirmée. Vérifiez votre agenda et rappelez la personne.",
    ORDER_DONE: "À vérifier : une commande a été enregistrée pendant cet appel, mais nous n'avons pas pu le confirmer à la personne. Rappelez-la pour confirmer.",
    ORDER_NOT_KNOWN: "À vérifier : une commande n'a pas pu être confirmée pendant cet appel. Vérifiez votre tableau de commandes et rappelez la personne.",
    ORDER_NOT_RECORDED: "À vérifier : une commande n'a pas pu être enregistrée pendant cet appel. Rappelez la personne.",
  },
  en: {
    BOOK_DONE: "To check: an appointment was booked for Monday 14 December at 14:30 during this call, but we couldn't confirm it to the caller. Call them back to confirm.",
    BOOK_NOT_KNOWN: "To check: a booking request for Monday 14 December at 14:30 could not be confirmed during this call. Check your calendar and call the person back.",
    CANCEL_DONE: "To check: the appointment on Monday 14 December at 14:30 was cancelled during this call, but we couldn't confirm it to the caller. Call them back to confirm.",
    CANCEL_NOT_KNOWN: "To check: a request to cancel the appointment on Monday 14 December at 14:30 could not be confirmed. Check your calendar and call the person back.",
    MOVE_DONE: "To check: an appointment was moved to Monday 14 December at 14:30 during this call, but we couldn't confirm it to the caller. Call them back to confirm.",
    MOVE_NOT_KNOWN: "To check: a request to move an appointment to Monday 14 December at 14:30 could not be confirmed. Check your calendar and call the person back.",
    ORDER_DONE: "To check: an order was recorded during this call, but we couldn't confirm it to the caller. Call them back to confirm.",
    ORDER_NOT_KNOWN: "To check: an order could not be confirmed during this call. Check your orders spreadsheet and call the person back.",
    ORDER_NOT_RECORDED: "To check: an order could not be recorded during this call. Call the person back.",
  },
  he: {
    BOOK_DONE: "לבדיקה: במהלך השיחה נקבע תור ליום שני, 14 בדצמבר בשעה 14:30, אך לא הצלחנו לאשר זאת מול הפונה. חזרו אל הפונה כדי לאשר.",
    BOOK_NOT_KNOWN: "לבדיקה: בקשה לתור ליום שני, 14 בדצמבר בשעה 14:30 לא אושרה במהלך השיחה. בדקו את היומן שלכם וחזרו אל הפונה.",
    CANCEL_DONE: "לבדיקה: התור של יום שני, 14 בדצמבר בשעה 14:30 בוטל במהלך השיחה, אך לא הצלחנו לאשר זאת מול הפונה. חזרו אל הפונה כדי לאשר.",
    CANCEL_NOT_KNOWN: "לבדיקה: בקשה לבטל את התור של יום שני, 14 בדצמבר בשעה 14:30 לא אושרה. בדקו את היומן שלכם וחזרו אל הפונה.",
    MOVE_DONE: "לבדיקה: במהלך השיחה הוזז תור ליום שני, 14 בדצמבר בשעה 14:30, אך לא הצלחנו לאשר זאת מול הפונה. חזרו אל הפונה כדי לאשר.",
    MOVE_NOT_KNOWN: "לבדיקה: בקשה להזיז תור ליום שני, 14 בדצמבר בשעה 14:30 לא אושרה. בדקו את היומן שלכם וחזרו אל הפונה.",
    ORDER_DONE: "לבדיקה: במהלך השיחה נרשמה הזמנה, אך לא הצלחנו לאשר זאת מול הפונה. חזרו אל הפונה כדי לאשר.",
    ORDER_NOT_KNOWN: "לבדיקה: הזמנה לא אושרה במהלך השיחה. בדקו את גיליון ההזמנות שלכם וחזרו אל הפונה.",
    ORDER_NOT_RECORDED: "לבדיקה: לא הצלחנו לרשום הזמנה במהלך השיחה. חזרו אל הפונה.",
  },
};
const SHORT: Record<RecapLocale, Record<UnconfirmedLineKey, string>> = {
  fr: {
    BOOK_DONE: "À vérifier : un rendez-vous a été enregistré pendant cet appel, mais nous n'avons pas pu le confirmer à la personne. Rappelez-la pour confirmer.",
    BOOK_NOT_KNOWN: "À vérifier : une demande de rendez-vous n'a pas pu être confirmée pendant cet appel. Vérifiez votre agenda et rappelez la personne.",
    CANCEL_DONE: "À vérifier : un rendez-vous a été annulé pendant cet appel, mais nous n'avons pas pu le confirmer à la personne. Rappelez-la pour confirmer.",
    CANCEL_NOT_KNOWN: "À vérifier : une demande d'annulation de rendez-vous n'a pas pu être confirmée. Vérifiez votre agenda et rappelez la personne.",
    MOVE_DONE: "À vérifier : un rendez-vous a été déplacé pendant cet appel, mais nous n'avons pas pu le confirmer à la personne. Rappelez-la pour confirmer.",
    MOVE_NOT_KNOWN: "À vérifier : une demande de déplacement de rendez-vous n'a pas pu être confirmée. Vérifiez votre agenda et rappelez la personne.",
    ORDER_DONE: FULL.fr.ORDER_DONE,
    ORDER_NOT_KNOWN: FULL.fr.ORDER_NOT_KNOWN,
    ORDER_NOT_RECORDED: FULL.fr.ORDER_NOT_RECORDED,
  },
  en: {
    BOOK_DONE: "To check: an appointment was booked during this call, but we couldn't confirm it to the caller. Call them back to confirm.",
    BOOK_NOT_KNOWN: "To check: a booking request could not be confirmed during this call. Check your calendar and call the person back.",
    CANCEL_DONE: "To check: an appointment was cancelled during this call, but we couldn't confirm it to the caller. Call them back to confirm.",
    CANCEL_NOT_KNOWN: "To check: a request to cancel an appointment could not be confirmed. Check your calendar and call the person back.",
    MOVE_DONE: "To check: an appointment was moved during this call, but we couldn't confirm it to the caller. Call them back to confirm.",
    MOVE_NOT_KNOWN: "To check: a request to move an appointment could not be confirmed. Check your calendar and call the person back.",
    ORDER_DONE: FULL.en.ORDER_DONE,
    ORDER_NOT_KNOWN: FULL.en.ORDER_NOT_KNOWN,
    ORDER_NOT_RECORDED: FULL.en.ORDER_NOT_RECORDED,
  },
  he: {
    BOOK_DONE: "לבדיקה: במהלך השיחה נקבע תור, אך לא הצלחנו לאשר זאת מול הפונה. חזרו אל הפונה כדי לאשר.",
    BOOK_NOT_KNOWN: "לבדיקה: בקשה לתור לא אושרה במהלך השיחה. בדקו את היומן שלכם וחזרו אל הפונה.",
    CANCEL_DONE: "לבדיקה: תור בוטל במהלך השיחה, אך לא הצלחנו לאשר זאת מול הפונה. חזרו אל הפונה כדי לאשר.",
    CANCEL_NOT_KNOWN: "לבדיקה: בקשה לבטל תור לא אושרה. בדקו את היומן שלכם וחזרו אל הפונה.",
    MOVE_DONE: "לבדיקה: במהלך השיחה הוזז תור, אך לא הצלחנו לאשר זאת מול הפונה. חזרו אל הפונה כדי לאשר.",
    MOVE_NOT_KNOWN: "לבדיקה: בקשה להזיז תור לא אושרה. בדקו את היומן שלכם וחזרו אל הפונה.",
    ORDER_DONE: FULL.he.ORDER_DONE,
    ORDER_NOT_KNOWN: FULL.he.ORDER_NOT_KNOWN,
    ORDER_NOT_RECORDED: FULL.he.ORDER_NOT_RECORDED,
  },
};
const KEYS = Object.keys(FULL.fr) as UnconfirmedLineKey[];
const LOCALES: RecapLocale[] = ["fr", "en", "he"];
const TIME_PART = { fr: " à 14:30", en: " at 14:30", he: " בשעה 14:30" } as const;

async function main() {
  // ── 1. The payload contract ────────────────────────────────────────────
  assert.deepEqual(parseCallEndBody({}).unconfirmedWrites, [], "absent → []");
  for (const junk of [null, "x", 3, {}, { tool: "book" }]) assert.deepEqual(parseUnconfirmedWrites(junk), [], `not an array: ${JSON.stringify(junk)}`);
  const ok: UnconfirmedWrite = { tool: "book", outcome: "not_known", date: DATE, time: TIME };
  assert.deepEqual(parseCallEndBody({ unconfirmedWrites: [ok] }).unconfirmedWrites, [ok]);
  assert.deepEqual(
    parseUnconfirmedWrites([
      ok,
      { tool: "cancel", outcome: "not_known", eventId: "gcal-1", extra: "ignored" },
      { tool: "order", outcome: "not_known" },
      { tool: "order", outcome: "done" },
      { tool: "move", outcome: "not_known", date: DATE },
      // Dropped: "done" on anything but an order, unknown tool, other outcome, impossible date, bad times, bad eventIds, not objects.
      { tool: "book", outcome: "done", date: DATE },
      { tool: "cancel", outcome: "done", eventId: "gcal-1" },
      { tool: "move", outcome: "done", date: DATE },
      { tool: "order" },
      { tool: "order", outcome: "recorded" },
      { tool: "transfer", outcome: "not_known" },
      { tool: "book", outcome: "failed", date: DATE },
      { tool: "book", outcome: "not_known", date: "2026-02-30" },
      { tool: "book", outcome: "not_known", date: "14/12/2026" },
      { tool: "book", outcome: "not_known", date: DATE, time: "24:00" },
      { tool: "book", outcome: "not_known", date: DATE, time: "9:30" },
      { tool: "book", outcome: "not_known", date: DATE, time: 930 },
      { tool: "cancel", outcome: "not_known", eventId: "" },
      { tool: "cancel", outcome: "not_known", eventId: 42 },
      { tool: "cancel", outcome: "not_known", eventId: "x".repeat(201) },
      null,
      ["book"],
      "book",
    ]),
    [
      ok,
      { tool: "cancel", outcome: "not_known", eventId: "gcal-1" },
      { tool: "order", outcome: "not_known" },
      { tool: "order", outcome: "done" },
      { tool: "move", outcome: "not_known", date: DATE },
    ],
    "strict: malformed entries dropped, unknown extra keys ignored",
  );
  const many = Array.from({ length: 30 }, () => ({ tool: "order", outcome: "not_known" }));
  assert.equal(UNCONFIRMED_WRITES_MAX, 20);
  assert.equal(parseUnconfirmedWrites(many).length, 20, "at most 20 read");
  // The key is never stored on the calls row.
  const { callInsertValues } = await import("../../lib/call-end-body");
  assert.ok(!("unconfirmedWrites" in callInsertValues(parseCallEndBody({ unconfirmedWrites: [ok] }), USER, ROOM)));

  // ── 2. A fact beats a maybe ────────────────────────────────────────────
  const ev = (event: string, metadata: Record<string, unknown>) => ({ event, metadata });
  const keysOf = (writes: UnconfirmedWrite[], events: ReturnType<typeof ev>[]) => resolveUnconfirmedLines(writes, events).map((l) => l.key);
  assert.deepEqual(keysOf([ok], []), ["BOOK_NOT_KNOWN"]);
  assert.deepEqual(keysOf([ok], [ev("book_success", { eventId: "g1", date: DATE, time: TIME })]), ["BOOK_DONE"], "book: same date + time");
  assert.deepEqual(keysOf([ok], [ev("book_success", { eventId: "g1", date: DATE, time: "15:00" })]), ["BOOK_NOT_KNOWN"], "another slot proves nothing");
  assert.deepEqual(keysOf([ok], [ev("reschedule_success", { newDate: DATE, newTime: TIME })]), ["BOOK_NOT_KNOWN"], "another kind proves nothing");
  assert.deepEqual(keysOf([{ tool: "book", outcome: "not_known", eventId: "g1" }], [ev("book_success", { eventId: "g1" })]), ["BOOK_DONE"], "book: same event id");
  const cancel: UnconfirmedWrite = { tool: "cancel", outcome: "not_known", eventId: "g2", date: DATE, time: TIME };
  assert.deepEqual(keysOf([cancel], [ev("cancel_success", { eventId: "g2" })]), ["CANCEL_DONE"]);
  assert.deepEqual(keysOf([cancel], [ev("cancel_success", { eventId: "g3" })]), ["CANCEL_NOT_KNOWN"]);
  assert.deepEqual(keysOf([{ tool: "cancel", outcome: "not_known" }], [ev("cancel_success", { eventId: "g2" })]), ["CANCEL_NOT_KNOWN"], "no id → no proof");
  const move: UnconfirmedWrite = { tool: "move", outcome: "not_known", eventId: "g4", date: DATE, time: TIME };
  assert.deepEqual(keysOf([move], [ev("reschedule_success", { eventId: "g4", newDate: "2026-12-20", newTime: "09:00" })]), ["MOVE_DONE"], "move: same event id");
  assert.deepEqual(keysOf([{ ...move, eventId: undefined }], [ev("reschedule_success", { eventId: "g9", newDate: DATE, newTime: TIME })]), ["MOVE_DONE"], "move: same new slot");
  assert.deepEqual(keysOf([move], [ev("book_success", { eventId: "g4", date: DATE, time: TIME })]), ["MOVE_NOT_KNOWN"]);
  assert.deepEqual(keysOf([{ tool: "order", outcome: "not_known" }], [ev("book_success", {})]), ["ORDER_NOT_KNOWN"]);
  assert.deepEqual(keysOf([{ tool: "order", outcome: "done" }], []), ["ORDER_DONE"], "recorded: only when the worker says so");
  // The line's date / time are the write's own, never the event's.
  assert.deepEqual(resolveUnconfirmedLines([{ tool: "cancel", outcome: "not_known", eventId: "g2" }], [ev("cancel_success", { eventId: "g2", date: DATE, time: TIME })]), [{ key: "CANCEL_DONE" }]);

  // ── 3. The sentences, verbatim, in every process zone ─────────────────
  for (const tz of ["UTC", "Asia/Jerusalem", "Pacific/Kiritimati", "Pacific/Pago_Pago", process.env.TZ ?? "UTC"]) {
    process.env.TZ = tz;
    for (const locale of LOCALES) {
      assert.equal(formatRecapDay(DATE, locale), DAY[locale], `${locale} day under ${tz}`);
      for (const key of KEYS) {
        assert.equal(renderUnconfirmedLine({ key, date: DATE, time: TIME }, locale), FULL[locale][key], `${locale} ${key} full under ${tz}`);
        assert.equal(renderUnconfirmedLine({ key }, locale), SHORT[locale][key], `${locale} ${key} short`);
        // A time without a date → the short form (a time alone is ambiguous).
        assert.equal(renderUnconfirmedLine({ key, time: TIME }, locale), SHORT[locale][key], `${locale} ${key} time only`);
        // A date without a time drops ONLY the time part.
        assert.equal(renderUnconfirmedLine({ key, date: DATE }, locale), FULL[locale][key].replace(TIME_PART[locale], ""), `${locale} ${key} date only`);
      }
    }
  }
  assert.equal(
    renderUnconfirmedLine({ key: "BOOK_NOT_KNOWN", date: DATE }, "fr"),
    "À vérifier : une demande de rendez-vous pour le lundi 14 décembre n'a pas pu être confirmée pendant cet appel. Vérifiez votre agenda et rappelez la personne.",
  );
  // Hebrew: « ל{day} » with NO hyphen (lines 1, 2, 5, 6), « של {day} » (3, 4).
  for (const key of KEYS) {
    const line = renderUnconfirmedLine({ key, date: DATE, time: TIME }, "he");
    assert.ok(!line.includes("ל-"), `he ${key}: no hyphen`);
  }
  for (const key of ["BOOK_DONE", "BOOK_NOT_KNOWN", "MOVE_DONE", "MOVE_NOT_KNOWN"] as const) {
    assert.ok(renderUnconfirmedLine({ key, date: DATE, time: TIME }, "he").includes(`ל${DAY.he} בשעה`), `he ${key}: ל + Hebrew day`);
  }
  // Every line ends with an action (the approved consistency fix).
  for (const locale of LOCALES) {
    for (const key of ["CANCEL_DONE", "MOVE_DONE", "ORDER_DONE"] as const) {
      const end = { fr: "Rappelez-la pour confirmer.", en: "Call them back to confirm.", he: "חזרו אל הפונה כדי לאשר." }[locale];
      assert.ok(FULL[locale][key].endsWith(end) && SHORT[locale][key].endsWith(end), `${locale} ${key} ends with the call-back sentence`);
    }
  }
  // At most three lines, then "and {n} more".
  const five: UnconfirmedLine[] = [
    { key: "BOOK_NOT_KNOWN", date: DATE, time: TIME },
    { key: "CANCEL_DONE" },
    { key: "ORDER_NOT_KNOWN" },
    { key: "MOVE_NOT_KNOWN" },
    { key: "BOOK_DONE" },
  ];
  assert.equal(renderUnconfirmedBlock([], "fr"), "");
  assert.equal(renderUnconfirmedBlock(five.slice(0, 3), "fr"), [FULL.fr.BOOK_NOT_KNOWN, SHORT.fr.CANCEL_DONE, SHORT.fr.ORDER_NOT_KNOWN].join("\n"));
  assert.equal(renderUnconfirmedBlock(five, "fr"), [FULL.fr.BOOK_NOT_KNOWN, SHORT.fr.CANCEL_DONE, SHORT.fr.ORDER_NOT_KNOWN, "et 2 autres"].join("\n"));
  assert.ok(renderUnconfirmedBlock(five, "en").endsWith("\nand 2 more"));
  assert.ok(renderUnconfirmedBlock(five, "he").endsWith("\nועוד 2"));

  // ── 4. Placement: the top of the WhatsApp text and of the e-mail ──────
  const one: UnconfirmedLine[] = [{ key: "BOOK_NOT_KNOWN", date: DATE, time: TIME }];
  for (const locale of LOCALES) {
    const t = stringsFor(locale);
    const base = { forOwner: "Mock recap", fromNumber: CALLER, locale };
    // Absent / empty = byte for byte as before.
    assert.equal(ownerRecapWhatsAppText({ ...base, unconfirmedLines: [] }, t), ownerRecapWhatsAppText(base, t));
    assert.equal(ownerRecapWhatsAppText(base, t), `${t("heading")}\n\nMock recap\n\n— ${ltrIsolate(CALLER)}`);
    const block = renderUnconfirmedBlock(one, locale);
    assert.equal(
      ownerRecapWhatsAppText({ ...base, unconfirmedLines: one }, t),
      `${t("heading")}\n\n${block}\n\nMock recap\n\n— ${ltrIsolate(CALLER)}`,
      `${locale}: heading, lines, recap, caller`,
    );
    // The minimal recap (no summary): heading, lines, caller.
    assert.equal(ownerRecapWhatsAppText({ ...base, forOwner: "", unconfirmedLines: one }, t), `${t("heading")}\n\n${block}\n\n— ${ltrIsolate(CALLER)}`);
    // E-mail, plain text.
    const mail = { locale, forOwner: "Mock recap", fromNumber: CALLER, businessName: "Demo Salon" };
    assert.equal(ownerRecapText({ ...mail, unconfirmedLines: [] }, t), ownerRecapText(mail, t), "e-mail: empty = as before");
    assert.equal(renderOwnerRecapEmail({ ...mail, unconfirmedLines: [] }, t).html, renderOwnerRecapEmail(mail, t).html, "e-mail HTML: empty = as before");
    const caller = t("caller", { number: ltrIsolate(CALLER) });
    assert.ok(ownerRecapText({ ...mail, unconfirmedLines: one }, t).startsWith(`${t("heading")}\n\n${block}\n\nMock recap\n\n${caller}`));
    assert.ok(ownerRecapText({ ...mail, forOwner: "", unconfirmedLines: one }, t).startsWith(`${t("heading")}\n\n${block}\n\n${caller}`), "minimal e-mail");
    const html = renderOwnerRecapEmail({ ...mail, unconfirmedLines: one }, t).html;
    const at = (s: string) => html.indexOf(s);
    const blockHtml = block.replaceAll("'", "&#39;");
    assert.ok(at(blockHtml) > at(t("heading")) && at(blockHtml) < at("Mock recap"), `${locale} HTML: the block between the heading and the recap`);
  }
  // Several lines, the longest of each language among them: WhatsApp and the
  // e-mail say the same words, one line each, and the template's 1000 keep them.
  for (const locale of LOCALES) {
    const t = stringsFor(locale);
    const longest = [...KEYS].sort((a, b) => FULL[locale][b].length - FULL[locale][a].length).filter((k) => !k.startsWith("ORDER")).slice(0, 1);
    const several: UnconfirmedLine[] = [...longest.map((key) => ({ key, date: DATE, time: TIME })), { key: "ORDER_DONE" }, { key: "ORDER_NOT_KNOWN" }, { key: "BOOK_DONE" }];
    const block = renderUnconfirmedBlock(several, locale);
    assert.equal(block.split("\n").length, 4, `${locale}: three lines, then "and 1 more"`);
    assert.ok(`${t("heading")}\n\n${block}`.length < 900, `${locale}: ${block.length} characters`);
    const input = { locale, forOwner: "Mock recap", fromNumber: CALLER, unconfirmedLines: several };
    const mail = { ...input, businessName: "Demo Salon" };
    assert.ok(ownerRecapWhatsAppText(input, t).includes(`\n\n${block}\n\n`), `${locale}: WhatsApp`);
    assert.ok(ownerRecapText(mail, t).includes(`\n\n${block}\n\n`), `${locale}: e-mail text`);
    const html = renderOwnerRecapEmail(mail, t).html;
    for (const line of block.split("\n")) assert.ok(html.includes(line.replaceAll("'", "&#39;")), `${locale}: e-mail page`);
  }
  // The cut: a long recap gives way, the lines and the caller stay, ≤ the max.
  {
    const t = stringsFor("fr");
    const block = renderUnconfirmedBlock(five, "fr");
    const text = ownerRecapWhatsAppText({ forOwner: "Mock recap words. ".repeat(200), fromNumber: CALLER, locale: "fr", unconfirmedLines: five }, t);
    assert.ok(text.length <= OWNER_WHATSAPP_MAX, `cut to the max (${text.length})`);
    assert.ok(text.startsWith(`${t("heading")}\n\n${block}\n\n`) && text.endsWith(`— ${ltrIsolate(CALLER)}`) && text.includes("…"));
    // With a dictated message, too; and the template {{1}} (sliced at 1000) keeps the lines.
    const withMsg = ownerRecapWhatsAppText(
      { forOwner: "Mock recap. ".repeat(100), fromNumber: CALLER, locale: "fr", ownerMessage: { text: "Rappelez-moi demain matin. ".repeat(60), firstName: "Dana" }, unconfirmedLines: five },
      t,
    );
    assert.ok(withMsg.length <= OWNER_WHATSAPP_MAX && withMsg.startsWith(`${t("heading")}\n\n${block}\n\n`));
    const msg = ownerRecapWhatsAppMessage(
      { to: OWNER, forOwner: "Mock recap. ".repeat(300), fromNumber: CALLER, primaryLanguage: "fr", unconfirmedLines: five },
      t,
      { WHATSAPP_OWNER_TEMPLATE_SID_FR: "HX_MOCK_OWNER_FR" },
    );
    assert.ok(msg.templateVariables!["1"].startsWith(`${t("heading")}\n\n${block}\n\n`), "the template value keeps the lines");
  }

  // ── 5. The skip paths (runOwnerRecap, senders injected) ───────────────
  delete process.env.RESEND_API_KEY;
  const { ownerRecapEmailDeps, sendOwnerRecapEmailBestEffort } = await import("../../lib/owner-recap-email-send");
  const wa: WhatsAppOptions[] = [];
  ownerRecapWhatsAppDeps.send = async (o) => {
    wa.push(o);
    return { ok: true, sid: `SM_MOCK_${wa.length}` };
  };
  const emails: Parameters<typeof ownerRecapEmailDeps.send>[] = [];
  ownerRecapEmailDeps.send = async (...a) => {
    emails.push(a);
    return { ok: true, id: `mock-email-${emails.length}` };
  };
  let emailRecent = false;
  ownerRecapEmailDeps.recentSent = async () => emailRecent;
  ownerRecapEmailDeps.senderConfigured = () => true;
  const logs: LogEvent[] = [];
  ownerRecapEmailDeps.log = async (e) => {
    logs.push(e);
  };
  const state = { recent: [] as { event: string; metadata: unknown }[], toolEvents: [] as ReturnType<typeof ev>[], toolEventsThrow: false, sentFor: new Set<string>() };
  const deps: OwnerRecapRunDeps = {
    recentOwnerEvents: async () => state.recent,
    loadToolEvents: async () => {
      if (state.toolEventsThrow) throw new Error("db down");
      return state.toolEvents;
    },
    linesAlreadySent: async (_u, key) => state.sentFor.has(key),
    strings: async (locale) => stringsFor(locale),
    sendWhatsApp: (input, t) => sendOwnerRecapWhatsApp(input, t, {}),
    sendEmail: (input) => sendOwnerRecapEmailBestEffort(input),
    log: async (e) => {
      logs.push(e);
      if (e.event === LINES_SENT_EVENT) state.sentFor.add(String((e.metadata as { workerCallId?: string }).workerCallId));
    },
    verifyDelivery: () => {},
    senderConfigured: () => true,
    now: () => Date.UTC(2026, 11, 14, 12),
  };
  const cfgBoth = { ownerWhatsapp: OWNER, ownerRecapEmail: "owner@example.com", ownerRecapEmailEnabled: true, primaryLanguage: "en", business: { identity: { name: "Demo Salon" } } };
  const input = (over: Partial<OwnerRecapRunInput> = {}): OwnerRecapRunInput => ({
    userId: USER,
    callRowId: ROW,
    workerCallId: ROOM,
    call: { id: ROW, userId: USER, callId: ROOM, createdAt: new Date(Date.UTC(2026, 11, 14, 12)), durationSeconds: 60 },
    cfg: cfgBoth,
    features: {},
    site: "reception",
    fromNumber: CALLER,
    transcriptEntries: 4,
    summary: { forOwner: "Mock recap" },
    unconfirmed: [ok],
    ...over,
  });
  const reset = () => {
    wa.length = 0;
    emails.length = 0;
    logs.length = 0;
    emailRecent = false;
    Object.assign(state, { recent: [], toolEvents: [], toolEventsThrow: false, sentFor: new Set<string>() });
  };
  const enLine = FULL.en.BOOK_NOT_KNOWN;
  const minimalWa = `📞 New call received\n\n${enLine}\n\n— ${ltrIsolate(CALLER)}`;

  // (a) No summary (empty transcript / failed summary): the minimal recap on both channels.
  reset();
  let r = await runOwnerRecap(input({ summary: null, transcriptEntries: 0 }), deps);
  assert.equal(wa.length, 1, "no summary: WhatsApp still sent");
  assert.equal(wa[0].body, minimalWa, "the minimal recap: heading, line, caller");
  assert.equal(emails.length, 1, "no summary: e-mail still sent");
  assert.deepEqual(emails[0][1].unconfirmedLines, [{ key: "BOOK_NOT_KNOWN", date: DATE, time: TIME }]);
  assert.equal(emails[0][1].forOwner, "");
  assert.deepEqual([r.ownerSid, r.lines], ["SM_MOCK_1", 1]);
  const sentEv = logs.find((l) => l.event === LINES_SENT_EVENT)!;
  assert.deepEqual(sentEv.metadata, { callId: ROW, workerCallId: ROOM, lines: 1, kinds: ["BOOK_NOT_KNOWN"], channels: ["whatsapp", "email"] });
  // Nothing beyond what the recap shows: no date, time, number or address in the stored event.
  assert.doesNotMatch(JSON.stringify(sentEv), /2026-12-14|14:30|5550001111|5550002222|example\.com/);

  // (b) No summary and no unconfirmed write: nothing (today's skip).
  reset();
  r = await runOwnerRecap(input({ summary: null, unconfirmed: [] }), deps);
  assert.deepEqual([wa.length, emails.length, r.ownerSid], [0, 0, null]);

  // (c) A one-entry transcript: the line goes; without it, the usual skip.
  reset();
  await runOwnerRecap(input({ transcriptEntries: 1 }), deps);
  assert.equal(wa.length, 1, "short transcript + line → sent");
  assert.ok(wa[0].body!.startsWith(`📞 New call received\n\n${enLine}\n\nMock recap`));
  assert.equal(emails.length, 1, "short transcript + line → e-mail sent");
  reset();
  await runOwnerRecap(input({ transcriptEntries: 1, unconfirmed: [] }), deps);
  assert.deepEqual([wa.length, emails.length], [0, 0], "short transcript, no line → skipped as before");
  assert.equal(logs.find((l) => l.event === "whatsapp_skipped_owner_dedup")?.metadata?.reason, "transcript_too_short");

  // (d) The 5-minute dedup: the line goes; without it, the usual skip.
  reset();
  state.recent = [{ event: "whatsapp_sent_owner", metadata: { sid: "SM_EARLIER" } }];
  emailRecent = true;
  await runOwnerRecap(input(), deps);
  assert.deepEqual([wa.length, emails.length], [1, 1], "dedup window + line → sent on both channels");
  reset();
  state.recent = [{ event: "whatsapp_sent_owner", metadata: { sid: "SM_EARLIER" } }];
  emailRecent = true;
  await runOwnerRecap(input({ unconfirmed: [] }), deps);
  assert.deepEqual([wa.length, emails.length], [0, 0], "dedup window, no line → skipped as before");
  assert.equal(logs.find((l) => l.event === "whatsapp_skipped_owner_dedup")?.metadata?.reason, "dedup_recent_owner_message");
  // An earlier send reported undelivered does not dedup (today's rule).
  reset();
  state.recent = [
    { event: "whatsapp_sent_owner", metadata: { sid: "SM_X" } },
    { event: "whatsapp_undelivered_owner", metadata: { sid: "SM_X" } },
  ];
  await runOwnerRecap(input({ unconfirmed: [] }), deps);
  assert.equal(wa.length, 1);

  // (e) One line-bearing recap per call: a retried call-end sends no line again.
  reset();
  await runOwnerRecap(input({ summary: null }), deps);
  assert.equal(wa.length, 1);
  await runOwnerRecap(input({ summary: null }), deps);
  assert.equal(wa.length, 1, "retry without a summary: nothing more");
  assert.ok(logs.some((l) => l.event === "owner_recap_lines_duplicate"));
  state.recent = [{ event: "whatsapp_sent_owner", metadata: { sid: "SM_MOCK_1" } }];
  await runOwnerRecap(input(), deps);
  assert.equal(wa.length, 1, "retry with a summary: the line is gone, so the usual dedup applies");
  // Another call of the same account still gets its own line.
  await runOwnerRecap(input({ workerCallId: "mock-room-hash-0002", summary: null }), deps);
  assert.equal(wa.length, 2);

  // (f) A fact beats a maybe, through the call's events; unreadable events → "not known".
  reset();
  state.toolEvents = [ev("book_success", { eventId: "g1", date: DATE, time: TIME })];
  await runOwnerRecap(input({ summary: null }), deps);
  assert.equal(wa[0].body, `📞 New call received\n\n${FULL.en.BOOK_DONE}\n\n— ${ltrIsolate(CALLER)}`);
  reset();
  state.toolEventsThrow = true;
  await runOwnerRecap(input({ summary: null }), deps);
  assert.equal(wa[0].body, minimalWa, "events unreadable → never 'done'");

  // (f2) An account with nowhere to record an order has no sheet to check. Asked only for an order not known; unreadable → check.
  const order: UnconfirmedWrite = { tool: "order", outcome: "not_known" };
  const orderLine = async (unconfirmed: UnconfirmedWrite[], ordersKept?: () => Promise<boolean>) => {
    reset();
    let asked = 0;
    await runOwnerRecap(input({ summary: null, unconfirmed }), { ...deps, ...(ordersKept ? { ordersKept: () => (asked++, ordersKept()) } : {}) });
    return [emails[0][1].unconfirmedLines!.map((l) => l.key), asked];
  };
  assert.deepEqual(await orderLine([order], async () => false), [["ORDER_NOT_RECORDED"], 1]);
  assert.equal(wa[0].body, `📞 New call received\n\n${FULL.en.ORDER_NOT_RECORDED}\n\n— ${ltrIsolate(CALLER)}`);
  assert.deepEqual(await orderLine([order], async () => true), [["ORDER_NOT_KNOWN"], 1]);
  assert.deepEqual(await orderLine([order]), [["ORDER_NOT_KNOWN"], 0]);
  assert.deepEqual(await orderLine([order], async () => Promise.reject(new Error("db down"))), [["ORDER_NOT_KNOWN"], 1]);
  assert.deepEqual(await orderLine([ok, { tool: "order", outcome: "done" }], async () => false), [["BOOK_NOT_KNOWN", "ORDER_DONE"], 0]);

  // (g) The recap's language: the account's primary language (he here).
  reset();
  await runOwnerRecap(input({ summary: null, cfg: { ...cfgBoth, primaryLanguage: "he" } }), deps);
  assert.equal(wa[0].body, `${stringsFor("he")("heading")}\n\n${FULL.he.BOOK_NOT_KNOWN}\n\n— ${ltrIsolate(CALLER)}`);

  // (h) A failed WhatsApp send is reported; the e-mail still goes; the event says which channel.
  reset();
  ownerRecapWhatsAppDeps.send = async () => ({ ok: false, error: "mock failure" });
  r = await runOwnerRecap(input({ summary: null }), deps);
  // calls.whatsapp_error gets the closed code, never the provider text (no `failure` → provider_error).
  assert.equal(r.ownerError, "owner: provider_error");
  reset();
  ownerRecapWhatsAppDeps.send = async () => ({ ok: false, error: "Twilio 400: +15550002222 https://www.twilio.com/docs/errors/21211", failure: "invalid_number" });
  r = await runOwnerRecap(input({ summary: null }), deps);
  assert.equal(r.ownerError, "owner: invalid_number", "the send's own closed code");
  assert.deepEqual((logs.find((l) => l.event === LINES_SENT_EVENT)!.metadata as { channels: string[] }).channels, ["email"]);
  ownerRecapWhatsAppDeps.send = async (o) => {
    wa.push(o);
    return { ok: true, sid: `SM_MOCK_${wa.length}` };
  };

  // ── 6. THE ONE PREDICATE: config flag == the senders' decision ────────
  const SITES: Site[] = ["reception", "vox", "leads"];
  const ENVS: Array<Record<string, string | undefined>> = [
    {},
    { EMAIL_FROM: "Demo <noreply@example.com>" },
    { EMAIL_FROM_VOX: "Vox <noreply@example.com>" },
    { EMAIL_FROM_LEADS: "Leads <noreply@example.com>" },
    { EMAIL_FROM: "  " },
  ];
  let cases = 0;
  let trues = 0;
  for (const ownerWhatsapp of [OWNER, "", "   "]) {
    for (const features of [{ whatsapp_recap: true }, { whatsapp_recap: false }, {}]) {
      for (const ownerRecapEmailEnabled of [true, false]) {
        for (const ownerRecapEmail of ["owner@example.com", ""]) {
          for (const site of SITES) {
            for (const env of ENVS) {
              reset();
              const cfg = { ownerWhatsapp, ownerRecapEmail, ownerRecapEmailEnabled, primaryLanguage: "en", business: {} };
              // The session config's value (lib/agent/session-config/inbound.ts).
              const flag = canDeliverOwnerRecapSafely(cfg, features, site, env);
              // The senders, for a line-bearing minimal recap, reading the same env.
              ownerRecapEmailDeps.senderConfigured = (s) => accountEmailSenderConfigured(s, env);
              await runOwnerRecap(input({ cfg, features, site, summary: null }), { ...deps, senderConfigured: (s) => accountEmailSenderConfigured(s, env) });
              const delivered: boolean = wa.length + emails.length > 0;
              const label = JSON.stringify({ cfg, features, site, env });
              assert.equal(flag, delivered, `canDeliverOwnerRecap ⇔ the line is sent: ${label}`);
              // Today it is the same value as hasOwnerChannel (same gates).
              assert.equal(flag, hasOwnerChannel(cfg, features, site, env), `== hasOwnerChannel: ${label}`);
              cases++;
              if (flag) trues++;
            }
          }
        }
      }
    }
  }
  assert.ok(trues > 0 && trues < cases, `both outcomes covered (${trues}/${cases})`);
  // Fail-closed: a throwing config → false.
  const throwing = new Proxy({}, { get: () => { throw new Error("injected"); } });
  assert.equal(canDeliverOwnerRecapSafely(throwing as never, {}, "reception", {}), false);

  console.log(`owner-recap-unconfirmed: payload, lines (fr/en/he, TZ=${process.env.TZ}), placement, skip paths, predicate (${cases} channel cases) OK`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
