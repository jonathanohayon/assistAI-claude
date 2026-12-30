// EVERY reader of the `events` table, classified, and each OWNER-facing one
// proved supplier-free with seeded rows that carry provider: "twilio" /
// twilioSid / planted supplier values (scripts/tests/lib/owner-readers-harness.ts:
// the real routes and readers, a fake database and session).
//
// The READERS table below is the registry: a source walk (app/, lib/,
// components/) finds every module that selects from `events`; one missing
// from the table → RED, so a new reader cannot reach an owner unclassified.
// A table entry whose file no longer reads `events` → RED too (no stale row).
//
// Kinds (owner-facing):
//   - rows:       returns event rows / metadata → MUST go through
//                 lib/engine-visibility.ts eventsForViewer (the owner allow-list,
//                 lib/event-owner-metadata.ts). Route test: owner body 0
//                 supplier hits; presence: the admin body keeps them.
//   - derived:    « derived, closed outputs »: reads event metadata server-side
//                 and returns only closed facts. Test: planted rows, 0 hits;
//                 presence: the planted rows were read; AND its OUTPUT SCHEMA
//                 PINNED (VP 17/12): the EXACT set of output keys, each value's
//                 closed type (enum / regex / boolean). A new field → RED
//                 (presence: a planted extra key is caught).
//   - projection: never selects metadata or message (ids, times, counts). Test:
//                 the recorded projections on `events` hold no metadata /
//                 message / event column; the output holds 0 hits.
// Not owner-facing: "admin" (admin session or INTERNAL_SECRET only) and
// "internal" (cron / worker / scrub bookkeeping; nothing returned to a viewer).
// Mock values only (+33 1 99 00 …, example.com).
// Run with:  npx tsx scripts/tests/owner-event-readers.test.ts
import { asAdmin, asOwner, OWNER_ID, seed, state } from "./lib/owner-readers-harness";

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { NextRequest } from "next/server";

import { hits } from "../tenant-bundle-match.mjs";

const ROOT = new URL("../../", import.meta.url).pathname;
const supplierHits = (text: string): string[] => [...hits(text).keys()].map(String);

type Kind = "rows" | "derived" | "projection" | "admin" | "internal";
interface Reader {
  file: string;
  kind: Kind;
  /** Who receives what it returns. */
  returns: string;
}

const READERS: Reader[] = [
  // ── owner-facing ──
  { file: "app/api/dashboard/events/route.ts", kind: "rows", returns: "owner: event rows (message + allow-listed metadata) for the developer console log (logs-view.tsx)" },
  { file: "app/api/dashboard/call-metrics/route.ts", kind: "rows", returns: "owner: latency points from call_metrics rows read through eventsForViewer (LatencyChart)" },
  { file: "lib/calls/query.ts", kind: "derived", returns: "derived, closed outputs (schema pinned below). owner: GET /api/dashboard/calls, /calls/[id], vox « Appels »: outcome / actions / empty reason (closed facts)" },
  { file: "lib/owner-recap/deps.ts", kind: "derived", returns: "derived, closed outputs (schema pinned below). owner (WhatsApp / e-mail recap): a dedup boolean and the unconfirmed-write line keys" },
  { file: "lib/call-type-db.ts", kind: "derived", returns: "derived, closed outputs (schema pinned below). owner (via calls.call_type): one CallType enum value, computed at call end" },
  { file: "lib/dashboard-stats.ts", kind: "projection", returns: "owner: dashboard home KPIs (book_success count + first date)" },
  { file: "lib/owner-digest-run.ts", kind: "projection", returns: "owner (daily digest): booking / transfer counts; an already-sent boolean" },
  { file: "lib/owner-recap-email-send.ts", kind: "projection", returns: "owner (recap e-mail): a recently-sent boolean" },
  { file: "lib/connectors/trial-end-number.ts", kind: "projection", returns: "owner (vox account / billing pages, e-mail): number-released-at-pause boolean" },
  { file: "lib/expired-numbers-deps.ts", kind: "projection", returns: "owner (release warning e-mail): an ended-by-an-admin boolean" },
  { file: "app/api/dashboard/call-me/route.ts", kind: "projection", returns: "owner: a 429 rate limit from the last call_me_started time" },
  { file: "lib/spoken-company-name.ts", kind: "projection", returns: "owner (settings preview, own greeting): was the account created with Google, a boolean that keeps or drops its own name" },
  { file: "lib/upcoming-bookings.ts", kind: "projection", returns: "owner (settings, before a time zone change): how many of its upcoming appointments the agent booked, one number (scripts/tests/display-timezone-db.test.ts)" },
  { file: "lib/connectors/secret-shown.ts", kind: "projection", returns: "owner (the agent page): was the demo's signing secret never shown, one boolean (scripts/tests/connectors-write-db.test.ts, 14)" },
  // ── admin only ──
  { file: "app/api/admin/internal-recent-events/route.ts", kind: "admin", returns: "INTERNAL_SECRET / admin: raw recent events" },
  { file: "app/api/dashboard/campaigns/[id]/live/route.ts", kind: "admin", returns: "requireAdmin: the live campaign console's events" },
  { file: "app/api/debug/latest-call/route.ts", kind: "admin", returns: "INTERNAL_SECRET: diagnostics of the latest call" },
  { file: "lib/admin/style-opened-last-flips.ts", kind: "admin", returns: "/admin: the style switch's last flips" },
  { file: "lib/admin/voice-counts.ts", kind: "admin", returns: "/admin: voice counts" },
  { file: "lib/finance/cost.ts", kind: "admin", returns: "/admin/finance: supplier costs" },
  { file: "lib/finance/real-cost.ts", kind: "admin", returns: "/admin/finance: real cost per minute" },
  { file: "lib/finance/measured-per-minute-storage.ts", kind: "admin", returns: "admin viewer only: measured per-minute figures" },
  { file: "lib/health-checks.ts", kind: "admin", returns: "cron: platform health alerts to the admins" },
  { file: "lib/monitoring.ts", kind: "admin", returns: "cron: the founder's daily digest / monitor" },
  // ── internal ──
  { file: "lib/calls/save-once.ts", kind: "internal", returns: "POST /api/calls/end: did this call's recap leave or its sheet line get written already, one boolean (scripts/tests/call-end-once-db.test.ts, 4)" },
  { file: "lib/client-confirm/deps.ts", kind: "internal", returns: "the caller's confirmation (WhatsApp): appointment join keys, nothing from metadata in the text" },
  { file: "lib/connectors/number-claims.ts", kind: "internal", returns: "number-claim bookkeeping" },
  { file: "lib/events/orphan-scrub-run.ts", kind: "internal", returns: "the orphan-events scrub" },
  { file: "lib/events/scrub-account.ts", kind: "internal", returns: "the account-deletion scrub" },
  { file: "lib/voice-try/purge.ts", kind: "internal", returns: "the vox try purge" },
  { file: "lib/voice/fallback-event.ts", kind: "internal", returns: "the voice fallback event's dedup" },
  { file: "lib/once-per-account-event.ts", kind: "internal", returns: "the once-per-account events' dedup (old default greeting, Google name)" },
];

// ── Registry: every module that selects from `events` is in the table ──
const READS_EVENTS = [/\.from\(\s*events\s*\)/, /\bFROM\s+events\b/, /\bjoin\(\s*events\b/i, /\bquery\.events\b/, /\bFROM\s+\$\{\s*events\s*\}/];
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|mjs|js)$/.test(name) && !/\.test\./.test(name)) out.push(relative(ROOT, p));
  }
  return out;
}
{
  const found = ["app", "lib", "components"]
    .flatMap((d) => walk(join(ROOT, d)))
    .filter((f) => f !== "lib/db/schema.ts")
    .filter((f) => READS_EVENTS.some((re) => re.test(stripComments(readFileSync(join(ROOT, f), "utf8")))))
    .sort();
  assert.ok(found.length >= 20, `the walk finds the readers (${found.length})`);
  const listed = new Set(READERS.map((r) => r.file));
  const missing = found.filter((f) => !listed.has(f));
  assert.deepEqual(missing, [], `every reader of \`events\` is classified in READERS (add it, with its own test if owner-facing)`);
  const stale = READERS.map((r) => r.file).filter((f) => !found.includes(f));
  assert.deepEqual(stale, [], "no stale READERS entry");
  // A "rows" reader goes through THE one filter.
  for (const r of READERS.filter((x) => x.kind === "rows")) {
    assert.match(readFileSync(join(ROOT, r.file), "utf8"), /eventsForViewer\(/, `${r.file}: rows go through eventsForViewer`);
  }
  console.log(`registry: ${found.length} readers of events, all classified`);
}


// ── Output schemas of the derived readers (exact keys, closed values) ──
type Check = (v: unknown) => boolean;
type Field = Check | { optional: true; check: Check };
type Schema = Record<string, Field>;
const oneOf = (...xs: unknown[]): Check => (v) => xs.includes(v);
const re = (r: RegExp): Check => (v) => typeof v === "string" && r.test(v);
const orNull = (c: Check): Check => (v) => v === null || c(v);
const bool: Check = (v) => typeof v === "boolean";
const int: Check = (v) => typeof v === "number" && Number.isInteger(v) && v >= 0;
const str: Check = (v) => typeof v === "string";
const obj: Check = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const opt = (check: Check): Field => ({ optional: true, check });
const ISO = re(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
const UUID = re(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const DATE = re(/^\d{4}-\d{2}-\d{2}$/);
const TIME = re(/^\d{2}:\d{2}$/);
/** Throws unless `v` has EXACTLY the schema's keys (optional ones may be absent), each value passing. */
function pinSchema(label: string, v: unknown, schema: Schema) {
  assert.ok(obj(v), `${label}: an object`);
  const o = v as Record<string, unknown>;
  const extra = Object.keys(o).filter((k) => !(k in schema));
  assert.deepEqual(extra, [], `${label}: no key outside the pinned schema`);
  for (const [k, f] of Object.entries(schema)) {
    const optional = typeof f !== "function";
    const check = typeof f === "function" ? f : f.check;
    if (!(k in o)) {
      assert.ok(optional, `${label}: ${k} missing`);
      continue;
    }
    assert.ok(check(o[k]), `${label}: ${k} = ${JSON.stringify(o[k])} is outside its closed type`);
  }
}
const OUTCOMES = ["booked", "cancelled", "rescheduled", "transferred", "conversation"];
const CALL_LINE: Schema = {
  id: UUID,
  createdAt: ISO,
  fromNumber: str,
  toNumber: str,
  contactName: orNull(str),
  outcome: oneOf(...OUTCOMES),
  durationSeconds: orNull(int),
  hasTranscript: bool,
  hasSummary: bool,
  direction: oneOf("ltr", "rtl"),
  emptyReason: opt(oneOf("unavailable", "no_conversation")),
};
const LIST_RESPONSE: Schema = {
  items: Array.isArray,
  nextCursor: orNull(str),
  period: obj,
  figures: obj,
  accountLanguage: re(/^[a-z]{2}$/),
  outcome: opt(oneOf(...OUTCOMES)),
  connectorId: opt(UUID),
};
const LIST_ITEM: Schema = { ...CALL_LINE, responseSummary: orNull(obj) };
const FIGURES: Schema = { callsReceived: int, booked: int, transferred: int };
const PERIOD: Schema = { since: ISO, until: ISO };
const detailSchema = (admin: boolean): Schema => ({
  ...CALL_LINE,
  summary: orNull(str),
  transcript: Array.isArray,
  transcriptRaw: orNull(str),
  actions: Array.isArray,
  responseTimes: orNull(obj),
  ...(admin ? { adminTurnMetrics: orNull(obj) } : {}),
});
const ACTION: Record<string, Schema> = {
  booked: { at: ISO, kind: oneOf("booked"), date: orNull(DATE), time: orNull(TIME) },
  cancelled: { at: ISO, kind: oneOf("cancelled") },
  rescheduled: { at: ISO, kind: oneOf("rescheduled"), date: orNull(DATE), time: orNull(TIME) },
  transferred: { at: ISO, kind: oneOf("transferred"), ok: bool },
  whatsapp_recap: { at: ISO, kind: oneOf("whatsapp_recap"), recipient: oneOf("caller", "owner"), status: oneOf("sent", "undelivered", "failed") },
};
const pinAction = (label: string, a: unknown) => {
  const kind = (a as { kind?: unknown }).kind;
  assert.ok(typeof kind === "string" && kind in ACTION, `${label}: action kind ${JSON.stringify(kind)} is pinned`);
  pinSchema(`${label} (${kind})`, a, ACTION[kind as string]);
};
const LINE_KEYS = ["BOOK_DONE", "BOOK_NOT_KNOWN", "CANCEL_DONE", "CANCEL_NOT_KNOWN", "MOVE_DONE", "MOVE_NOT_KNOWN", "ORDER_DONE", "ORDER_NOT_KNOWN", "ORDER_NOT_RECORDED"];
const UNCONFIRMED_LINE: Schema = { key: oneOf(...LINE_KEYS), date: opt(DATE), time: opt(TIME) };
const CALL_TYPES = ["Annulation", "Modification", "Message", "RDV", "Transfert", "Info"];
const throwsSchema = (fn: () => void) => assert.throws(fn, assert.AssertionError);

// ── Seeded rows (mock) ──
const PLANT = { provider: "twilio", twilioSid: "PN00000000000000000000000000000000", engine: "openai", model: "gpt-realtime-mock", usage: { provider: "openai", totalTokens: 9 } };
let n = 0;
const ev = (event: string, metadata: Record<string, unknown>, at = Date.UTC(2026, 10, 15, 10, 0, 30)) => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  userId: OWNER_ID,
  level: "info",
  source: "web",
  event,
  message: "Événement",
  metadata,
  createdAt: new Date(at + n),
});
const tested = new Set<string>();
const body = async (res: Response) => {
  assert.equal(res.status, 200, `status ${res.status}`);
  return await res.text();
};

async function main() {
  // rows: GET /api/dashboard/events
  {
    const { GET } = await import("../../app/api/dashboard/events/route");
    const rows = [
      ev("connector_number_released", { claimId: "c1", connectorId: "k1", ...PLANT }),
      ev("provision_success", { twilioSid: "PN00000000000000000000000000000000", number: "+33199000001" }),
      ev("call_started", { roomName: "call-twilio-room", origin: { kind: "sip", calledNumber: "+33199000001", provider: "twilio" }, ...PLANT }),
      ev("call_received", { toNumber: "+33199000001", fromLast4: "0123", callId: "twilio-call", ...PLANT }),
      ev("book_success", { date: "2026-11-15", time: "10:00", ...PLANT }),
    ];
    const req = () => new NextRequest("http://localhost/api/dashboard/events?limit=200");
    asOwner();
    seed(rows);
    const owner = await body(await GET(req()));
    assert.deepEqual(supplierHits(owner), [], `events route, owner: 0 supplier hits: ${owner}`);
    assert.equal((JSON.parse(owner) as { events: unknown[] }).events.length, rows.length, "presence: every seeded row was served");
    assert.ok(owner.includes('"toNumber":"+33199000001"'), "presence: an allow-listed key is served");
    asAdmin();
    seed(rows);
    const admin = await body(await GET(req()));
    assert.ok(supplierHits(admin).length > 0 && admin.includes("twilioSid"), "presence: the admin body keeps provider / twilioSid");
    tested.add("app/api/dashboard/events/route.ts");
  }

  // rows: GET /api/dashboard/call-metrics
  {
    const { GET } = await import("../../app/api/dashboard/call-metrics/route");
    const rows = [
      ev("call_metrics", {
        ...PLANT,
        toNumber: "+33199000001",
        setupMs: { total: 900, connect: 100, sipWait: 50, configFetch: 20, sessionStart: 300, provider: "twilio" },
        greetingMs: 800,
        ttfaMs: { count: 3, mean: 700, p95: 900, max: 950, provider: "openai" },
        rawTtftMs: ["twilio", 650, { engine: "openai" }],
        topology: { twilio: "ie1", livekit: "eu", openai: "eu" },
      }),
    ];
    const req = () => new NextRequest("http://localhost/api/dashboard/call-metrics?since=2026-11-01T00:00:00.000Z&until=2026-11-30T00:00:00.000Z");
    asOwner();
    seed(rows);
    const owner = await body(await GET(req()));
    assert.deepEqual(supplierHits(owner), [], `call-metrics, owner: 0 supplier hits: ${owner}`);
    const p = (JSON.parse(owner) as { points: Array<{ origin: string; perTurn: { ttft: number[] }; yMetrics: { ttfa: number } }> }).points[0];
    assert.equal(p.yMetrics.ttfa, 700, "presence: the durations are served");
    assert.deepEqual(p.perTurn.ttft, [650], "planted values dropped from the per-turn array");
    assert.equal(p.origin, "sip");
    asAdmin();
    seed(rows);
    assert.ok(supplierHits(await body(await GET(req()))).length > 0, "presence: the admin body keeps the topology");
    tested.add("app/api/dashboard/call-metrics/route.ts");
  }

  // derived: lib/calls/query.ts through GET /api/dashboard/calls and /calls/[id]
  {
    const CALL_ID = "33333333-3333-4333-8333-333333333333";
    const callRow = {
      id: CALL_ID,
      created_at: "2026-11-15T10:00:00.000Z",
      cursor_ts: "2026-11-15T10:00:00.000000Z",
      from_number: "+33199000123",
      to_number: "+33199000001",
      summary: "Rendez-vous pris.",
      transcript: [],
      duration_seconds: 120,
      call_id: "room-mock-1",
      turn_metrics: null,
    };
    const planted = [
      ev("book_success", { date: "twilio", time: "openai", ...PLANT }),
      ev("reschedule_success", { newDate: "2026-11-20", newTime: "11:00", ...PLANT }),
      ev("call_transfer", { ok: true, ...PLANT }),
      ev("whatsapp_sent_owner", { sid: "twilio-SM-1", ...PLANT }),
      ev("whatsapp_undelivered_owner", { sid: "twilio-SM-1", ...PLANT }),
    ].map((e) => ({ id: e.id, user_id: e.userId, event: e.event, created_at: e.createdAt.toISOString(), metadata: { ...e.metadata, callId: "room-mock-1" } }));
    const execute = (sqlText: string) => (/FROM calls c/.test(sqlText) ? [callRow] : /FROM events/.test(sqlText) ? planted : []);
    const list = (await import("../../app/api/dashboard/calls/route")).GET;
    const detail = (await import("../../app/api/dashboard/calls/[id]/route")).GET;
    for (const [who, as] of [[asOwner, ""], [asAdmin, `asUserId=${OWNER_ID}`]] as const) {
      who();
      seed([], execute);
      const l = await body(await list(new NextRequest(`http://localhost/api/dashboard/calls?since=2026-11-01T00:00:00.000Z&until=2026-11-30T00:00:00.000Z&${as}`)));
      assert.deepEqual(supplierHits(l), [], `calls list: 0 supplier hits: ${l}`);
      const listBody = JSON.parse(l) as { items: unknown[]; figures: unknown; period: unknown };
      assert.equal(listBody.items.length, 1, "presence: the call is listed");
      pinSchema("calls list", listBody, LIST_RESPONSE);
      pinSchema("calls list figures", listBody.figures, FIGURES);
      pinSchema("calls list period", listBody.period, PERIOD);
      for (const it of listBody.items) pinSchema("calls list item", it, LIST_ITEM);
      // Presence: a new field on an item / the response → RED.
      throwsSchema(() => pinSchema("planted", { ...(listBody.items[0] as object), provider: "x" }, LIST_ITEM));
      throwsSchema(() => pinSchema("planted", { ...listBody, debug: {} }, LIST_RESPONSE));
      throwsSchema(() => pinSchema("planted", { ...(listBody.items[0] as object), outcome: "twilio" }, LIST_ITEM));
      seed([], execute);
      const d = await body(await detail(new NextRequest(`http://localhost/api/dashboard/calls/${CALL_ID}?${as}`), { params: Promise.resolve({ id: CALL_ID }) }));
      assert.deepEqual(supplierHits(d), [], `call detail: 0 supplier hits: ${d}`);
      const detailBody = JSON.parse(d) as { actions: Array<{ kind: string; date?: string | null; status?: string }> };
      const isAdminView = as !== "";
      pinSchema("call detail", detailBody, detailSchema(isAdminView));
      const actions = detailBody.actions;
      for (const a of actions) pinAction("call detail action", a);
      throwsSchema(() => pinSchema("planted", { ...detailBody, errorCode: 63016 }, detailSchema(isAdminView)));
      throwsSchema(() => pinAction("planted", { ...actions[0], sid: "SM1" }));
      throwsSchema(() => pinAction("planted", { at: "2026-11-15T10:00:00.000Z", kind: "provider_call" }));
      assert.ok(actions.length >= 4, `presence: the planted events were read (${actions.length} actions)`);
      assert.equal(actions.find((a) => a.kind === "booked")!.date, null, "a planted date is not a date");
      assert.equal(actions.find((a) => a.kind === "rescheduled")!.date, "2026-11-20");
      assert.equal(actions.find((a) => a.kind === "whatsapp_recap")!.status, "undelivered", "the sid joins server-side, never served");
    }
    // The vox « Appels » pages read the SAME two readers, never the admin field.
    const vox = readFileSync(join(ROOT, "app/vox-site/[locale]/compte/_calls/source.ts"), "utf8");
    assert.match(vox, /listCalls\(\{ userId, period, limit: DEFAULT_LIMIT, cursor, outcome: null \}\)/, "vox list = listCalls (schema pinned above)");
    assert.match(vox, /getCallDetail\(userId, id, \{ admin: false \}\)/, "vox detail = getCallDetail, admin false (schema pinned above, owner shape)");
    tested.add("lib/calls/query.ts");
  }

  // derived: lib/owner-recap/deps.ts (dedup + unconfirmed-write lines)
  {
    const { ownerRecapRunDeps } = await import("../../lib/owner-recap/deps");
    const { recentOwnerMessageExists } = await import("../../lib/owner-recap/run");
    const { resolveUnconfirmedLines } = await import("../../lib/owner-recap/unconfirmed-lines");
    asOwner();
    seed([ev("whatsapp_sent_owner", { sid: "twilio-SM-2", ...PLANT })]);
    const recent = await ownerRecapRunDeps.recentOwnerEvents(OWNER_ID, new Date(0));
    assert.equal(recent.length, 1, "presence: the planted row was read");
    assert.equal(recentOwnerMessageExists(recent), true, "the reader's output is a boolean");
    assert.ok(bool(recentOwnerMessageExists(recent)), "pinned: a boolean");
    seed([ev("owner_recap_lines_sent", { workerCallId: "worker-call-1", ...PLANT })]);
    assert.equal(await ownerRecapRunDeps.linesAlreadySent(OWNER_ID, "worker-call-1"), true, "linesAlreadySent: a boolean");
    const lines = resolveUnconfirmedLines(
      [{ tool: "book", outcome: "not_known", date: "2026-11-15", time: "10:00" }],
      [{ event: "book_success", metadata: { date: "2026-11-15", time: "10:00", ...PLANT } }],
    );
    assert.deepEqual(lines, [{ key: "BOOK_DONE", date: "2026-11-15", time: "10:00" }], "presence: the event proved the write");
    for (const line of [...lines, ...resolveUnconfirmedLines([{ tool: "order", outcome: "not_known" }, { tool: "order", outcome: "done" }, { tool: "move", outcome: "not_known" }], [])]) {
      pinSchema("unconfirmed line", line, UNCONFIRMED_LINE);
    }
    throwsSchema(() => pinSchema("planted", { ...lines[0], provider: "twilio" }, UNCONFIRMED_LINE));
    throwsSchema(() => pinSchema("planted", { ...lines[0], date: "twilio" }, UNCONFIRMED_LINE));
    assert.deepEqual(supplierHits(JSON.stringify(lines)), []);
    tested.add("lib/owner-recap/deps.ts");
  }

  // derived: lib/call-type-db.ts
  {
    const { callTypeForCall } = await import("../../lib/call-type-db");
    asOwner();
    seed([ev("book_success", { date: "twilio", ...PLANT })]);
    const t = await callTypeForCall({ userId: OWNER_ID, endedAt: new Date(Date.UTC(2026, 10, 15, 10, 2)), callId: null, durationSeconds: 120, summary: "", transcript: [] });
    assert.equal(t, "RDV", "presence: the planted book_success decided the type");
    assert.ok(oneOf(...CALL_TYPES)(t), "pinned: one CallType");
    assert.ok(!oneOf(...CALL_TYPES)("twilio"), "presence: a value outside the enum is caught");
    assert.deepEqual(supplierHits(t), []);
    tested.add("lib/call-type-db.ts");
  }

  // projection readers: never metadata / message / event selected
  const FORBIDDEN_COLUMNS = new Set(["metadata", "message", "event"]);
  const projectionsOk = (label: string) => {
    const onEvents = state().projections.filter((p) => p.table === "events");
    assert.ok(onEvents.length > 0, `${label}: presence, it selected from events`);
    for (const p of onEvents) {
      assert.notEqual(p.fields, "whole-row", `${label}: never a whole events row`);
      for (const [alias, col] of Object.entries(p.fields as Record<string, string | null>)) {
        assert.ok(!col || !FORBIDDEN_COLUMNS.has(col), `${label}: ${alias} reads events.${col}`);
      }
    }
  };
  const plantedRows = [ev("book_success", { ...PLANT }), ev("owner_digest_sent", { day: "2026-11-15", ...PLANT }), ev("email_sent_owner", { ...PLANT })];
  {
    const { computeDashboardStats } = await import("../../lib/dashboard-stats");
    asOwner();
    seed(plantedRows);
    const out = await computeDashboardStats(OWNER_ID);
    projectionsOk("dashboard-stats");
    assert.deepEqual(supplierHits(JSON.stringify(out)), []);
    tested.add("lib/dashboard-stats.ts");
  }
  {
    const { statsFor } = await import("../../lib/owner-digest-run");
    asOwner();
    seed(plantedRows);
    const out = await statsFor(OWNER_ID, new Date(0), new Date(Date.UTC(2027, 0, 1)));
    projectionsOk("owner-digest statsFor");
    assert.deepEqual(supplierHits(JSON.stringify(out)), []);
    // alreadySent (not exported): its select names events.id only.
    const src = readFileSync(join(ROOT, "lib/owner-digest-run.ts"), "utf8");
    assert.match(src, /async function alreadySent[\s\S]*?\.select\(\{ id: events\.id \}\)/, "alreadySent selects the id only");
    tested.add("lib/owner-digest-run.ts");
  }
  {
    const { ownerRecapEmailDeps } = await import("../../lib/owner-recap-email-send");
    asOwner();
    seed(plantedRows);
    assert.equal(await ownerRecapEmailDeps.recentSent(OWNER_ID, new Date(0)), true, "presence: the planted row was read");
    projectionsOk("owner-recap-email recentSent");
    tested.add("lib/owner-recap-email-send.ts");
  }
  {
    const { numberReleasedAtPause } = await import("../../lib/connectors/trial-end-number");
    asOwner();
    seed(plantedRows);
    assert.equal(await numberReleasedAtPause(OWNER_ID), true, "presence: the planted row was read");
    projectionsOk("trial-end-number");
    tested.add("lib/connectors/trial-end-number.ts");
  }
  {
    const { endedByAdmin } = await import("../../lib/expired-numbers-deps");
    asOwner();
    seed(plantedRows);
    assert.equal(await endedByAdmin(OWNER_ID, new Date(0)), true, "presence: the planted row was read");
    projectionsOk("expired-numbers endedByAdmin");
    tested.add("lib/expired-numbers-deps.ts");
  }
  {
    const { spokenCompanyNameReader } = await import("../../lib/spoken-company-name");
    asOwner();
    seed(plantedRows);
    assert.deepEqual(await spokenCompanyNameReader()({ id: OWNER_ID, displayName: "Mock Person" }, null), { name: "", withheld: "Mock Person" }, "presence: the planted row was read");
    projectionsOk("spoken-company-name");
    tested.add("lib/spoken-company-name.ts");
  }
  {
    const { countAgentBookings } = await import("../../lib/upcoming-bookings");
    asOwner();
    seed(plantedRows);
    const out = await countAgentBookings(OWNER_ID, ["mock-event-id"]);
    projectionsOk("upcoming-bookings");
    assert.deepEqual(supplierHits(JSON.stringify(out) ?? ""), []);
    tested.add("lib/upcoming-bookings.ts");
  }
  {
    const { secretNeverShown } = await import("../../lib/connectors/secret-shown");
    asOwner();
    seed(plantedRows);
    assert.equal(await secretNeverShown(OWNER_ID, "00000000-0000-4000-8000-00000000004e"), true, "presence: the planted row was read; a boolean, nothing else");
    projectionsOk("secret-shown");
    tested.add("lib/connectors/secret-shown.ts");
  }
  {
    // call-me dials a real line when it passes: its events read is checked on the source.
    const src = readFileSync(join(ROOT, "app/api/dashboard/call-me/route.ts"), "utf8");
    const reads = src.match(/\.select\(([^)]*)\)\s*\.from\(events\)/g) ?? [];
    assert.equal(reads.length, 1, "call-me: one events read");
    assert.match(reads[0], /\.select\(\{ createdAt: events\.createdAt \}\)/, "call-me: selects the time only");
    assert.doesNotMatch(src, /events\.(metadata|message)/, "call-me: never metadata / message");
    tested.add("app/api/dashboard/call-me/route.ts");
  }

  // Every owner-facing reader of the table has its test above.
  const owners = READERS.filter((r) => r.kind === "rows" || r.kind === "derived" || r.kind === "projection").map((r) => r.file);
  assert.deepEqual(owners.filter((f) => !tested.has(f)), [], "every owner-facing reader is tested");
  console.log(`owner readers: ${owners.length} owner-facing readers, each with 0 supplier hits on seeded rows`);
  console.log("owner-event-readers: OK");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
