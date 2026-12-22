// A refused WhatsApp send reaches the owner-visible events as a CLOSED code,
// never as the provider's text (lib/whatsapp.ts whatsAppFailureFrom):
//   0. account deletion keeps `failure` (a closed code) and drops `error`;
//   1. the mapper: Twilio's numeric error code (each one checked against
//      https://www.twilio.com/docs/api/errors/<code>) → invalid_number /
//      not_on_whatsapp / outside_window / template_rejected / rate_limited;
//      the Message resource's error_code likewise (whatsAppDeliveryFailure); HTTP 429 →
//      rate_limited; an unknown code, a Meta-shaped body or a body that is
//      not JSON → provider_error; the output is never the body's text;
//   2. the three writers, driven with the REAL sendWhatsApp (Twilio provider,
//      mock credentials) whose HTTP answer is a canned Twilio error naming
//      the supplier, its docs URL and a planted number:
//        - appointment_reminder_failed (lib/appointment-reminders-run.ts),
//        - whatsapp_failed_owner (lib/owner-recap/run.ts),
//        - notify_failed (the REAL app/api/whatsapp/notify route and the
//          REAL lib/logger.ts; only @/lib/db and @/lib/tenant are doubles);
//        - whatsapp_failed_client (lib/client-confirm/run.ts),
//        - owner_digest_failed (lib/owner-digest-run.ts deliverOwnerDigest);
//      and whatsapp_undelivered_owner / _client (lib/whatsapp-delivery-check.ts)
//      with the REAL checkTwilioMessageStatus reading a canned Message
//      resource whose error_message plants the same text;
//      the stored row (eventForStorage, as lib/logger.ts stores it) holds
//      none of « twilio », « http », the planted text or the planted digits;
//      `failure` is the code; there is no `error` key; the message is the
//      event code. Presence control: the planted text IS in the provider
//      result handed to the writer.
// Outbound HTTP / fetch are blocked BEFORE any driver is imported: a network
// attempt fails the test. No DATABASE_URL. Mock data only (+1555, example.com).
// Run with:  npx tsx scripts/tests/whatsapp-failure-codes.test.ts

import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";
import * as nodeModule from "node:module";

// ── Network blocked before any driver / route is imported ─────────────────
const outbound: string[] = [];
const block = (mod: typeof http | typeof https, proto: string) => {
  const deny = ((...args: unknown[]) => {
    const a = args[0] as { hostname?: string; host?: string } | string | URL;
    const host = typeof a === "string" ? a : a instanceof URL ? a.host : (a?.hostname ?? a?.host ?? "?");
    outbound.push(`${proto}${host}`);
    throw new Error(`outbound request blocked in test: ${proto}${host}`);
  }) as typeof http.request;
  mod.request = deny;
  mod.get = deny as unknown as typeof http.get;
};
block(http, "http://");
block(https, "https://");

/** The canned provider answer; null = any fetch is a network attempt. */
let providerReply: { status: number; body: string } | null = null;
const providerCalls: string[] = [];
globalThis.fetch = (async (input: unknown) => {
  const url = String(input instanceof Request ? input.url : input);
  if (providerReply && url.startsWith("https://api.twilio.com/2010-04-01/Accounts/")) {
    providerCalls.push(url);
    return new Response(providerReply.body, { status: providerReply.status, headers: { "content-type": "application/json" } });
  }
  outbound.push(`fetch:${url}`);
  throw new Error(`outbound fetch blocked in test: ${url}`);
}) as typeof fetch;

// registerHooks (Node >= 22.15) is missing from the repo's @types/node.
type ResolveHook = (specifier: string, context: unknown, next: (specifier: string, context: unknown) => unknown) => unknown;
const { registerHooks } = nodeModule as unknown as { registerHooks: (hooks: { resolve: ResolveHook }) => void };
const MOCK_DB = new URL("./fixtures/caller-events/mock-db.ts", import.meta.url).href;
const MOCK_TENANT = new URL("./fixtures/whatsapp-failure-codes/mock-tenant.ts", import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@/lib/db") return { url: MOCK_DB, shortCircuit: true };
    if (specifier === "@/lib/tenant") return { url: MOCK_TENANT, shortCircuit: true };
    return next(specifier, context);
  },
});

const SECRET = "test-internal-secret";
const env = process.env as Record<string, string | undefined>;
for (const k of Object.keys(env)) {
  if (/^(DATABASE_URL|EVENT_PII_HASH_KEY|SECRETS_KEY)$/.test(k) || k.startsWith("TWILIO") || k.startsWith("WHATSAPP")) delete env[k];
}
env.INTERNAL_SECRET = SECRET;
env.NODE_ENV = "test";
// Mock Twilio credentials: the canned fetch above answers, nothing leaves.
env.WHATSAPP_PROVIDER = "twilio";
env.TWILIO_ACCOUNT_SID = "ACmock0000000000000000000000000000";
env.TWILIO_AUTH_TOKEN = "mock-auth-token";
env.TWILIO_WHATSAPP_FROM = "whatsapp:+15550009999";

// ── The planted provider answer ────────────────────────────────────────────
const PLANTED = "planted-wa-5521";
const PLANTED_DIGITS = "5550001234";
const providerBody = (code: number | null, status = 400) =>
  JSON.stringify({
    ...(code === null ? {} : { code }),
    message: `Twilio says: the 'To' number +1${PLANTED_DIGITS} ${PLANTED} is not valid`,
    more_info: `https://www.twilio.com/docs/errors/${code ?? 0}`,
    status,
  });
const FORBIDDEN = ["twilio", "http", PLANTED, PLANTED_DIGITS];

/** The stored row's JSON holds none of the provider's text. */
function assertClean(label: string, stored: { message: string; metadata: Record<string, unknown> }) {
  const json = JSON.stringify(stored).toLowerCase();
  for (const f of FORBIDDEN) assert.ok(!json.includes(f.toLowerCase()), `${label}: stored row contains « ${f} »: ${json}`);
}

let passed = 0;
const ok = (name: string) => {
  passed++;
  console.log(`  ✓ ${name}`);
};

async function main() {
  const whatsapp = await import("../../lib/whatsapp");
  const { whatsAppFailureFrom, failureOf, sendWhatsApp, WHATSAPP_FAILURES } = whatsapp;
  const { eventForStorage } = await import("../../lib/event-pii");

  // ── 1. The mapper ───────────────────────────────────────────────────────
  // Expected values written out here (not read from the module's table).
  const EXPECTED: Array<[number, string]> = [
    [21211, "invalid_number"],
    [21614, "invalid_number"],
    [63003, "not_on_whatsapp"],
    [63024, "not_on_whatsapp"],
    [63016, "outside_window"],
    [63027, "template_rejected"],
    [21656, "template_rejected"],
    [20429, "rate_limited"],
    [63018, "rate_limited"],
  ];
  for (const [code, want] of EXPECTED) {
    assert.equal(whatsAppFailureFrom(400, providerBody(code)), want, `code ${code}`);
    assert.equal(whatsAppFailureFrom(400, JSON.stringify({ code: String(code) })), want, `code "${code}" as a string`);
  }
  ok("each verified Twilio code → its closed code");
  assert.equal(whatsAppFailureFrom(400, providerBody(99999)), "provider_error");
  assert.equal(whatsAppFailureFrom(500, providerBody(null, 500)), "provider_error");
  assert.equal(whatsAppFailureFrom(400, JSON.stringify({ error: { code: 131026, message: "Meta says no" } })), "provider_error");
  ok("unknown code / no code / Meta-shaped body → provider_error");
  assert.equal(whatsAppFailureFrom(502, `<html>Twilio gateway https://www.twilio.com ${PLANTED}</html>`), "provider_error");
  assert.equal(whatsAppFailureFrom(400, ""), "provider_error");
  ok("a body without JSON → provider_error");
  assert.equal(whatsAppFailureFrom(429, JSON.stringify({ message: "Too many" })), "rate_limited");
  assert.equal(whatsAppFailureFrom(429, "not json"), "rate_limited");
  assert.equal(whatsAppFailureFrom(429, providerBody(99999, 429)), "rate_limited");
  ok("HTTP 429 → rate_limited");
  // The output is always one of the closed codes, never (part of) the text.
  for (const [status, body] of [
    [400, providerBody(21211)],
    [400, providerBody(99999)],
    [500, `Twilio ${PLANTED} https://x`],
    [429, providerBody(null, 429)],
  ] as Array<[number, string]>) {
    const f = whatsAppFailureFrom(status, body);
    assert.ok((WHATSAPP_FAILURES as readonly string[]).includes(f), `closed set: ${f}`);
    assert.ok(!f.includes(PLANTED) && !f.toLowerCase().includes("twilio"), f);
  }
  assert.equal(failureOf({}), "provider_error");
  assert.equal(failureOf({ failure: "Twilio text" as never }), "provider_error", "a non-code never passes through");
  ok("the result is a closed code, never the text; failureOf defaults to provider_error");

  // The REAL sender: the canned Twilio refusal → failure set, error kept internal.
  providerReply = { status: 400, body: providerBody(21211) };
  const direct = await sendWhatsApp({ to: "+15550003333", body: "Mock text" });
  assert.equal(direct.ok, false);
  assert.equal(direct.failure, "invalid_number");
  assert.ok(direct.error?.includes(PLANTED), "presence control: the provider text is in result.error");
  providerReply = { status: 429, body: providerBody(null, 429) };
  assert.equal((await sendWhatsApp({ to: "+15550003333", body: "Mock text", templateSid: "HX00000000000000000000000000000000" })).failure, "rate_limited");
  providerReply = null;
  delete env.TWILIO_AUTH_TOKEN;
  assert.equal((await sendWhatsApp({ to: "+15550003333", body: "Mock text" })).failure, "provider_error", "not configured");
  env.TWILIO_AUTH_TOKEN = "mock-auth-token";
  ok("sendWhatsApp sets `failure` on the free-form, template and unconfigured paths");

  // The delivery-status mapper: same code space, never the text.
  const { whatsAppDeliveryFailure } = whatsapp;
  for (const [code, want] of EXPECTED) assert.equal(whatsAppDeliveryFailure(code), want, `error_code ${code}`);
  assert.equal(whatsAppDeliveryFailure(null), "provider_error");
  assert.equal(whatsAppDeliveryFailure(undefined), "provider_error");
  assert.equal(whatsAppDeliveryFailure(63007), "provider_error", "an unlisted code");
  ok("whatsAppDeliveryFailure: each listed error_code → its code; null / unknown → provider_error");

  // Account deletion (lib/events/scrub.ts): the closed code survives, the text does not.
  const { scrubEventMetadata, SCRUB_KEEP_STRING_KEYS } = await import("../../lib/events/scrub");
  assert.ok(SCRUB_KEEP_STRING_KEYS.has("failure") && SCRUB_KEEP_STRING_KEYS.has("outcome"));
  assert.deepEqual(
    scrubEventMetadata({ failure: "outside_window", error: `Twilio ${PLANTED} https://www.twilio.com`, outcome: "send_failed", errorCode: 63016, toLast4: "2222" }),
    { failure: "outside_window", outcome: "send_failed", errorCode: 63016 },
  );
  ok("scrub: `failure` / `outcome` kept, `error` text and last 4 dropped");

  /** The real sender behind a recorder: the presence control reads what the writer got. */
  const handed: Array<{ ok: boolean; error?: string }> = [];
  const realSend = async (o: { to: string; body: string; templateSid?: string; templateVariables?: Record<string, string> }) => {
    const r = await sendWhatsApp(o);
    handed.push(r);
    return r;
  };
  const presence = (label: string) => {
    const last = handed[handed.length - 1];
    assert.ok(last && !last.ok && last.error?.includes(PLANTED) && last.error.includes("twilio.com"), `${label}: presence control (planted text in the provider result)`);
  };

  // ── 2a. appointment_reminder_failed (+ appointment_reminder_sent) ──────
  {
    const { remindTenant } = await import("../../lib/appointment-reminders-run");
    type RL = Awaited<ReturnType<Parameters<typeof remindTenant>[2]["consume"]>>;
    const logs: Array<{ event: string; message: string; metadata?: Record<string, unknown> }> = [];
    const rows: Array<{ error: string; status: string }> = [];
    const run = (event: { id: string; phone: string }) =>
      remindTenant({ id: "00000000-0000-4000-8000-0000000000e1", primaryLanguage: "en" }, "2030-01-15", {
        listEvents: async () => [
          { id: event.id, summary: "RDV Test — Client 1", description: `Tel : ${event.phone}`, start: { dateTime: "2030-01-15T08:00:00.000Z" } },
        ],
        alreadyReminded: async () => [],
        callNumber: async () => "+15550001000",
        localNumbers: async () => "israeli",
        holdsPlace: async () => true,
        consume: async () => ({ ok: true }) as unknown as RL,
        send: realSend,
        record: async (row) => {
          rows.push(row);
        },
        log: async (e) => {
          logs.push(e);
        },
      });
    providerReply = { status: 400, body: providerBody(21211) };
    await run({ id: "evt-0001", phone: "+15550003333" });
    presence("appointment_reminder_failed");
    const ev = logs.find((l) => l.event === "appointment_reminder_failed")!;
    assert.ok(ev, "the failure event is logged");
    const stored = eventForStorage({ message: ev.message, metadata: ev.metadata });
    assertClean("appointment_reminder_failed", stored);
    assert.equal(stored.message, "appointment_reminder_failed");
    assert.equal(stored.metadata.failure, "invalid_number");
    assert.ok(!("error" in stored.metadata), "no `error` key");
    assert.equal(stored.metadata.eventId, "evt-0001");
    assert.equal(stored.metadata.phoneLast4, "3333");
    // The appointment_reminders row stores the closed code too.
    assert.equal(rows[0].status, "failed");
    assert.equal(rows[0].error, "invalid_number");
    ok("appointment_reminder_failed: stored row clean, failure = invalid_number; reminder row = the code");

    // appointment_reminder_sent: the message is the event code, metadata unchanged.
    providerReply = { status: 201, body: JSON.stringify({ sid: "SMmock0001" }) };
    logs.length = 0;
    await run({ id: "evt-0002", phone: "+15550004444" });
    const sent = logs.find((l) => l.event === "appointment_reminder_sent")!;
    assert.equal(sent.message, "appointment_reminder_sent");
    assert.deepEqual(Object.keys(sent.metadata ?? {}).sort(), ["eventId", "phone", "sid"]);
    assert.ok(!eventForStorage({ message: sent.message, metadata: sent.metadata }).message.includes("4444"));
    ok("appointment_reminder_sent: message = the event code, metadata keys unchanged");
  }

  // ── 2b. whatsapp_failed_owner ──────────────────────────────────────────
  {
    const { runOwnerRecap } = await import("../../lib/owner-recap/run");
    const logs: Array<{ event: string; message: string; metadata?: Record<string, unknown> }> = [];
    providerReply = { status: 400, body: providerBody(21211) };
    const USER = "00000000-0000-4000-8000-0000000000e2";
    const ROW = "10000000-0000-4000-8000-0000000000e2";
    const r = await runOwnerRecap(
      {
        userId: USER,
        callRowId: ROW,
        workerCallId: null,
        call: { id: ROW, userId: USER, callId: "mock-room-e2", createdAt: new Date(Date.UTC(2030, 0, 15, 12)), durationSeconds: 60 },
        cfg: { ownerWhatsapp: "+15550002222", primaryLanguage: "en" },
        features: {},
        site: "reception",
        fromNumber: "+15550001111",
        transcriptEntries: 4,
        summary: { forOwner: "Mock recap" },
        unconfirmed: [],
      },
      {
        recentOwnerEvents: async () => [],
        loadToolEvents: async () => [],
        linesAlreadySent: async () => false,
        strings: async () => (key: string) => key,
        sendWhatsApp: (input) => realSend({ to: input.to, body: "Mock recap" }),
        // The e-mail channel is off here (no address): its double answers "off".
        sendEmail: async () => "off",
        log: async (e) => {
          logs.push(e);
        },
        verifyDelivery: () => {},
        senderConfigured: () => false,
        now: () => Date.UTC(2030, 0, 15, 12),
      },
    );
    presence("whatsapp_failed_owner");
    assert.equal(r.ownerSid, null);
    const ev = logs.find((l) => l.event === "whatsapp_failed_owner")!;
    assert.ok(ev, "the failure event is logged");
    const stored = eventForStorage({ message: ev.message, metadata: ev.metadata });
    assertClean("whatsapp_failed_owner", stored);
    assert.equal(stored.message, "whatsapp_failed_owner");
    assert.equal(stored.metadata.failure, "invalid_number");
    assert.ok(!("error" in stored.metadata), "no `error` key");
    assert.equal(stored.metadata.callId, ROW);
    assert.equal(stored.metadata.toLast4, "2222");
    ok("whatsapp_failed_owner: stored row clean, failure = invalid_number");
  }

  // ── 2c. notify_failed (the real route + the real logger) ───────────────
  {
    const { NextRequest } = await import("next/server");
    const { writtenRows } = (await import(MOCK_DB)) as typeof import("./fixtures/caller-events/mock-db");
    const { POST } = await import("../../app/api/whatsapp/notify/route");
    writtenRows().length = 0;
    providerReply = { status: 400, body: providerBody(21211) };
    const handedBefore = handed.length;
    const res = await POST(
      new NextRequest("https://app.example.com/api/whatsapp/notify", {
        method: "POST",
        headers: { "content-type": "application/json", "x-internal-secret": SECRET, "x-tenant-phone": "+15550005555" },
        body: JSON.stringify({ message: "Mock message", callerName: "Mock Client", callerPhone: "+15550006666" }),
      }),
    );
    assert.equal(res.status, 502);
    // Presence control: the route's own sendWhatsApp got the planted provider text
    // (it answers the internal caller with it; that response is not stored).
    assert.equal(handed.length, handedBefore, "the route uses its own import of sendWhatsApp");
    const resBody = (await res.json()) as { error?: string };
    assert.ok(resBody.error?.includes(PLANTED), "presence control: the provider text reached the route");
    const rows = writtenRows().map((w) => w.row as { event: string; message: string; metadata: Record<string, unknown> });
    const row = rows.find((r) => r.event === "notify_failed");
    assert.ok(row, `notify_failed written (rows: ${rows.map((r) => r.event).join(", ")})`);
    assertClean("notify_failed", row);
    assert.equal(row.message, "notify_failed");
    assert.equal(row.metadata.failure, "invalid_number");
    assert.ok(!("error" in row.metadata), "no `error` key");
    assert.equal(row.metadata.ownerLast4, "2222");
    assert.equal(row.metadata.callerLast4, "6666");
    ok("notify_failed (real route + logger): stored row clean, failure = invalid_number");
  }


  // ── 2d. whatsapp_failed_client ─────────────────────────────────────────
  {
    const { sendClientConfirm } = await import("../../lib/client-confirm/run");
    const { normalizeE164 } = await import("../../lib/phone-utils");
    const { decideRateLimit } = await import("../../lib/rate-limit-db-core");
    type Ledger = Parameters<typeof decideRateLimit>[0];
    const ledgers = new Map<string, Ledger>();
    const logs: Array<{ event: string; message: string; metadata?: Record<string, unknown> }> = [];
    const USER = "00000000-0000-4000-8000-0000000000e3";
    const t0 = new Date("2030-01-14T10:00:00Z");
    providerReply = { status: 400, body: providerBody(21211) };
    const out = await sendClientConfirm(
      {
        userId: USER,
        call: { id: "11111111-1111-4111-8111-1111111111e3", userId: USER, callId: "room-e3", createdAt: t0, durationSeconds: 120 },
        fromNumber: "+15550007777",
        enabled: true,
        channel: "pstn",
        lang: "en",
        signature: "Demo Salon",
        callNumber: async () => "+15550001000",
        templateSid: undefined,
      },
      {
        loadToolEvents: async () => [
          {
            id: "ev-e3",
            userId: USER,
            event: "book_success",
            createdAt: new Date(t0.getTime() - 60_000),
            metadata: { callId: "room-e3", eventId: "gcal-e3", date: "2030-01-15", time: "10:30" },
          },
        ],
        lastEventOfAppointment: async () => null,
        consumeRateLimit: async ({ bucket, accountId, windowMs, perAccount, global }) => {
          const { result, next } = decideRateLimit(ledgers.get(bucket) ?? {}, accountId, t0.getTime(), { windowMs, perAccount, global });
          ledgers.set(bucket, next);
          return result;
        },
        sendWhatsApp: realSend,
        logEvent: async (e) => {
          logs.push(e);
        },
        normalizeE164,
      },
    );
    presence("whatsapp_failed_client");
    assert.equal(out.sent, false);
    const ev = logs.find((l) => l.event === "whatsapp_failed_client")!;
    assert.ok(ev, `the failure event is logged (${logs.map((l) => l.event).join(", ")})`);
    const stored = eventForStorage({ message: ev.message, metadata: ev.metadata });
    assertClean("whatsapp_failed_client", stored);
    assert.equal(stored.message, "whatsapp_failed_client");
    assert.equal(stored.metadata.failure, "invalid_number");
    assert.ok(!("error" in stored.metadata), "no `error` key");
    assert.equal(stored.metadata.kind, "booked");
    ok("whatsapp_failed_client: stored row clean, failure = invalid_number");
  }

  // ── 2e. owner_digest_failed ────────────────────────────────────────────
  {
    const { deliverOwnerDigest } = await import("../../lib/owner-digest-run");
    const logs: Array<{ event: string; message: string; metadata?: Record<string, unknown> }> = [];
    providerReply = { status: 400, body: providerBody(63016) };
    const sentOk = await deliverOwnerDigest(
      { userId: "00000000-0000-4000-8000-0000000000e4", to: "+15550002222", body: "Mock digest", templateSid: undefined, day: "2030-01-14", stats: { calls: 2, minutes: 3, bookings: 1, messages: 0, transfers: 0 } },
      {
        send: realSend,
        log: async (e) => {
          logs.push(e);
        },
      },
    );
    presence("owner_digest_failed");
    assert.equal(sentOk, false);
    const ev = logs.find((l) => l.event === "owner_digest_failed")!;
    assert.ok(ev, "the failure event is logged");
    const stored = eventForStorage({ message: ev.message, metadata: ev.metadata });
    assertClean("owner_digest_failed", stored);
    assert.equal(stored.message, "owner_digest_failed");
    assert.equal(stored.metadata.failure, "outside_window");
    assert.ok(!("error" in stored.metadata), "no `error` key");
    assert.equal(stored.metadata.day, "2030-01-14");
    ok("owner_digest_failed: stored row clean, failure = outside_window");
  }

  // ── 2f. whatsapp_undelivered_owner / _client ───────────────────────────
  {
    const { verifyWhatsAppDelivery } = await import("../../lib/whatsapp-delivery-check");
    const handedStatus: Array<Awaited<ReturnType<typeof whatsapp.checkTwilioMessageStatus>>> = [];
    for (const [recipient, to] of [["owner", "+15550002222"], ["client", null]] as const) {
      const logs: Array<{ event: string; message: string; metadata?: Record<string, unknown> }> = [];
      providerReply = {
        status: 200,
        body: JSON.stringify({
          sid: "SMmock00e5",
          status: "undelivered",
          error_code: 63016,
          error_message: `Twilio: outside the window for +1${PLANTED_DIGITS} ${PLANTED}, see https://www.twilio.com/docs/errors/63016`,
        }),
      };
      const slept: number[] = [];
      await verifyWhatsAppDelivery(
        { sid: "SMmock00e5", recipient, to, userId: "00000000-0000-4000-8000-0000000000e5", callId: "10000000-0000-4000-8000-0000000000e5" },
        {
          sleep: async (ms) => {
            slept.push(ms);
          },
          check: async (sid) => {
            const st = await whatsapp.checkTwilioMessageStatus(sid);
            handedStatus.push(st);
            return st;
          },
          log: async (e) => {
            logs.push(e);
          },
        },
      );
      const label = `whatsapp_undelivered_${recipient}`;
      const last = handedStatus[handedStatus.length - 1];
      assert.ok(last?.errorMessage?.includes(PLANTED), `${label}: presence control (planted text in the status read)`);
      assert.deepEqual(slept, [8000]);
      const ev = logs.find((l) => l.event === label)!;
      assert.ok(ev, `${label} logged`);
      const stored = eventForStorage({ message: ev.message, metadata: ev.metadata });
      assertClean(label, stored);
      assert.equal(stored.message, label);
      assert.equal(stored.metadata.failure, "outside_window");
      assert.equal(stored.metadata.errorCode, 63016);
      assert.equal(stored.metadata.status, "undelivered");
      assert.equal(stored.metadata.sid, "SMmock00e5");
      assert.ok(!("errorMessage" in stored.metadata) && !("error" in stored.metadata), "no text key");
      if (recipient === "owner") assert.equal(stored.metadata.toLast4, "2222");
      else assert.ok(!("toLast4" in stored.metadata), "the client's number is never logged");
    }
    // Delivered: nothing logged.
    const logs: unknown[] = [];
    providerReply = { status: 200, body: JSON.stringify({ sid: "SMmock00e6", status: "delivered", error_code: null, error_message: null }) };
    await verifyWhatsAppDelivery(
      { sid: "SMmock00e6", recipient: "owner", to: "+15550002222", userId: "00000000-0000-4000-8000-0000000000e5", callId: "c" },
      { sleep: async () => {}, check: whatsapp.checkTwilioMessageStatus, log: async (e) => void logs.push(e) },
    );
    assert.equal(logs.length, 0);
    ok("whatsapp_undelivered_owner / _client: stored row clean, failure = outside_window; delivered → no event");
  }

  providerReply = null;
  assert.ok(providerCalls.length > 0, "the canned provider answered");
  assert.deepEqual(outbound, [], `no network attempt: ${outbound.join(", ")}`);
  ok("no network attempt");
  console.log(`\nwhatsapp-failure-codes: ${passed} passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
