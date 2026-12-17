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
// Mock values only (+33 1 99 00 …, example.com).
// Run with:  npx tsx scripts/tests/event-owner-metadata.test.ts
import assert from "node:assert/strict";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { renderEventRow, type EventRow } from "../../app/[locale]/dashboard/logs/logs-view";
import { eventsForViewer, stripEngineFromMetadata } from "../../lib/engine-visibility";
import { EVENT_CLASSES } from "../../lib/event-classes";
import { OWNER_EVENT_METADATA, ownerEventMetadata, type OwnerKeySpec } from "../../lib/event-owner-metadata";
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
    row("connector_number_claimed", { provider: "twilio" }),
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

console.log("event-owner-metadata: OK");
