// Safe errors on the wire (W1): the copy, the screens and the helpers.
//   1. Copy: every SafeErrors key in fr / en / he, VERBATIM the approved
//      list; no "[COPY PENDING]" anywhere in the messages (cannot ship with a
//      placeholder); HE writes "Google" in Latin; the namespace reaches the
//      public pages (the sign-up wizard).
//   2. Screens: what the wizard / calendar table show for a failed response
//      (our sentence for its code, the step's sentence for anything else, never
//      the body's text), with the REAL translator over the real messages; the
//      components compute it only that way; the Google notice renders the
//      sentence for google=error and nothing otherwise.
//   3. The console rule (lib/engine-visibility.ts): a tenant sees the fixed
//      sentence on error events, the admin keeps the raw row.
//   4. The server helper: the log detail (scrubSecrets + PII mask), the wire body.
// Mock data only. Run with:  npx tsx scripts/tests/safe-errors.test.ts

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { NextIntlClientProvider } from "next-intl";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "use-intl/core";

import { GoogleConnectNotice } from "../../components/GoogleConnectNotice";
import { CONSOLE_EVENTS_FR, CONSOLE_EVENTS_NAMESPACE } from "../../lib/console-theirs-events";
import { PUBLIC_NAMESPACES } from "../../i18n/public-namespaces";
import { detailForLog, errorText, SAFE_ERROR_DETAIL_EVENT, DETAIL_MAX_CHARS } from "../../lib/api/safe-error";
import { ADMIN_ONLY_EVENTS, eventsForViewer, isConsoleErrorEvent } from "../../lib/engine-visibility";
import {
  CONSOLE_INTERNAL_FR,
  SAFE_ERROR_MESSAGE_KEYS,
  SAFE_ERRORS_NAMESPACE,
  safeErrorKey,
} from "../../lib/safe-error-codes";
import { wireWords } from "../wire-words.mjs";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const LOCALES = ["fr", "en", "he"] as const;
const messages = (l: string) => JSON.parse(read(`messages/${l}.json`)) as Record<string, Record<string, string>>;

// ── 1. Copy ─────────────────────────────────────────────────────────────
const APPROVED: Record<(typeof LOCALES)[number], Record<string, string>> = {
  fr: {
    internal: "Un problème est survenu de notre côté. Réessayez dans quelques minutes.",
    number_unavailable: "Nous n'avons pas pu réserver ce numéro. Réessayez, ou choisissez-en un autre.",
    number_search_failed: "La recherche de numéros n'a pas abouti. Réessayez dans un instant.",
    country_not_open: "Pas encore de numéro français. En attendant, vous pouvez configurer et tester votre agent : choisissez « Configurer mon numéro plus tard ».",
    calendar_unavailable: "L'agenda n'a pas répondu. Réessayez dans un instant.",
    console_internal: "Erreur interne (détail réservé à l'administration)",
    google_connect_failed: "La connexion à Google n'a pas abouti. Réessayez.",
  },
  en: {
    internal: "Something went wrong on our side. Try again in a few minutes.",
    number_unavailable: "We couldn't reserve this number. Try again, or choose another one.",
    number_search_failed: "The number search didn't go through. Try again in a moment.",
    country_not_open: "No French numbers yet. In the meantime, you can set up and test your agent: choose \"Set up my number later\".",
    calendar_unavailable: "The calendar didn't respond. Try again in a moment.",
    console_internal: "Internal error (details visible to administrators only)",
    google_connect_failed: "The Google connection didn't go through. Try again.",
  },
  he: {
    internal: "משהו השתבש אצלנו. נסו שוב בעוד כמה דקות.",
    number_unavailable: "לא הצלחנו לשריין את המספר הזה. נסו שוב, או בחרו מספר אחר.",
    number_search_failed: "חיפוש המספרים לא הצליח. נסו שוב בעוד רגע.",
    country_not_open: "עדיין אין מספרים צרפתיים. בינתיים אפשר להגדיר ולבדוק את הסוכן: בחרו „להגדיר מספר מאוחר יותר”.",
    calendar_unavailable: "היומן לא הגיב. נסו שוב בעוד רגע.",
    console_internal: "שגיאה פנימית (הפרטים גלויים למנהלי המערכת בלבד)",
    google_connect_failed: "ההתחברות ל-Google לא הצליחה. נסו שוב.",
  },
};
{
  for (const l of LOCALES) {
    const ns = messages(l)[SAFE_ERRORS_NAMESPACE];
    assert.ok(ns, `${l}: the ${SAFE_ERRORS_NAMESPACE} namespace exists`);
    assert.deepEqual(Object.keys(ns).sort(), [...SAFE_ERROR_MESSAGE_KEYS].sort(), `${l}: exactly the code keys`);
    assert.deepEqual(ns, APPROVED[l], `${l}: verbatim the approved copy`);
    // No sentence names a supplier, an env var, SQL…: the wire word list, minus
    // "google" in the ONE sentence about connecting Google (the product the tenant connects).
    // Probe first (W2 e): the same check on a sentence carrying a planted word is caught.
    assert.ok(wireWords(`${Object.values(ns)[0]} GOOGLE_CLIENT_SECRET`).includes("env var"), `${l}: probe: the word list sees a planted word in a sentence`);
    for (const [k, v] of Object.entries(ns)) {
      const words = wireWords(v).filter((w: string) => !(k === "google_connect_failed" && w === "google"));
      assert.deepEqual(words, [], `${l}.${k}: no internal word`);
    }
  }
  assert.match(APPROVED.he.google_connect_failed, /ל-Google/, "HE: Google in Latin, with the maqaf");
  // Nothing may ship with a placeholder: no "[COPY PENDING]" in any messages file.
  const files = readdirSync(join(ROOT, "messages")).filter((f) => f.endsWith(".json"));
  assert.ok(files.length >= 3, "the messages files were read");
  for (const f of files) assert.doesNotMatch(read(`messages/${f}`), /\[COPY PENDING\]/, `messages/${f}: no "[COPY PENDING]" placeholder`);
  assert.equal(APPROVED.fr.console_internal, CONSOLE_INTERNAL_FR, "the server's fr fallback is the approved sentence");
  // The client components name it literally (public-messages.test.ts walks literal namespaces only).
  assert.equal(SAFE_ERRORS_NAMESPACE, "SafeErrors");
  assert.ok((PUBLIC_NAMESPACES as readonly string[]).includes(SAFE_ERRORS_NAMESPACE), "the sign-up wizard (a public page) receives the namespace");
  console.log("ok: 1. copy verbatim in fr / en / he, no placeholder, public namespace");
}

// ── 2. Screens ──────────────────────────────────────────────────────────
{
  const sentence = (l: (typeof LOCALES)[number], body: unknown, fallback: Parameters<typeof safeErrorKey>[1]) => {
    const t = createTranslator({ locale: l, messages: messages(l) as never, namespace: SAFE_ERRORS_NAMESPACE as never }) as unknown as (k: string) => string;
    return t(safeErrorKey(body, fallback));
  };
  // The bodies main sent (raw supplier / env / SQL text) and the bodies W1 sends.
  const RAW = [
    { error: "Twilio non configuré (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN manquant)" },
    { error: 'Failed query: update "users" set "display_name" = $1\nparams: x' },
    { error: "Google Calendar API has not been used in project 1 before" },
    { error: "Ce compte a déjà un numéro provisionné." },
    {},
    null,
  ];
  for (const l of LOCALES) {
    // Wizard, number search (wizard.tsx search()).
    assert.equal(sentence(l, { error: "number_search_failed" }, "number_search_failed"), APPROVED[l].number_search_failed);
    // Wizard, number step (wizard.tsx purchase()).
    assert.equal(sentence(l, { error: "number_unavailable" }, "number_unavailable"), APPROVED[l].number_unavailable);
    assert.equal(sentence(l, { error: "internal" }, "number_unavailable"), APPROVED[l].internal, "a known code shows its own sentence");
    // Calendar table (saveEdit / cancelEvent).
    assert.equal(sentence(l, { error: "calendar_unavailable" }, "calendar_unavailable"), APPROVED[l].calendar_unavailable);
    for (const body of RAW) {
      assert.equal(sentence(l, body, "number_search_failed"), APPROVED[l].number_search_failed, `${l}: raw text never shown (search)`);
      assert.equal(sentence(l, body, "number_unavailable"), APPROVED[l].number_unavailable, `${l}: raw text never shown (provision)`);
      assert.equal(sentence(l, body, "calendar_unavailable"), APPROVED[l].calendar_unavailable, `${l}: raw text never shown (calendar)`);
    }
  }
  // The components set their error ONLY through that mapping (the wire body's text is never read).
  const wizard = read("app/[locale]/onboarding/wizard.tsx");
  const table = read("app/[locale]/dashboard/calendar/calendar-table.tsx");
  assert.match(wizard, /setError\(tErr\(safeErrorKey\(data, "number_search_failed"\)\)\)/);
  assert.match(wizard, /setError\(tErr\(safeErrorKey\(data, "number_unavailable"\)\)\)/);
  assert.equal(table.match(/setError\(tErr\(safeErrorKey\(data, "calendar_unavailable"\)\)\)/g)?.length, 2, "calendar: PUT and DELETE");
  for (const [name, src] of [["wizard", wizard], ["calendar-table", table]] as const) {
    assert.doesNotMatch(src, /data\??\.error/, `${name}: never reads data.error`);
  }

  // The Google notice (the page ?google=error lands on): real component, static render.
  type ProviderProps = ComponentProps<typeof NextIntlClientProvider>;
  const html = (status: string | null, l: string) =>
    renderToStaticMarkup(
      createElement(NextIntlClientProvider, { locale: l, messages: messages(l), timeZone: "UTC" } as ProviderProps, createElement(GoogleConnectNotice, { status })),
    );
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;");
  for (const l of LOCALES) {
    const out = html("error", l);
    assert.ok(out.includes(esc(APPROVED[l].google_connect_failed)), `${l}: google=error → the sentence (${out})`);
    assert.match(out, /role="alert"/);
    for (const other of [null, "connected", "denied", "anything"]) assert.equal(html(other, l), "", `${l}: google=${other} → nothing`);
  }
  // Rendered where the callback returns (the dashboard layout, the onboarding page), inside Suspense.
  for (const f of ["app/[locale]/dashboard/layout.tsx", "app/[locale]/onboarding/page.tsx"]) {
    assert.match(read(f), /<Suspense fallback=\{null\}>\s*<GoogleConnectNoticeFromUrl/, `${f}: renders the notice`);
  }
  // The callback's default return (/onboarding) of an onboarded tenant redirects to the
  // dashboard: the failure status (our fixed value only) rides along so the notice shows.
  assert.match(read("app/[locale]/onboarding/page.tsx"), /redirect\(google === "error" \? "\/dashboard\?google=error" : "\/dashboard"\)/);
  console.log("ok: 2. screens: our sentence for the code, never the body's text; Google notice");
}

// ── 3. Console rule ─────────────────────────────────────────────────────
{
  const rows = [
    // W2 b: tenant-class names (an unknown name is no longer returned at all).
    { id: "a", level: "error", event: "summary_failed", message: "Résumé échoué : OPENAI_API_KEY manquante", metadata: { error: "OpenAI summary: 401 sk-proj-x" } },
    { id: "b", level: "warn", event: "tenant_sync_errors", message: "Sync : 1 erreur(s) — resend 401", metadata: { errors: ["x"] } },
    { id: "c", level: "warn", event: "auto_hangup", message: "Silence prolongé", metadata: { seconds: 30 } },
    { id: "d", level: "info", event: "call_started", message: "Appel", metadata: { roomName: "r" } },
    { id: "e", level: "error", event: SAFE_ERROR_DETAIL_EVENT, message: "detail", metadata: {} },
  ];
  assert.ok(ADMIN_ONLY_EVENTS.has(SAFE_ERROR_DETAIL_EVENT), "the helper's event is admin-only");
  assert.deepEqual(rows.map((r) => isConsoleErrorEvent(r)), [true, true, false, false, true]);
  const tenant = eventsForViewer(rows, false, { internalErrorMessage: APPROVED.he.console_internal });
  assert.deepEqual(tenant.map((r) => r.id), ["a", "b", "c", "d"], "the detail event is dropped for a tenant");
  for (const id of ["a", "b"]) {
    const r = tenant.find((x) => x.id === id)!;
    assert.equal(r.message, APPROVED.he.console_internal, `${id}: the viewer's sentence`);
    assert.deepEqual(r.metadata, {}, `${id}: no metadata`);
  }
  assert.equal(tenant.find((x) => x.id === "c")!.message, "Silence prolongé", "an ordinary warn is unchanged");
  assert.equal(eventsForViewer(rows, false).find((x) => x.id === "a")!.message, CONSOLE_INTERNAL_FR, "fr fallback");
  assert.deepEqual(eventsForViewer(rows, true), rows, "the admin keeps every raw row");
  console.log("ok: 3. console: tenant sees the fixed sentence on error events, admin the raw text");
}

// ── 3b. "theirs" events: allow-list per event (tenant only) ─────────────
{
  const U = "11111111-1111-4111-8111-111111111111";
  const C = "33333333-3333-4333-8333-333333333333";
  const PLANT = "OpenAI TWILIO_AUTH_TOKEN sk-proj-planted";
  type R = { id: string; level: string; event: string; message: string; metadata: Record<string, unknown>; userId: string };
  const view = (r: R) => eventsForViewer([r], false, { internalErrorMessage: CONSOLE_INTERNAL_FR })[0];
  const admin = (r: R) => eventsForViewer([r], true)[0];
  // [event, level, clean metadata, the allow-listed result, today's message for the clean row]
  const CASES: Array<[string, string, Record<string, unknown>, Record<string, unknown>, string]> = [
    ["agent_webhook_unsafe", "error", { via: "tenant_setting", code: "not_https" }, { code: "not_https" }, `Cerveau externe ignoré pour ${U} : adresse refusée (not_https)`],
    ["client_agent_no_secret", "error", { connectorId: C }, { connectorId: C }, `Agent du client ignoré pour ${U} : connecteur sans secret`],
    ["client_agent_no_secret", "error", {}, {}, `Agent du client ignoré pour ${U} : activé sans secret`],
    ["client_agent_unsafe", "error", { code: "blocked_address" }, { code: "blocked_address" }, `Agent du client ignoré pour ${U} : adresse refusée (blocked_address)`],
    ["client_agent_unsafe_url", "error", { reason: "internal_hostname", origin: { calledNumber: "+972500000000" }, callId: "c1" }, { reason: "internal_hostname" }, "Client agent URL refused (internal_hostname); no request sent"],
    ["agent_webhook_unsafe_url", "error", { reason: "dns_failure", callId: "c1" }, { reason: "dns_failure" }, "Agent webhook URL refused (dns_failure); no request sent"],
    ["google_oauth_denied", "warn", { error: "access_denied" }, { error: "access_denied" }, "Google OAuth refusé : access_denied"],
    [
      "manual_sync_failed",
      "warn",
      { ok: false, reason: "calendar_fetch_failed", scanned: 0, inserted: 0, updated: 0, skipped: 0, errors: ["events.list: Google API error"], triggeredBy: U },
      { reason: "calendar_fetch_failed", scanned: 0, inserted: 0, updated: 0, skipped: 0, ok: false },
      `Sync manuel ${U} échoué : calendar_fetch_failed`,
    ],
    ["webhook_agent_turn_failed", "warn", { turnId: "t-1", failure: "http", status: 502 }, { failure: "http", status: 502, elapsedMs: 2300 }, "Agent client injoignable ou hors contrat (http, 2300ms)"],
  ];
  for (const [event, level, clean, listed, todayMsg] of CASES) {
    const base: R = { id: "x", level, event, message: event === "webhook_agent_turn_failed" ? "Agent client injoignable ou hors contrat (http, 2300ms)" : todayMsg, metadata: clean, userId: U };
    // Clean row: today's text, the listed fields byte-equal, nothing else.
    const v = view(base);
    assert.equal(v.message, todayMsg, `${event}: today's message kept`);
    assert.equal(JSON.stringify(v.metadata), JSON.stringify(listed), `${event}: exactly the allow-listed fields, byte-equal`);
    // Planted: in a NON-listed field, in the stored message (the free-text slot), and in every listed slot.
    const planted: R = {
      ...base,
      message: `${base.message} ${PLANT}`,
      metadata: { ...clean, extra: PLANT, error_detail: PLANT, ...Object.fromEntries(Object.keys(listed).map((k) => [k, PLANT])) },
    };
    const pv = view(planted);
    const bytes = JSON.stringify(pv);
    for (const w of ["OpenAI", "TWILIO_AUTH_TOKEN", "sk-proj-planted", "extra", "error_detail"]) assert.ok(!bytes.includes(w), `${event}: planted "${w}" is gone (${bytes})`);
    // Today's wording of google_oauth_denied names "Google OAuth" (wording pass later, VP): only those two words are tolerated there.
    const tolerated = event === "google_oauth_denied" ? ["google", "OAuth"] : [];
    // Probe first (W2 e): the planted row itself, serialized the same way, IS caught.
    assert.ok(wireWords(JSON.stringify(planted)).filter((w: string) => !tolerated.includes(w)).length > 0, `${event}: probe: the planted row is seen by the word list`);
    assert.deepEqual(wireWords(bytes).filter((w: string) => !tolerated.includes(w)), [], `${event}: no listed word`);
    // A planted value where a listed field lives is replaced by "other" (codes) or dropped (numbers / ids).
    for (const [k, val] of Object.entries(pv.metadata as Record<string, unknown>)) assert.ok(val === "other" || typeof val !== "string" || !val.includes("Open"), `${event}.${k}`);
    // The admin keeps the raw row.
    assert.deepEqual(admin(planted), planted, `${event}: the admin keeps the raw row`);
  }
  // google_oauth_denied: an unknown `error` → "other" (and the message too).
  const g = view({ id: "g", level: "warn", event: "google_oauth_denied", message: "Google OAuth refusé : <script>", metadata: { error: "admin_policy_enforced: see https://x" }, userId: U });
  assert.deepEqual(g.metadata, { error: "other" });
  assert.equal(g.message, "Google OAuth refusé : other");
  // agent_webhook_unsafe via=env_override → "ours": the fixed sentence, empty metadata.
  const env = view({ id: "e", level: "error", event: "agent_webhook_unsafe", message: "Cerveau externe ignoré : adresse refusée (not_https)", metadata: { via: "env_override", code: "not_https" }, userId: U });
  assert.equal(env.message, CONSOLE_INTERNAL_FR);
  assert.deepEqual(env.metadata, {});
  // The new "ours" warn events (W1 point 3, (2)): the fixed sentence, empty metadata.
  // W2 b: loyalty_sync_failed and greeting_prerender_failed are admin since the
  // allow-list review: not returned at all; the rule itself still holds (isConsoleErrorEvent).
  for (const [event, extra] of [["loyalty_sync_failed", {}], ["greeting_prerender_failed", {}], ["call_transfer", { ok: false, error: PLANT }]] as const) {
    const r = { id: "o", level: "warn", event, message: `failed: ${PLANT}`, metadata: { ...extra, reason: PLANT }, userId: U };
    assert.equal(isConsoleErrorEvent(r), true, `${event}: an "ours" event`);
    const o = view(r);
    if (event !== "call_transfer") {
      assert.equal(o, undefined, `${event}: admin since W2, never returned`);
      continue;
    }
    assert.equal(o.message, CONSOLE_INTERNAL_FR, `${event}: fixed sentence`);
    assert.deepEqual(o.metadata, {}, `${event}: no metadata`);
  }
  // A successful transfer (info) stays as it is.
  const ok = view({ id: "k", level: "info", event: "call_transfer", message: "Call transferred to the business", metadata: { ok: true, reason: "asked" }, userId: U });
  assert.equal(ok.message, "Call transferred to the business");
  console.log("ok: 3b. theirs events: allow-list per event, planted words gone, listed fields byte-equal; new ours events");
}

// ── 3c. Admin actions on a customer's row: localized line, no identity ──
{
  const APPROVED_CE: Record<string, Record<string, string>> = {
    fr: {
      manual_sync: "Synchronisation de l'agenda effectuée",
      manual_sync_admin: "Synchronisation de l'agenda effectuée par l'administration",
      calendar_selected: "Agenda sélectionné : {name}",
      calendar_selected_admin: "Agenda sélectionné : {name} par l'administration",
      calendar_selected_unnamed: "Agenda sélectionné",
      calendar_selected_unnamed_admin: "Agenda sélectionné par l'administration",
    },
    en: {
      manual_sync: "Calendar sync completed",
      manual_sync_admin: "Calendar sync completed by the administration",
      calendar_selected: "Calendar selected: {name}",
      calendar_selected_admin: "Calendar selected: {name} by the administration",
      calendar_selected_unnamed: "Calendar selected",
      calendar_selected_unnamed_admin: "Calendar selected by the administration",
    },
    he: {
      manual_sync: "סנכרון היומן הושלם",
      manual_sync_admin: "סנכרון היומן הושלם על ידי מנהלי המערכת",
      calendar_selected: "נבחר היומן: {name}",
      calendar_selected_admin: "מנהלי המערכת בחרו את היומן: {name}",
      calendar_selected_unnamed: "נבחר היומן",
      calendar_selected_unnamed_admin: "מנהלי המערכת בחרו את היומן",
    },
  };
  // VP 17/12: the owner log's generic line and the coded WhatsApp / reminder sentences (approved).
  const CODED_APPROVED: Record<string, Record<string, string>> = {
    fr: {
      generic: "Un événement a été enregistré.",
      appointment_reminder_sent: "Rappel de rendez-vous envoyé au client.",
      appointment_reminder_failed: "Le rappel de rendez-vous n'a pas pu être envoyé au client{reason}.",
      reminders_no_country_code: "Rappels non envoyés : {count}. Le numéro du client n'a pas d'indicatif de pays ou est mal écrit. Corrigez-le dans le rendez-vous (ex. +33 6…, sans le 0).",
      whatsapp_failed_owner: "Le résumé d'appel n'a pas pu vous être envoyé sur WhatsApp{reason}.",
      notify_failed: "La notification n'a pas pu vous être envoyée sur WhatsApp{reason}.",
      whatsapp_failed_client: "Le message WhatsApp au client n'a pas pu être envoyé{reason}.",
      owner_digest_failed: "Votre récapitulatif n'a pas pu vous être envoyé{reason}.",
      whatsapp_undelivered_owner: "Un message WhatsApp ne vous a pas été remis{reason}.",
      whatsapp_undelivered_client: "Un message WhatsApp n'a pas été remis au client{reason}.",
      reason_suffix: " : {reason}",
      failure_invalid_number: "numéro invalide",
      failure_not_on_whatsapp: "ce numéro n'utilise pas WhatsApp",
      failure_outside_window: "délai de réponse de 24 h de WhatsApp dépassé",
      failure_template_rejected: "modèle de message refusé",
      failure_rate_limited: "trop d'envois en peu de temps",
      failure_provider_error: "erreur du service d'envoi",
    },
    en: {
      generic: "An event was recorded.",
      appointment_reminder_sent: "Appointment reminder sent to the client.",
      appointment_reminder_failed: "The appointment reminder couldn't be sent to the client{reason}.",
      reminders_no_country_code: "Reminders not sent: {count}. The customer's number has no country code or isn't written correctly. Correct it in the appointment (e.g. +33 6…, without the 0).",
      whatsapp_failed_owner: "The call summary couldn't be sent to you on WhatsApp{reason}.",
      notify_failed: "The notification couldn't be sent to you on WhatsApp{reason}.",
      whatsapp_failed_client: "The WhatsApp message to the client couldn't be sent{reason}.",
      owner_digest_failed: "Your summary couldn't be sent to you{reason}.",
      whatsapp_undelivered_owner: "A WhatsApp message wasn't delivered to you{reason}.",
      whatsapp_undelivered_client: "A WhatsApp message wasn't delivered to the client{reason}.",
      reason_suffix: ": {reason}",
      failure_invalid_number: "invalid number",
      failure_not_on_whatsapp: "this number doesn't use WhatsApp",
      failure_outside_window: "WhatsApp's 24-hour reply window has passed",
      failure_template_rejected: "message template rejected",
      failure_rate_limited: "too many messages in a short time",
      failure_provider_error: "sending service error",
    },
    he: {
      generic: "נרשם אירוע.",
      appointment_reminder_sent: "תזכורת לפגישה נשלחה ללקוח.",
      appointment_reminder_failed: "לא ניתן היה לשלוח ללקוח את התזכורת לפגישה{reason}.",
      reminders_no_country_code: "תזכורות שלא נשלחו: {count}. במספר של הלקוח חסרה קידומת המדינה או שהוא לא כתוב נכון. תקנו אותו בפגישה (לדוגמה ‎+33 6…, בלי ה-0).",
      whatsapp_failed_owner: "לא ניתן היה לשלוח לכם את סיכום השיחה ב-WhatsApp{reason}.",
      notify_failed: "לא ניתן היה לשלוח לכם את ההתראה ב-WhatsApp{reason}.",
      whatsapp_failed_client: "לא ניתן היה לשלוח את הודעת ה-WhatsApp ללקוח{reason}.",
      owner_digest_failed: "לא ניתן היה לשלוח לכם את הסיכום{reason}.",
      whatsapp_undelivered_owner: "הודעת WhatsApp לא נמסרה לכם{reason}.",
      whatsapp_undelivered_client: "הודעת WhatsApp לא נמסרה ללקוח{reason}.",
      reason_suffix: ": {reason}",
      failure_invalid_number: "מספר לא תקין",
      failure_not_on_whatsapp: "המספר הזה לא משתמש ב-WhatsApp",
      failure_outside_window: "חלון התגובה של 24 שעות ב-WhatsApp חלף",
      failure_template_rejected: "תבנית ההודעה נדחתה",
      failure_rate_limited: "יותר מדי הודעות בזמן קצר",
      failure_provider_error: "שגיאה בשירות השליחה",
    },
  };
  for (const l of LOCALES) Object.assign(APPROVED_CE[l], CODED_APPROVED[l]);
  // VP 18/12: the audit events' owner sentences (closed catalogue; `<event>_bare` = the parameter-free form).
  const AUDIT_APPROVED: Record<string, Record<string, string>> = {
    fr: {
      subscription_checkout_started: "Paiement lancé : {details}.",
      subscription_checkout_started_bare: "Paiement lancé.",
      subscription_paid: "Paiement reçu : {details}.",
      subscription_paid_bare: "Paiement reçu.",
      subscription_payment_failed: "Le paiement n'a pas abouti.",
      subscription_payment_rejected: "Le paiement n'a pas été accepté et n'a pas activé d'abonnement.",
      renewal_reminder_sent: "Rappel de renouvellement envoyé : votre période se termine le {date}.",
      renewal_reminder_sent_bare: "Rappel de renouvellement envoyé.",
      expired_number_warning_sent: "E-mail envoyé : sans paiement, vos numéros seront libérés le {date}.",
      expired_number_warning_sent_bare: "E-mail envoyé : sans paiement, vos numéros seront libérés.",
      signup_verified: "Adresse e-mail confirmée.",
      signup_google: "Compte créé avec Google.",
      trial_paused: "Votre essai a pris fin.",
      trial_override_granted: "Votre essai a été activé jusqu'au {date}.",
      trial_override_granted_bare: "Votre essai a été activé.",
      period_monthly: "mensuel",
      period_annual: "annuel",
      subscription_cancelled: "Abonnement résilié : il reste actif jusqu'au {date}.",
      subscription_cancelled_bare: "Abonnement résilié.",
      subscription_resumed: "Résiliation annulée.",
      subscription_expired: "Votre abonnement a expiré le {date}.",
      subscription_expired_bare: "Votre abonnement a expiré.",
      subscription_downgrade_scheduled: "Passage à {plan} prévu le {date}.",
      subscription_downgrade_scheduled_bare: "Changement de formule prévu.",
      subscription_downgrade_applied: "Votre formule est passée à {plan}.",
      subscription_downgrade_applied_bare: "Votre formule a changé.",
      subscription_schedule_cleared: "Le changement de formule prévu a été annulé.",
      self_account_deleted: "Compte supprimé.",
      provision_success: "Numéro attribué à votre assistant.",
      connector_number_claimed: "Numéro réservé pour votre agent.",
      connector_number_purchase_failed: "Le numéro n'a pas pu être attribué à votre agent.",
      connector_number_released: "Le numéro de votre agent a été libéré.",
      connector_number_released_trial_end: "Le numéro a été libéré à la fin de l'essai.",
      trial_number_released: "Le numéro a été libéré à la fin de l'essai.",
      connector_deleted: "Agent supprimé.",
    },
    en: {
      subscription_checkout_started: "Payment started: {details}.",
      subscription_checkout_started_bare: "Payment started.",
      subscription_paid: "Payment received: {details}.",
      subscription_paid_bare: "Payment received.",
      subscription_payment_failed: "The payment didn't go through.",
      subscription_payment_rejected: "The payment wasn't accepted and didn't activate a subscription.",
      renewal_reminder_sent: "Renewal reminder sent: your period ends on {date}.",
      renewal_reminder_sent_bare: "Renewal reminder sent.",
      expired_number_warning_sent: "E-mail sent: without a payment, your numbers will be released on {date}.",
      expired_number_warning_sent_bare: "E-mail sent: without a payment, your numbers will be released.",
      signup_verified: "E-mail address confirmed.",
      signup_google: "Account created with Google.",
      trial_paused: "Your trial ended.",
      trial_override_granted: "Your trial was activated until {date}.",
      trial_override_granted_bare: "Your trial was activated.",
      period_monthly: "monthly",
      period_annual: "annual",
      subscription_cancelled: "Subscription cancelled: it stays active until {date}.",
      subscription_cancelled_bare: "Subscription cancelled.",
      subscription_resumed: "Cancellation undone.",
      subscription_expired: "Your subscription expired on {date}.",
      subscription_expired_bare: "Your subscription has expired.",
      subscription_downgrade_scheduled: "Switch to {plan} scheduled for {date}.",
      subscription_downgrade_scheduled_bare: "Plan change scheduled.",
      subscription_downgrade_applied: "Your plan changed to {plan}.",
      subscription_downgrade_applied_bare: "Your plan has changed.",
      subscription_schedule_cleared: "The scheduled plan change was cancelled.",
      self_account_deleted: "Account deleted.",
      provision_success: "Number assigned to your assistant.",
      connector_number_claimed: "Number reserved for your agent.",
      connector_number_purchase_failed: "The number couldn't be assigned to your agent.",
      connector_number_released: "Your agent's number was released.",
      connector_number_released_trial_end: "The number was released at the end of the trial.",
      trial_number_released: "The number was released at the end of the trial.",
      connector_deleted: "Agent deleted.",
    },
    he: {
      subscription_checkout_started: "התשלום התחיל: {details}.",
      subscription_checkout_started_bare: "התשלום התחיל.",
      subscription_paid: "התשלום התקבל: {details}.",
      subscription_paid_bare: "התשלום התקבל.",
      subscription_payment_failed: "התשלום לא הושלם.",
      subscription_payment_rejected: "התשלום לא אושר ולא הפעיל מנוי.",
      renewal_reminder_sent: "נשלחה תזכורת לחידוש: התקופה שלכם מסתיימת ב-{date}.",
      renewal_reminder_sent_bare: "נשלחה תזכורת לחידוש.",
      expired_number_warning_sent: "נשלח מייל: ללא תשלום, המספרים שלכם ישוחררו בתאריך {date}.",
      expired_number_warning_sent_bare: "נשלח מייל: ללא תשלום, המספרים שלכם ישוחררו.",
      signup_verified: "כתובת המייל אומתה.", // the file had « האימייל »: VP 10/12 spelling rule (he-email-spelling.test.ts)
      signup_google: "החשבון נוצר עם Google.",
      trial_paused: "תקופת הניסיון שלכם הסתיימה.",
      trial_override_granted: "תקופת הניסיון שלכם הופעלה עד {date}.",
      trial_override_granted_bare: "תקופת הניסיון שלכם הופעלה.",
      period_monthly: "חודשי",
      period_annual: "שנתי",
      subscription_cancelled: "המנוי בוטל: הוא נשאר פעיל עד {date}.",
      subscription_cancelled_bare: "המנוי בוטל.",
      subscription_resumed: "בקשת הביטול הוסרה.",
      subscription_expired: "תוקף המנוי שלכם פג ב-{date}.",
      subscription_expired_bare: "תוקף המנוי שלכם פג.",
      subscription_downgrade_scheduled: "המעבר ל-{plan} מתוכנן ל-{date}.",
      subscription_downgrade_scheduled_bare: "שינוי חבילה מתוכנן.",
      subscription_downgrade_applied: "החבילה שלכם שונתה ל-{plan}.",
      subscription_downgrade_applied_bare: "החבילה שלכם השתנתה.",
      subscription_schedule_cleared: "שינוי החבילה המתוכנן בוטל.",
      self_account_deleted: "החשבון נמחק.",
      provision_success: "מספר הוקצה לעוזר שלכם.",
      connector_number_claimed: "מספר שוריין לסוכן שלכם.",
      connector_number_purchase_failed: "לא ניתן היה להקצות את המספר לסוכן שלכם.",
      connector_number_released: "המספר של הסוכן שלכם שוחרר.",
      connector_number_released_trial_end: "המספר שוחרר בסוף תקופת הניסיון.",
      trial_number_released: "המספר שוחרר בסוף תקופת הניסיון.",
      connector_deleted: "הסוכן נמחק.",
    },
  };
  for (const l of LOCALES) Object.assign(APPROVED_CE[l], AUDIT_APPROVED[l]);
  for (const l of LOCALES) assert.deepEqual(messages(l)[CONSOLE_EVENTS_NAMESPACE], APPROVED_CE[l], `${l}: ConsoleEvents verbatim`);
  assert.deepEqual(CONSOLE_EVENTS_FR, APPROVED_CE.fr, "the server's fr fallback = messages/fr.json");

  const TENANT = "11111111-1111-4111-8111-111111111111";
  const ADMIN_ID = "99999999-9999-4999-8999-999999999999";
  const textFor = (l: (typeof LOCALES)[number]) => {
    const t = createTranslator({ locale: l, messages: messages(l) as never, namespace: CONSOLE_EVENTS_NAMESPACE as never }) as unknown as (k: string, v?: Record<string, string>) => string;
    return (k: string, v?: { name?: string }) => t(k, v as Record<string, string>);
  };
  type R = { id: string; level: string; event: string; message: string; metadata: Record<string, unknown>; userId: string };
  const view = (r: R, l: (typeof LOCALES)[number] = "fr") => eventsForViewer([r], false, { consoleText: textFor(l) as never })[0];
  const CASES: Array<{ event: string; meta: (actor: string) => Record<string, unknown>; msg: (actor: string) => string; listed: Record<string, unknown> }> = [
    {
      event: "manual_sync",
      meta: (a) => ({ ok: true, scanned: 4, inserted: 1, updated: 2, skipped: 1, errors: [], triggeredBy: a }),
      msg: (a) => `Sync manuel ${TENANT} : +1, ↻2 sur 4 (120ms) ${a}`,
      listed: { scanned: 4, inserted: 1, updated: 2, skipped: 1, ok: true },
    },
    {
      event: "calendar_selected",
      meta: (a) => ({ calendarId: "primary", selectedBy: a }),
      msg: (a) => `${a} a sélectionné le calendrier primary pour ${TENANT}`,
      listed: { calendarId: "primary" },
    },
    // trial_override_granted: an audit event since 18/12, its owner sentence is
    // pinned in scripts/tests/audit-owner-labels.test.ts.
  ];
  for (const c of CASES) {
    for (const [actor, byAdmin] of [[TENANT, false], [ADMIN_ID, true]] as const) {
      const row: R = { id: c.event, level: "info", event: c.event, message: c.msg(actor), metadata: { ...c.meta(actor), note: ADMIN_ID, [ADMIN_ID]: ADMIN_ID }, userId: TENANT };
      for (const l of LOCALES) {
        const v = view(row, l);
        const bytes = JSON.stringify({ message: v.message, metadata: v.metadata });
        assert.ok(!bytes.includes(ADMIN_ID), `${c.event} (${l}): the admin id is gone (${bytes})`);
        assert.ok(!bytes.includes(TENANT), `${c.event} (${l}): no account id at all`);
        assert.equal(JSON.stringify(v.metadata), JSON.stringify(c.listed), `${c.event}: only the listed fields`);
        const key = c.event === "trial_override_granted" ? "trial_override_granted" : `${c.event}${byAdmin ? "_admin" : ""}`;
        assert.equal(v.message, APPROVED_CE[l][key].replace("{name}", "primary"), `${c.event} (${l}, actor ${byAdmin ? "admin" : "self"})`);
      }
      // The suffix appears only when the actor is another account.
      if (c.event !== "trial_override_granted") assert.equal(view(row).message.includes("par l'administration"), byAdmin, `${c.event}: suffix iff actor ≠ row user`);
      assert.deepEqual(eventsForViewer([row], true)[0], row, `${c.event}: the admin keeps the raw row`);
    }
  }
  // No clear, safe name (hashed, address-like, an id): the sentence simply ends, no colon, no dash,
  // in every locale, self and admin variants.
  for (const meta of [{ calendarIdHash: "abc123" }, { calendarId: "team@group.calendar.google.com" }, { calendarId: ADMIN_ID }, {}]) {
    for (const [actor, key] of [[TENANT, "calendar_selected_unnamed"], [ADMIN_ID, "calendar_selected_unnamed_admin"]] as const) {
      for (const l of LOCALES) {
        const v = view({ id: "c", level: "info", event: "calendar_selected", message: "x", metadata: { ...meta, selectedBy: actor }, userId: TENANT }, l);
        assert.equal(v.message, APPROVED_CE[l][key], `${l} ${key}`);
        assert.ok(!/[:—–-]/.test(v.message), `${l} ${key}: no colon, no dash (${v.message})`);
        assert.deepEqual(v.metadata, {});
      }
    }
  }
  // With a safe name: the colon form.
  for (const l of LOCALES) assert.match(view({ id: "c", level: "info", event: "calendar_selected", message: "x", metadata: { calendarId: "primary", selectedBy: TENANT }, userId: TENANT }, l).message, /: primary/);
  console.log("ok: 3c. admin actions on a customer row: localized line, « par l'administration » iff actor ≠ row user, no id; admin raw");
}

// ── 4. Server helper ────────────────────────────────────────────────────
{
  const raw =
    "Incorrect API key provided: sk-proj-AbCdEf0123456789xyz. Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abc.def owner jane.doe@example.com +972 50-123-4567 token 0123456789abcdef0123456789abcdef";
  // The safe-error path's log detail: the codebase's ONE secret scrub (scrubSecrets,
  // tested in scrub-secrets.test.ts) after the PII mask, capped: no second scrub helper.
  const s = detailForLog(raw);
  for (const secret of ["sk-proj-AbCdEf0123456789xyz", "eyJhbGciOiJIUzI1NiJ9", "jane.doe@example.com", "50-123-4567", "0123456789abcdef0123456789abcdef"]) {
    assert.ok(!s.includes(secret), `scrubbed: ${secret} (${s})`);
  }
  assert.match(s, /Incorrect API key provided/, "the useful words stay");
  assert.ok(detailForLog("x y ".repeat(5000)).length <= DETAIL_MAX_CHARS, "capped");
  assert.match(read("lib/api/safe-error.ts"), /scrubbedExcerpt\(maskPii\(text\), DETAIL_MAX_CHARS\)/, "goes through lib/security/scrub-secrets.ts");
  assert.doesNotMatch(read("lib/api/safe-error.ts"), /function scrubForLog|\.replace\(\//, "no local scrub left");
  const e = new Error("outer");
  (e as { cause?: unknown }).cause = new Error("inner");
  assert.equal(errorText(e), "outer (cause: inner)");
  assert.equal(errorText("upstream body"), "upstream body");
  assert.equal(errorText({ a: 1 }), '{"a":1}');
  // The wire body is the code only (the route test drives it end to end: wire-words.test.ts).
  const helper = read("lib/api/safe-error.ts");
  assert.match(helper, /NextResponse\.json\(\{ error: d\.code \}, \{ status: d\.status \?\? 500 \}\)/);
  // Server-only: no client component imports the helper.
  for (const f of ["app/[locale]/onboarding/wizard.tsx", "app/[locale]/dashboard/calendar/calendar-table.tsx", "components/GoogleConnectNotice.tsx"]) {
    assert.doesNotMatch(read(f), /lib\/api\/safe-error/, `${f}: never imports the server helper`);
  }
  console.log("ok: 4. detailForLog (scrubSecrets + PII mask, capped) + errorText; code-only body");
}
console.log("safe-errors: ok");
