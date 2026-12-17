// What an OWNER (a tenant viewer) receives of an event's metadata: an
// ALLOW-LIST per event, DEFAULT DENY. An event not listed here keeps NO
// metadata ({}); a listed event keeps only its listed keys, and each kept
// value must pass its validator (a closed shape: a code from a known list, a
// phone number, 4 digits, …). A value that fails is dropped, so a supplier
// name planted in a kept key never reaches the owner either. Nested objects
// are kept only where a key is listed, with only their listed sub-keys.
//
// Applied by lib/engine-visibility.ts eventsForViewer (the non-admin path) to
// every row it does not rebuild itself (the refusal line, the "theirs" events
// of lib/console-theirs-events.ts, the "ours" error rows). Admins: raw rows.
//
// What is listed = ONLY what the owner UI reads from metadata
// (app/[locale]/dashboard/logs/logs-view.tsx groupEventsByCall, through
// lib/monitoring-label.ts sipLabelFromStarted / sipLabelFromReceived):
//   - call_started: origin.kind (the call's kind), origin.calledNumber (the
//     tenant's own dialled line), roomName (only our own web test rooms,
//     "livetest-…", which mark a web session on rows without origin.kind);
//   - call_received: toNumber (the tenant's own line), fromLast4 (the caller's
//     last 4 digits), fromNumber (legacy rows: the screen keeps its last 4,
//     lib/event-display.ts masks it before it leaves the server).
//   - the WhatsApp / reminder events with a stored failure code (lib/whatsapp.ts
//     WhatsAppFailure): `failure` only, a code from the closed list. The owner's
//     line is rebuilt from it (lib/console-coded-events.ts).
// NEVER listed: provider, sid, twilioSid, any *Sid, engine, model, topology,
// usage, or any key whose values can carry a supplier name (free text).
// Unit-tested in scripts/tests/event-owner-metadata.test.ts. Import-free.

type Meta = Record<string, unknown>;

/** A validator: the value as the owner may see it, or undefined (dropped). */
export type OwnerValue = (v: unknown) => unknown;
/** A listed key: a validator, or a nested object's own allow-list. */
export type OwnerKeySpec = OwnerValue | { readonly [subKey: string]: OwnerKeySpec };

/** The call origin kinds (lib/agent/contract.ts CallOrigin, plus the worker's "sip"). */
export const OWNER_ORIGIN_KINDS = ["sip", "phone", "web", "call_me", "campaign", "outbound_test", "vox"] as const;

/** lib/whatsapp.ts WHATSAPP_FAILURES (copied: this module stays import-free; a test pins the two equal). */
export const OWNER_WHATSAPP_FAILURES = ["invalid_number", "not_on_whatsapp", "outside_window", "template_rejected", "rate_limited", "provider_error"] as const;
export type OwnerWhatsAppFailure = (typeof OWNER_WHATSAPP_FAILURES)[number];

/** A phone number: digits with an optional leading "+", 6 to 15 digits (E.164 or a local line). */
const PHONE = /^\+?[0-9]{6,15}$/;
/** Our own web test room (lib/live-test/mint.ts): "livetest-" + the account's uuid + a base-36 time. */
const LIVETEST_ROOM = /^livetest-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[0-9a-z]{1,12}$/i;

export const phoneValue: OwnerValue = (v) => (typeof v === "string" && PHONE.test(v.trim()) ? v.trim() : undefined);
export const last4Value: OwnerValue = (v) => (typeof v === "string" && /^\d{4}$/.test(v) ? v : undefined);
export const originKindValue: OwnerValue = (v) =>
  typeof v === "string" && (OWNER_ORIGIN_KINDS as readonly string[]).includes(v) ? v : undefined;
export const whatsappFailureValue: OwnerValue = (v) =>
  typeof v === "string" && (OWNER_WHATSAPP_FAILURES as readonly string[]).includes(v) ? v : undefined;
export const livetestRoomValue: OwnerValue = (v) => (typeof v === "string" && LIVETEST_ROOM.test(v) ? v : undefined);

/**
 * THE owner allow-list: event name → the keys an owner may receive, each with
 * how its values are validated. Not listed = no metadata at all.
 */
export const OWNER_EVENT_METADATA: Readonly<Record<string, { readonly [key: string]: OwnerKeySpec }>> = {
  call_started: {
    origin: { kind: originKindValue, calledNumber: phoneValue },
    roomName: livetestRoomValue,
  },
  call_received: {
    toNumber: phoneValue,
    fromLast4: last4Value,
    fromNumber: phoneValue,
  },
  // The coded WhatsApp / reminder events: the failure code only (never the
  // sid, the error code, a hash, a last 4 or the caller's name).
  appointment_reminder_failed: { failure: whatsappFailureValue },
  whatsapp_failed_owner: { failure: whatsappFailureValue },
  notify_failed: { failure: whatsappFailureValue },
  whatsapp_failed_client: { failure: whatsappFailureValue },
  owner_digest_failed: { failure: whatsappFailureValue },
  whatsapp_undelivered_owner: { failure: whatsappFailureValue },
  whatsapp_undelivered_client: { failure: whatsappFailureValue },
};

function pick(value: unknown, spec: { readonly [key: string]: OwnerKeySpec }): Meta {
  const out: Meta = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  const m = value as Meta;
  for (const [key, keySpec] of Object.entries(spec)) {
    if (!Object.prototype.hasOwnProperty.call(m, key)) continue;
    if (typeof keySpec === "function") {
      const v = keySpec(m[key]);
      if (v !== undefined) out[key] = v;
      continue;
    }
    const nested = pick(m[key], keySpec);
    if (Object.keys(nested).length > 0) out[key] = nested;
  }
  return out;
}

/** The metadata of `event` as an owner may receive it ({} for an unlisted event). */
export function ownerEventMetadata(event: string, metadata: unknown): Meta {
  const spec = Object.prototype.hasOwnProperty.call(OWNER_EVENT_METADATA, event) ? OWNER_EVENT_METADATA[event] : undefined;
  return spec ? pick(metadata, spec) : {};
}
