// The owner's event metadata is an ALLOW-LIST per event, default deny
// (lib/event-owner-metadata.ts), applied by lib/engine-visibility.ts
// eventsForViewer to every tenant row it does not rebuild itself.
//   a) EVERY tenant-class event (lib/event-classes.ts), with each allow-listed
//      key AND forbidden keys (provider, twilioSid, sid, engine, model,
//      usage.provider) carrying planted supplier values: 0 supplier hits in
//      the owner's rows (keys and values). Presence: the same rows through the
//      OLD deny-list (stripEngineFromMetadata) hit.
//   b) an unlisted / never-seen event name → metadata {}.
//   c) valid values of the listed keys are kept (the allow-list is not a blank).
//   d) the logs view renders no raw event name for an owner, and does for an admin.
//   e) the owner's MESSAGE: a supplier word planted in the stored message, or a
//      message equal to the event's own code → the rendered line has 0 hits and
//      is never a snake_case code (the fail-closed net, the generic line).
//      Presence: the old pass-through hits.
//   f) the 8 coded WhatsApp / reminder events: their sentence for every failure
//      in fr / en / he, EXACTLY ONE colon and a final full stop; an unknown
//      failure → the sentence with no colon. Presence: a bad sentence is caught.
//   g) a rebuilt theirs line carrying a supplier word (calendar_selected's
//      calendarId) → the generic line.
// Mock values only (+33 1 99 00 …, example.com).
// Run with:  npx tsx scripts/tests/event-owner-metadata.test.ts
import assert from "node:assert/strict";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createElement } from "react";
import { createTranslator } from "use-intl/core";
import { renderToStaticMarkup } from "react-dom/server";

import { renderEventRow, type EventRow } from "../../app/[locale]/dashboard/logs/logs-view";
import { CODED_EVENTS, FAILURE_KEYS } from "../../lib/console-coded-events";
import { CONSOLE_EVENTS_NAMESPACE, type ConsoleText } from "../../lib/console-theirs-events";
import { eventsForViewer, stripEngineFromMetadata } from "../../lib/engine-visibility";
import { EVENT_CLASSES } from "../../lib/event-classes";
import { OWNER_EVENT_METADATA, OWNER_WHATSAPP_FAILURES, ownerEventMetadata, type OwnerKeySpec } from "../../lib/event-owner-metadata";
import { messageForDisplay } from "../../lib/monitoring-label";
import { isSnakeCaseCode } from "../../lib/supplier-words";
import { hits } from "../tenant-bundle-match.mjs";

const supplierHits = (text: string): string[] => [...hits(text).keys()].map(String);

const TENANT_EVENTS = Object.keys(EVENT_CLASSES).filter((n) => EVENT_CLASSES[n] === "tenant");
assert.ok(TENANT_EVENTS.length > 100, "the table's tenant names are read");

/** Planted supplier values, one round each: a plain name, a phone-looking mix, an object, an array. */
const PLANTS: unknown[] = ["twilio", "+33 twilio 0123", { provider: "openai", model: "gpt-realtime" }, ["livekit", "elevenlabs"]];

/** A spec's keys with the planted value (nested specs: each sub-key planted, plus a forbidden sub-key). */
function planted(spec: { readonly [k: string]: OwnerKeySpec }, value: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, s] of Object.entries(spec)) {
    out[k] = typeof s === "function" ? value : { ...planted(s, value), provider: "twilio", twilioSid: "twilio-SM-mock" };
  }
  return out;
}

/** The forbidden keys every row carries. */
const FORBIDDEN = {
  provider: "twilio",
  twilioSid: "twilio-SM00000000000000000000000000000000",
  sid: "twilio-sid-mock",
  callSid: "twilio-CA-mock",
  engine: "openai",
  model: "gpt-realtime-mock",
  topology: { twilio: "ie1", livekit: "eu", engine: "openai-eu" },
  usage: { provider: "openai", model: "openai-mock", totalTokens: 1 },
  detail: "twilio error 21211 from livekit",
};

let n = 0;
const row = (event: string, metadata: unknown, message = "Événement") => ({
  id: `e${++n}`,
  userId: "11111111-1111-4111-8111-111111111111",
  level: "info" as const,
  source: "web",
  event,
  message,
  metadata,
  createdAt: new Date(Date.UTC(2026, 10, 15, 10, 0, n % 60)).toISOString(),
});

function rowsFor(value: unknown) {
  return TENANT_EVENTS.map((event) => {
    const spec = OWNER_EVENT_METADATA[event] ?? {};
    return row(event, { ...FORBIDDEN, ...planted(spec, value) });
  });
}

// a) planted supplier values in every kept key and forbidden keys: 0 hits for the owner
{
  let checked = 0;
  for (const value of PLANTS) {
    const rows = rowsFor(value);
    const owner = eventsForViewer(rows, false);
    assert.ok(owner.length > 100, "most tenant rows reach the owner");
    for (const r of owner) {
      const found = supplierHits(JSON.stringify(r));
      assert.deepEqual(found, [], `${r.event} (plant ${JSON.stringify(value)}): owner row is supplier-free: ${JSON.stringify(r)}`);
      checked++;
    }
    // Presence: the OLD tenant read (deny-list only) let them through.
    const old = rows.map((r) => ({ ...r, metadata: stripEngineFromMetadata(r.metadata as Record<string, unknown>) }));
    const oldHits = old.filter((r) => supplierHits(JSON.stringify(r)).length > 0).length;
    assert.ok(oldHits >= TENANT_EVENTS.length - 5, `presence: the old deny-list leaks on (almost) every row (${oldHits})`);
    // Presence: the admin's read keeps them.
    assert.ok(supplierHits(JSON.stringify(eventsForViewer(rows, true))).length > 0, "presence: the admin's rows keep them");
  }
  console.log(`a) ${checked} owner rows supplier-free (${TENANT_EVENTS.length} tenant events × ${PLANTS.length} plants)`);
}

// The breach as reported: connector_number_released's top-level provider, provision_success's twilioSid.
{
  const breach = [
    row("connector_number_released", { claimId: "c1", accountId: "a1", connectorId: "k1", provider: "twilio" }),
    row("connector_number_claimed", { provider: "twilio", recheckMs: 1840 }),
    row("connector_number_purchase_failed", { provider: "dry" }),
    row("provision_success", { twilioSid: "PN00000000000000000000000000000000", number: "+33199000001" }),
  ];
  const owner = eventsForViewer(breach, false);
  for (const r of owner) assert.deepEqual(r.metadata, {}, `${r.event}: no metadata for the owner`);
  assert.equal(supplierHits(JSON.stringify(owner)).length, 0);
  assert.ok(JSON.stringify(eventsForViewer(breach, true)).includes('"provider":"twilio"'), "presence: the admin keeps provider");
  assert.ok(JSON.stringify(eventsForViewer(breach, true)).includes("twilioSid"), "presence: the admin keeps twilioSid");
}

// b) an unlisted / never-seen event → {}
{
  assert.deepEqual(ownerEventMetadata("never_seen_event_mock", { a: 1, provider: "twilio" }), {});
  assert.deepEqual(ownerEventMetadata("book_success", { date: "2026-11-15", time: "10:00", provider: "twilio" }), {});
  assert.deepEqual(ownerEventMetadata("toString", { a: 1 }), {}, "no prototype key is a listed event");
  assert.deepEqual(ownerEventMetadata("call_received", null), {});
  assert.deepEqual(ownerEventMetadata("call_received", ["+33199000001"]), {});
  // An unlisted tenant event read through eventsForViewer: {} too.
  const [r] = eventsForViewer([row("book_success", { date: "2026-11-15", provider: "twilio" })], false);
  assert.deepEqual(r.metadata, {});
  // Presence: a listed event keeps its listed key.
  assert.deepEqual(ownerEventMetadata("call_received", { toNumber: "+33199000001" }), { toNumber: "+33199000001" });
}

// c) valid values of every listed key are kept; extra sub-keys are not
{
  const started = ownerEventMetadata("call_started", {
    roomName: "livetest-11111111-1111-4111-8111-111111111111-mabc12",
    origin: { kind: "sip", calledNumber: "+33199000001", channel: "pstn", provider: "twilio" },
    provider: "twilio",
  });
  assert.deepEqual(started, {
    roomName: "livetest-11111111-1111-4111-8111-111111111111-mabc12",
    origin: { kind: "sip", calledNumber: "+33199000001" },
  });
  assert.deepEqual(ownerEventMetadata("call_started", { roomName: "call-_+33199000002_twilio", origin: { kind: "twilio" } }), {}, "inbound room names and unknown kinds dropped");
  assert.deepEqual(
    ownerEventMetadata("call_received", { toNumber: "+33199000001", fromLast4: "0123", fromNumber: "+33199000123", callId: "c1", fromHash: "abc" }),
    { toNumber: "+33199000001", fromLast4: "0123", fromNumber: "+33199000123" },
  );
}

// d) the logs view: no raw event name for an owner, the name for an admin
{
  const html = (r: EventRow, admin: boolean) =>
    renderToStaticMarkup(createElement("ul", null, renderEventRow(r, new Set(), () => {}, "fr-FR", admin)));
  let owners = 0;
  for (const event of TENANT_EVENTS) {
    const r: EventRow = { id: `v-${event}`, level: "info", source: "web", event, message: "Message visible", metadata: null, createdAt: "2026-11-15T10:00:00.000Z" };
    const ownerHtml = html(r, false);
    assert.ok(!ownerHtml.includes(event), `${event}: the owner's row does not show the raw name`);
    assert.ok(ownerHtml.includes("Message visible"), `${event}: the owner's row shows its message`);
    assert.ok(html(r, true).includes(event), `${event}: presence, the admin's row shows the raw name`);
    owners++;
  }
  console.log(`d) ${owners} event names hidden from the owner's row, shown to the admin`);
}

const ROOT = new URL("../../", import.meta.url).pathname;
const LOCALES = ["fr", "en", "he"] as const;
type Locale = (typeof LOCALES)[number];
const catalogue = (l: Locale) =>
  (JSON.parse(readFileSync(join(ROOT, `messages/${l}.json`), "utf8")) as Record<string, Record<string, string>>)[CONSOLE_EVENTS_NAMESPACE];
const textFor = (l: Locale): ConsoleText => {
  const t = createTranslator({ locale: l, messages: { [CONSOLE_EVENTS_NAMESPACE]: catalogue(l) } as never, namespace: CONSOLE_EVENTS_NAMESPACE as never }) as unknown as (
    k: string,
    v?: Record<string, string>,
  ) => string;
  return (k, v) => t(k, v as Record<string, string>);
};

// e) the owner's message: planted supplier words / the event's own code → never shown
{
  const PLANTED_MESSAGES = (event: string) => [
    "Erreur twilio 21211 : le fournisseur openai a refusé",
    "Échec LIVEKIT (room +33 1 99 00 01 23)",
    "tool book_appointment failed",
    event,
    `  ${event}  `,
  ];
  let checked = 0;
  for (const l of LOCALES) {
    const text = textFor(l);
    const generic = catalogue(l).generic;
    for (const event of TENANT_EVENTS) {
      for (const message of PLANTED_MESSAGES(event)) {
        for (const level of ["info", "warn", "error"] as const) {
          const r = { ...row(event, { ...FORBIDDEN }, message), level };
          const [v] = eventsForViewer([r], false, { consoleText: text });
          if (!v) continue;
          const rendered = messageForDisplay(v.message);
          assert.deepEqual(supplierHits(rendered), [], `${event} (${l}, ${level}): rendered line supplier-free: « ${rendered} »`);
          assert.ok(!isSnakeCaseCode(rendered), `${event} (${l}, ${level}): rendered line is not a code: « ${rendered} »`);
          assert.ok(rendered.trim() !== "", `${event}: a line is shown`);
          checked++;
        }
      }
      // Presence: the old pass-through showed the stored text as is.
      assert.ok(supplierHits(messageForDisplay(PLANTED_MESSAGES(event)[0])).length > 0, "presence: the stored text hits");
      assert.ok(isSnakeCaseCode(messageForDisplay(event)) || !event.includes("_"), `presence: ${event} as a message is a code`);
    }
    // Presence: a plain stored line is kept, not replaced by the generic one.
    const [plain] = eventsForViewer([row("book_success", {}, "Rendez-vous confirmé pour demain")], false, { consoleText: text });
    assert.equal(plain.message, "Rendez-vous confirmé pour demain", `${l}: a clean line is kept`);
    const [code] = eventsForViewer([row("book_success", {}, "book_success")], false, { consoleText: text });
    assert.equal(code.message, generic, `${l}: a code becomes the generic line`);
  }
  console.log(`e) ${checked} owner lines with planted words / codes: 0 hits, never a code`);
}

// f) the coded events: one sentence per (event × failure × locale)
const colons = (s: string) => (s.match(/:/g) ?? []).length;
const wellFormed = (s: string, withReason: boolean) => colons(s) === (withReason ? 1 : 0) && s.endsWith(".");
{
  // Presence: the checker catches a missing full stop and a second colon.
  assert.ok(!wellFormed("Le rappel n'a pas pu être envoyé : numéro invalide", true), "presence: no full stop → caught");
  assert.ok(!wellFormed("Le rappel : n'a pas pu être envoyé : numéro invalide.", true), "presence: two colons → caught");
  assert.ok(!wellFormed("Le rappel n'a pas pu être envoyé : .", false), "presence: a colon without a reason → caught");
  let pairs = 0;
  for (const l of LOCALES) {
    const c = catalogue(l);
    const text = textFor(l);
    for (const event of CODED_EVENTS) {
      for (const failure of OWNER_WHATSAPP_FAILURES) {
        const stored = row(event, { failure, sid: "SM00000000000000000000000000000000", errorCode: 63016, callerName: "Ana Exemple", toHash: "abcd", toLast4: "0123" }, event);
        const [v] = eventsForViewer([stored], false, { consoleText: text });
        const reason = c[FAILURE_KEYS[failure]];
        assert.ok(reason && reason.trim(), `${l}: ${failure} has a reason`);
        const expected = c[event].replace("{reason}", event === "appointment_reminder_sent" ? "" : c.reason_suffix.replace("{reason}", reason));
        assert.equal(v.message, expected, `${event} × ${failure} (${l})`);
        assert.ok(wellFormed(v.message, event !== "appointment_reminder_sent"), `${event} × ${failure} (${l}): one colon, final full stop: « ${v.message} »`);
        assert.deepEqual(v.metadata, event === "appointment_reminder_sent" ? {} : { failure }, `${event}: the failure code only`);
        assert.deepEqual(supplierHits(JSON.stringify(v)), []);
        pairs++;
      }
      for (const unknown of ["twilio_63016", "other", undefined, 42]) {
        const [v] = eventsForViewer([row(event, { failure: unknown, provider: "twilio" }, `${event}`)], false, { consoleText: text });
        assert.equal(v.message, c[event].replace("{reason}", ""), `${event} (${l}): an unknown failure → no reason`);
        assert.ok(wellFormed(v.message, false), `${event} (${l}): no colon, final full stop: « ${v.message} »`);
        assert.deepEqual(v.metadata, {}, `${event}: an unknown failure is not kept`);
      }
    }
  }
  // Presence: the admin keeps the stored code and every field.
  const raw = row("whatsapp_undelivered_owner", { failure: "outside_window", sid: "SM1", errorCode: 63016 }, "whatsapp_undelivered_owner");
  assert.deepEqual(eventsForViewer([raw], true)[0], raw);
  console.log(`f) ${pairs} (event × failure × locale) sentences: one colon, final full stop; unknown failures: no reason`);
}

// g) a rebuilt theirs line carrying a supplier word → the generic line
{
  for (const l of LOCALES) {
    const text = textFor(l);
    const [bad] = eventsForViewer([row("calendar_selected", { calendarId: "twilio-cal" }, "x")], false, { consoleText: text });
    assert.equal(bad.message, catalogue(l).generic, `${l}: a calendar name with a supplier word → generic`);
    const [good] = eventsForViewer([row("calendar_selected", { calendarId: "primary" }, "x")], false, { consoleText: text });
    assert.equal(good.message, catalogue(l).calendar_selected.replace("{name}", "primary"), `${l}: presence, a clean calendar name is shown`);
  }
}

console.log("event-owner-metadata: OK");
