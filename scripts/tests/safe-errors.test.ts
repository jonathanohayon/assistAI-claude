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
//   4. The server helper: scrubForLog, the wire body.
// Mock data only. Run with:  npx tsx scripts/tests/safe-errors.test.ts

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { NextIntlClientProvider } from "next-intl";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "use-intl/core";

import { GoogleConnectNotice } from "../../components/GoogleConnectNotice";
import { PUBLIC_NAMESPACES } from "../../i18n/public-namespaces";
import { scrubForLog, errorText, SAFE_ERROR_DETAIL_EVENT, SCRUB_MAX_CHARS } from "../../lib/api/safe-error";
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
    calendar_unavailable: "L'agenda n'a pas répondu. Réessayez dans un instant.",
    console_internal: "Erreur interne (détail réservé à l'administration)",
    google_connect_failed: "La connexion à Google n'a pas abouti. Réessayez.",
  },
  en: {
    internal: "Something went wrong on our side. Try again in a few minutes.",
    number_unavailable: "We couldn't reserve this number. Try again, or choose another one.",
    number_search_failed: "The number search didn't go through. Try again in a moment.",
    calendar_unavailable: "The calendar didn't respond. Try again in a moment.",
    console_internal: "Internal error (details visible to administrators only)",
    google_connect_failed: "The Google connection didn't go through. Try again.",
  },
  he: {
    internal: "משהו השתבש אצלנו. נסו שוב בעוד כמה דקות.",
    number_unavailable: "לא הצלחנו לשריין את המספר הזה. נסו שוב, או בחרו מספר אחר.",
    number_search_failed: "חיפוש המספרים לא הצליח. נסו שוב בעוד רגע.",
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
    { id: "a", level: "error", event: "call_summary_failed", message: "Résumé échoué : OPENAI_API_KEY manquante", metadata: { error: "OpenAI summary: 401 sk-proj-x" } },
    { id: "b", level: "warn", event: "welcome_email_failed", message: "Envoi welcome email échoué : resend 401", metadata: { error: "x" } },
    { id: "c", level: "warn", event: "call_auto_hangup", message: "Silence prolongé", metadata: { seconds: 30 } },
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

// ── 4. Server helper ────────────────────────────────────────────────────
{
  const raw =
    "Incorrect API key provided: sk-proj-AbCdEf0123456789xyz. Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abc.def owner jane.doe@example.com +972 50-123-4567 token 0123456789abcdef0123456789abcdef";
  const s = scrubForLog(raw);
  for (const secret of ["sk-proj-AbCdEf0123456789xyz", "eyJhbGciOiJIUzI1NiJ9", "jane.doe@example.com", "50-123-4567", "0123456789abcdef0123456789abcdef"]) {
    assert.ok(!s.includes(secret), `scrubbed: ${secret} (${s})`);
  }
  assert.match(s, /Incorrect API key provided/, "the useful words stay");
  assert.ok(scrubForLog("x".repeat(5000)).length <= SCRUB_MAX_CHARS + 1, "capped");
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
  console.log("ok: 4. scrubForLog + errorText; code-only body");
}
console.log("safe-errors: ok");
