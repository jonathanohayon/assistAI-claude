// Tenant Calls page — pure helpers (lib/calls/core.ts) + source-level guards
// of the routes. Mock data only (+1555 numbers). The real-Postgres part is
// scripts/tests/calls-routes-db.test.ts.
// Run with:  npx tsx scripts/tests/calls-routes.test.ts

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import {
  __forceAgentFilterAbsentForTests,
  attachEvents,
  callKeys,
  isAgentFilterForcedAbsent,
  connectorForRequest,
  decodeCursor,
  durationOrNull,
  encodeCursor,
  figuresFor,
  filteredPage,
  hashCallId,
  outcomeForRequest,
  outcomeFromEvents,
  parseOutcome,
  parseLimit,
  parsePeriod,
  readTranscript,
  textDirection,
  toActions,
  toLine,
  type JoinCall,
  type JoinEvent,
} from "../../lib/calls/core";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const T0 = new Date("2026-11-01T10:00:00.000Z");
const at = (sec: number) => new Date(T0.getTime() + sec * 1000);
let n = 0;
const ev = (event: string, sec: number, metadata: Record<string, unknown> = {}, userId: string | null = A): JoinEvent => ({
  id: `e${++n}`,
  userId,
  event,
  createdAt: at(sec),
  metadata,
});
const call = (id: string, callId: string, endSec: number, dur: number, userId = A): JoinCall => ({
  id,
  userId,
  callId,
  createdAt: at(endSec),
  durationSeconds: dur,
});

// ── Outcome: facts from tool events only ────────────────────────────────
{
  assert.equal(outcomeFromEvents([]), "conversation");
  assert.equal(outcomeFromEvents([ev("book_success", 0)]), "booked");
  assert.equal(outcomeFromEvents([ev("cancel_success", 0)]), "cancelled");
  assert.equal(outcomeFromEvents([ev("reschedule_success", 0)]), "rescheduled");
  assert.equal(outcomeFromEvents([ev("call_transfer", 0, { ok: true })]), "transferred");
  assert.equal(outcomeFromEvents([ev("call_transfer", 0, { ok: false })]), "conversation", "failed transfer is not a transfer");
  assert.equal(outcomeFromEvents([ev("call_transfer", 0, { ok: "true" })]), "conversation", "ok must be boolean true");
  // Precedence: cancelled > rescheduled > booked > transferred
  assert.equal(outcomeFromEvents([ev("book_success", 0), ev("cancel_success", 1)]), "cancelled");
  assert.equal(outcomeFromEvents([ev("book_success", 0), ev("reschedule_success", 1)]), "rescheduled");
  assert.equal(outcomeFromEvents([ev("call_transfer", 0, { ok: true }), ev("book_success", 1)]), "booked");
  assert.equal(outcomeFromEvents([ev("whatsapp_sent_client", 0), ev("summary_generated", 0)]), "conversation");
}

// No keyword guess: a summary full of booking words, no tool event → conversation.
{
  const line = toLine(
    {
      id: "c1",
      createdAt: T0,
      fromNumber: "+15550000001",
      toNumber: "+15550009999",
      summary: "La cliente veut un rendez-vous, RDV pris mardi, appointment booked, annuler",
      transcript: [{ role: "user", text: "Je voudrais un rendez-vous" }],
      durationSeconds: 42,
    },
    [],
    null,
  );
  assert.equal(line.outcome, "conversation", "no keyword guess");
  assert.equal(line.toNumber, "+15550009999", "called number passed through");
}

// ── Duration: never 0 ───────────────────────────────────────────────────
assert.equal(durationOrNull(0), null);
assert.equal(durationOrNull(undefined), null);
assert.equal(durationOrNull(null), null);
assert.equal(durationOrNull(-3), null);
assert.equal(durationOrNull(61), 61);

// ── THE JOIN TRAP ───────────────────────────────────────────────────────
{
  const ROOM = "call-_+15550000001_abc"; // raw room name (old worker)
  const HASH = hashCallId("call-_+15550000002_def"); // hashed id (worker since 2026-11-05)
  assert.match(HASH, /^[0-9a-f]{16}$/);
  assert.equal(hashCallId("x"), "2d711642b726b044", "same as the worker: sha256 hex, first 16");

  const rawCall = call("11111111-1111-4111-8111-111111111111", ROOM, 100, 60);
  const hashCall = call("22222222-2222-4222-8222-222222222222", HASH, 100, 60);
  const legacy = call("33333333-3333-4333-8333-333333333333", "", 500, 60);
  const legacy2 = call("44444444-4444-4444-8444-444444444444", "", 520, 60); // overlaps legacy
  const rawWithHashedEvents = call("55555555-5555-4555-8555-555555555555", "call-_+15550000005_ghi", 900, 60);

  assert.deepEqual(callKeys(legacy), [legacy.id], "no call id → only the uuid");
  assert.deepEqual(callKeys(rawCall), [rawCall.id, ROOM, hashCallId(ROOM)]);

  const events: JoinEvent[] = [
    ev("book_success", 80, { callId: ROOM, date: "2026-11-03", time: "10:00" }), // → rawCall
    ev("call_transfer", 90, { callId: HASH, ok: true }), // → hashCall
    ev("whatsapp_sent_client", 105, { callId: rawCall.id, sid: "SM1" }), // post-call, uuid → rawCall
    ev("call_received", 101, { callId: hashCall.id }), // post-call, uuid → hashCall
    ev("cancel_success", 470, {}), // unstamped, in legacy's window only → legacy
    ev("book_success", 495, {}), // unstamped, in both legacy windows → earliest ending (legacy)
    ev("reschedule_success", 515, {}), // unstamped, only in legacy2's window
    ev("book_success", 480, { callId: "some-other-call" }), // stamped with ANOTHER call: never a legacy match
    ev("book_success", 480, {}, B), // ANOTHER tenant in the same window
    ev("book_success", 85, { callId: ROOM }, B), // another tenant, same id
    ev("book_success", 3000, {}), // unstamped, outside every window
    ev("book_success", 80, {}), // unstamped in rawCall's span: a call with an id never takes unstamped events
    ev("book_success", 880, { callId: hashCallId("call-_+15550000005_ghi") }), // raw row, hashed event
  ];
  const m = attachEvents([rawCall, hashCall, legacy, legacy2, rawWithHashedEvents], events);
  const names = (id: string) => m.get(id)!.map((e) => e.event);

  assert.deepEqual(names(rawCall.id), ["book_success", "whatsapp_sent_client"], "raw room name + uuid post-call");
  assert.deepEqual(names(hashCall.id), ["call_transfer", "call_received"], "hashed id + uuid post-call");
  assert.deepEqual(names(legacy.id), ["cancel_success", "book_success"], "'' row: time window, earliest ending");
  assert.deepEqual(names(legacy2.id), ["reschedule_success"]);
  assert.deepEqual(names(rawWithHashedEvents.id), ["book_success"], "raw row matches the hash of its room");
  const attached = new Set([...m.values()].flat().map((e) => e.id));
  for (const e of events) {
    if (e.userId === B) assert.ok(!attached.has(e.id), "another tenant's event never attached");
    if (e.metadata?.callId === "some-other-call") assert.ok(!attached.has(e.id), "another call's event never attached");
  }
  assert.equal(attached.size, 8);

  assert.equal(outcomeFromEvents(m.get(legacy.id)!), "cancelled");
  assert.equal(outcomeFromEvents(m.get(hashCall.id)!), "transferred");

  // A call of tenant B never takes tenant A events, even by exact id.
  const bCall = call("66666666-6666-4666-8666-666666666666", ROOM, 100, 60, B);
  const mb = attachEvents([bCall], [ev("book_success", 80, { callId: ROOM })]);
  assert.equal(mb.get(bCall.id)!.length, 0);

  // Figures: tool-proven, each call once.
  const f = figuresFor([rawCall.id, hashCall.id, legacy.id, legacy2.id], m);
  assert.deepEqual(f, { callsReceived: 4, booked: 2, transferred: 1 });
  const twice = attachEvents([hashCall], [ev("book_success", 60, { callId: HASH }), ev("book_success", 70, { callId: HASH })]);
  assert.deepEqual(figuresFor([hashCall.id], twice), { callsReceived: 1, booked: 1, transferred: 0 });
  const noTool = attachEvents([hashCall], [ev("whatsapp_sent_owner", 120, { callId: hashCall.id })]);
  assert.deepEqual(figuresFor([hashCall.id], noTool), { callsReceived: 1, booked: 0, transferred: 0 });
}

// ── Actions: plain facts, whitelisted fields only ───────────────────────
{
  const acts = toActions([
    ev("book_success", 1, { callId: "x", eventId: "gcal-1", name: "Mock Client", phone: "+15550000001", date: "2026-11-03", time: "10:00" }),
    ev("reschedule_success", 2, { newDate: "2026-11-04", newTime: "bad" }),
    ev("cancel_success", 3, { eventId: "gcal-1" }),
    ev("call_transfer", 4, { ok: false, error: "secret detail", reason: "caller asked" }),
    ev("whatsapp_sent_client", 5, { sid: "SM1", to: "+15550000001" }),
    ev("whatsapp_sent_owner", 6, { sid: "SM2", to: "+15550000009" }),
    ev("whatsapp_undelivered_owner", 14, { sid: "SM2", errorCode: 63016 }),
    ev("whatsapp_failed_client", 7, { error: "boom" }),
    ev("summary_generated", 8, {}),
  ]);
  assert.deepEqual(acts, [
    { at: at(1).toISOString(), kind: "booked", date: "2026-11-03", time: "10:00" },
    { at: at(2).toISOString(), kind: "rescheduled", date: "2026-11-04", time: null },
    { at: at(3).toISOString(), kind: "cancelled" },
    { at: at(4).toISOString(), kind: "transferred", ok: false },
    { at: at(5).toISOString(), kind: "whatsapp_recap", recipient: "caller", status: "sent" },
    { at: at(6).toISOString(), kind: "whatsapp_recap", recipient: "owner", status: "undelivered" },
    { at: at(7).toISOString(), kind: "whatsapp_recap", recipient: "caller", status: "failed" },
  ]);
  const json = JSON.stringify(acts);
  for (const leak of ["gcal-1", "Mock Client", "+1555", "SM1", "secret", "callId", "63016"]) {
    assert.ok(!json.includes(leak), `actions never leak ${leak}`);
  }
}

// ── Transcript shapes ───────────────────────────────────────────────────
{
  assert.deepEqual(
    readTranscript([
      { role: "assistant", text: "Bonjour" },
      { role: "user", text: "  " },
      { role: "user", text: "Je voudrais un RDV" },
    ]),
    { turns: [{ role: "agent", text: "Bonjour" }, { role: "caller", text: "Je voudrais un RDV" }], raw: null },
  );
  assert.deepEqual(readTranscript([]), { turns: [], raw: null });
  assert.deepEqual(readTranscript({ text: "odd" }), { turns: [], raw: '{"text":"odd"}' });
  assert.deepEqual(readTranscript([{ role: "system", text: "x" }]), { turns: [], raw: '[{"role":"system","text":"x"}]' });
  assert.deepEqual(readTranscript(null), { turns: [], raw: null });
}

// ── Direction ───────────────────────────────────────────────────────────
assert.equal(textDirection(["שלום, אני רוצה לקבוע תור"]), "rtl");
assert.equal(textDirection(["Bonjour, je voudrais un rendez-vous"]), "ltr");
assert.equal(textDirection([]), "ltr");
assert.equal(textDirection(["12:30 +1555"]), "ltr", "no letters → ltr");
assert.equal(textDirection(["שלום שלום", "ok"]), "rtl", "Hebrew majority");
assert.equal(textDirection(["שלום", "Bonjour madame comment allez-vous"]), "ltr", "Latin majority");

// ── Line flags ──────────────────────────────────────────────────────────
{
  const l = toLine(
    { id: "c2", createdAt: T0, fromNumber: "", toNumber: "", summary: "  ", transcript: [{ role: "user", text: "" }], durationSeconds: 0 },
    [],
    "  ",
  );
  assert.deepEqual(
    { hasSummary: l.hasSummary, hasTranscript: l.hasTranscript, durationSeconds: l.durationSeconds, contactName: l.contactName, toNumber: l.toNumber },
    { hasSummary: false, hasTranscript: false, durationSeconds: null, contactName: null, toNumber: "" },
  );
}

// ── Period, limit, cursor ───────────────────────────────────────────────
{
  const now = new Date("2026-11-11T12:00:00.000Z");
  const p = parsePeriod(null, null, now)!;
  assert.equal(p.until.toISOString(), now.toISOString());
  assert.equal(p.since.toISOString(), "2026-10-12T12:00:00.000Z", "default: last 30 days");
  assert.equal(parsePeriod("2026-11-10", "2026-11-01"), null, "since after until");
  assert.equal(parsePeriod("garbage", null), null);
  assert.equal(parsePeriod("2024-01-01", "2026-01-01"), null, "more than 366 days");
  assert.ok(parsePeriod("2026-11-01T00:00:00Z", "2026-11-02T00:00:00Z"));
  assert.equal(parseLimit(null), 50);
  assert.equal(parseLimit("500"), 100);
  assert.equal(parseLimit("0"), 50);
  assert.equal(parseLimit("abc"), 50);
  assert.equal(parseLimit("20"), 20);

  const c = { period: p, createdAt: "2026-11-01T10:00:00.123456Z", id: A };
  const enc = encodeCursor(c);
  assert.deepEqual(decodeCursor(enc), c, "cursor round-trips with microseconds and the period");
  assert.equal(decodeCursor("not-a-cursor"), null);
  assert.equal(decodeCursor(Buffer.from("a|b|c|d").toString("base64url")), null);
  assert.equal(
    decodeCursor(Buffer.from(`${p.since.toISOString()}|${p.until.toISOString()}|2026-11-01T10:00:00.123Z|${A}`).toString("base64url")),
    null,
    "millisecond timestamps are refused (would break keyset stability)",
  );
}

// ── Outcome filter: parsing, cursor, paging ─────────────────────────────
{
  assert.deepEqual(parseOutcome(null), { outcome: null }, "absent → no filter");
  for (const o of ["booked", "cancelled", "rescheduled", "transferred", "conversation"] as const) {
    assert.deepEqual(parseOutcome(o), { outcome: o });
  }
  for (const bad of ["", "BOOKED", "booked,cancelled", "rdv", " booked", "message"]) {
    assert.deepEqual(parseOutcome(bad), { error: "invalid_outcome" }, `invalid outcome ${JSON.stringify(bad)}`);
  }

  const p = parsePeriod("2026-11-01T00:00:00Z", "2026-11-05T00:00:00Z")!;
  const plain = { period: p, createdAt: "2026-11-01T10:00:00.123456Z", id: A };
  const plainEnc = encodeCursor(plain);
  assert.equal(
    plainEnc,
    Buffer.from(`${p.since.toISOString()}|${p.until.toISOString()}|${plain.createdAt}|${A}`).toString("base64url"),
    "unfiltered cursor keeps the 4-field format",
  );
  assert.ok(!("outcome" in decodeCursor(plainEnc)!), "unfiltered cursor decodes without outcome");
  const filtered = { ...plain, outcome: "booked" as const };
  assert.deepEqual(decodeCursor(encodeCursor(filtered)), filtered, "cursor carries the outcome");
  assert.equal(
    decodeCursor(Buffer.from(`${p.since.toISOString()}|${p.until.toISOString()}|${plain.createdAt}|${A}|nope`).toString("base64url")),
    null,
    "unknown outcome in a cursor is refused",
  );

  const cPlain = decodeCursor(plainEnc);
  const cBooked = decodeCursor(encodeCursor(filtered));
  assert.deepEqual(outcomeForRequest(null, null), { outcome: null });
  assert.deepEqual(outcomeForRequest("booked", null), { outcome: "booked" });
  assert.deepEqual(outcomeForRequest(null, cBooked), { outcome: "booked" }, "later pages need only ?cursor=");
  assert.deepEqual(outcomeForRequest("booked", cBooked), { outcome: "booked" }, "same filter repeated is fine");
  assert.deepEqual(outcomeForRequest("cancelled", cBooked), { error: "invalid_cursor" }, "different filter → invalid_cursor");
  assert.deepEqual(outcomeForRequest("booked", cPlain), { error: "invalid_cursor" }, "unfiltered cursor with a filter → invalid_cursor");
  assert.deepEqual(outcomeForRequest(null, cPlain), { outcome: null }, "unfiltered cursor, no filter");

  // filteredPage: keyset desc by (cursorTs, id), full pages, no duplicates.
  const ts = (m: number) => `2026-11-01T10:${String(m).padStart(2, "0")}:00.000000Z`;
  const uid = (k: number) => `30000000-0000-4000-8000-${String(k).padStart(12, "0")}`;
  const rows = [
    { id: uid(1), cursorTs: ts(1) },
    { id: uid(2), cursorTs: ts(5) },
    { id: uid(3), cursorTs: ts(5) }, // same timestamp as 2: id desc
    { id: uid(4), cursorTs: ts(3) },
    { id: uid(5), cursorTs: ts(9) },
    { id: uid(6), cursorTs: ts(2) },
  ];
  const outcomeOf = (id: string) => (id === uid(1) ? "conversation" : "booked");
  const seen: string[] = [];
  let cur: { createdAt: string; id: string } | null = null;
  for (;;) {
    const page: { rows: typeof rows; hasMore: boolean } = filteredPage([...rows].reverse(), outcomeOf, "booked", cur, 2);
    seen.push(...page.rows.map((r) => r.id));
    if (!page.hasMore) {
      assert.ok(page.rows.length >= 1);
      break;
    }
    assert.equal(page.rows.length, 2, "every page but the last is full");
    const last = page.rows[page.rows.length - 1];
    cur = { createdAt: last.cursorTs, id: last.id };
  }
  assert.deepEqual(seen, [uid(5), uid(3), uid(2), uid(4), uid(6)], "filtered, newest first, id desc on ties");

  // Figures ignore the filter: they are computed from the period's calls, not the filtered page.
  const calls = [call("c1", "", 0, 10), call("c2", "", 100, 10)];
  const attached = new Map([
    ["c1", [ev("book_success", 0)]],
    ["c2", [ev("call_transfer", 100, { ok: true })]],
  ]);
  const fig = figuresFor(calls.map((c) => c.id), attached);
  const onlyBooked = filteredPage(
    calls.map((c) => ({ id: c.id, cursorTs: c.createdAt.toISOString() })),
    (id) => outcomeFromEvents(attached.get(id) ?? []),
    "booked",
    null,
    50,
  );
  assert.deepEqual(onlyBooked.rows.map((r) => r.id), ["c1"]);
  assert.deepEqual(fig, { callsReceived: 2, booked: 1, transferred: 1 }, "figures are period-wide");
}

// ── Agent filter (?connectorId=): cursor and request rules ──────────────
{
  const p = parsePeriod("2026-11-01T00:00:00Z", "2026-11-05T00:00:00Z")!;
  const K = "50000000-0000-4000-8000-0000000000c1";
  const head = `${p.since.toISOString()}|${p.until.toISOString()}|2026-11-01T10:00:00.123456Z|${A}`;
  const plain = { period: p, createdAt: "2026-11-01T10:00:00.123456Z", id: A };
  const enc = (s: string) => Buffer.from(s).toString("base64url");

  // Encoding: unfiltered stays 4 fields; the agent filter is a tagged last field.
  assert.equal(encodeCursor(plain), enc(head), "no agent filter: 4-field cursor, unchanged");
  assert.equal(encodeCursor({ ...plain, connectorId: K }), enc(`${head}|c:${K}`), "agent filter alone: c:<uuid>");
  assert.equal(
    encodeCursor({ ...plain, outcome: "booked", connectorId: K }),
    enc(`${head}|booked|c:${K}`),
    "outcome first, then the agent filter",
  );
  assert.equal(encodeCursor({ ...plain, connectorId: K.toUpperCase() }), enc(`${head}|c:${K}`), "stored lowercase");

  // Round trips.
  assert.deepEqual(decodeCursor(enc(`${head}|c:${K}`)), { ...plain, connectorId: K });
  assert.deepEqual(decodeCursor(enc(`${head}|booked|c:${K}`)), { ...plain, outcome: "booked", connectorId: K });
  assert.ok(!("connectorId" in decodeCursor(enc(head))!), "unfiltered cursor decodes without connectorId");
  assert.ok(!("connectorId" in decodeCursor(enc(`${head}|booked`))!), "outcome-only cursor decodes without connectorId");

  // Refused cursors.
  for (const bad of [
    `${head}|c:not-a-uuid`,
    `${head}|c:${K.toUpperCase()}`,
    `${head}|${K}`,
    `${head}|c:${K}|booked`,
    `${head}|booked|c:${K}|x`,
    `${head}|booked|booked`,
    `${head}|c:`,
  ]) {
    assert.equal(decodeCursor(enc(bad)), null, `refused cursor ${bad.slice(head.length)}`);
  }

  // Request rules (mirror of outcomeForRequest).
  const cPlain = decodeCursor(enc(head));
  const cK = decodeCursor(enc(`${head}|c:${K}`));
  assert.deepEqual(connectorForRequest(null, null), { connectorId: null }, "absent → no filter");
  assert.deepEqual(connectorForRequest(K, null), { connectorId: K });
  assert.deepEqual(connectorForRequest("not-a-uuid", null), { connectorId: "not-a-uuid" }, "not validated here: the ownership query decides");
  assert.deepEqual(connectorForRequest("", null), { connectorId: "" }, "an empty value is a value (→ ownership query → 404)");
  assert.deepEqual(connectorForRequest(null, cK), { connectorId: K }, "later pages need only ?cursor=");
  assert.deepEqual(connectorForRequest(K, cK), { connectorId: K }, "same filter repeated is fine");
  assert.deepEqual(connectorForRequest(K.toUpperCase(), cK), { connectorId: K }, "case-insensitive");
  assert.deepEqual(
    connectorForRequest("50000000-0000-4000-8000-0000000000c2", cK),
    { error: "invalid_cursor" },
    "different agent → invalid_cursor",
  );
  assert.deepEqual(connectorForRequest(K, cPlain), { error: "invalid_cursor" }, "unfiltered cursor with an agent → invalid_cursor");
  assert.deepEqual(connectorForRequest(null, cPlain), { connectorId: null });
}

// ── Agent filter test-only seam: refused in production, inert there ────
{
  const env = process.env as Record<string, string | undefined>;
  const before = env.NODE_ENV;
  try {
    assert.equal(isAgentFilterForcedAbsent(), false, "off by default");
    __forceAgentFilterAbsentForTests(true);
    assert.equal(isAgentFilterForcedAbsent(), true, "a test can force it");
    env.NODE_ENV = "production";
    assert.equal(isAgentFilterForcedAbsent(), false, "production: the reader ignores a forced flag");
    assert.throws(() => __forceAgentFilterAbsentForTests(true), /test-only/, "production: setting the seam throws");
    assert.throws(() => __forceAgentFilterAbsentForTests(false), /test-only/, "production: even clearing it throws");
  } finally {
    if (before === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = before;
    __forceAgentFilterAbsentForTests(false);
  }
  assert.equal(isAgentFilterForcedAbsent(), false);
}

// ── Source-level guards ─────────────────────────────────────────────────
{
  const root = path.resolve(new URL("../..", import.meta.url).pathname);
  const ROUTES = ["app/api/dashboard/calls/route.ts", "app/api/dashboard/calls/[id]/route.ts"];
  // The shared session guard (every dashboard route uses it) is the only
  // module not walked: the routes take nothing else from it (checked below).
  const SHARED_AUTH = path.join(root, "lib/api/auth-guards.ts");
  const seen = new Set<string>();
  const pkgs = new Set<string>();
  const resolve = (from: string, spec: string): string | null => {
    let base: string;
    if (spec.startsWith("@/")) base = path.join(root, spec.slice(2));
    else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
    else {
      pkgs.add(spec);
      return null;
    }
    for (const c of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) {
      if (existsSync(c) && statSync(c).isFile()) return c;
    }
    return null;
  };
  const walk = (f: string) => {
    if (seen.has(f) || f === SHARED_AUTH) return;
    seen.add(f);
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(/(?:import|export)[^'"]*?from\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)) {
      const r = resolve(f, m[1] ?? m[2]);
      if (r) walk(r);
    }
  };
  for (const r of ROUTES) walk(path.join(root, r));
  const files = [...seen].map((f) => path.relative(root, f));
  for (const must of ["lib/calls/query.ts", "lib/calls/core.ts", "lib/calls/contract.ts", "lib/call-type.ts", "lib/db/index.ts"]) {
    assert.ok(files.includes(must), `closure walked ${must}`);
  }
  for (const f of files) {
    assert.doesNotMatch(f, /summar|analy[sz]|openai|whatsapp|google|sheets|logger|email|alerts/i, `routes never reach ${f}`);
    const src = readFileSync(path.join(root, f), "utf8");
    assert.doesNotMatch(src, /\bfetch\s*\(/, `${f}: no fetch`);
  }
  for (const p of pkgs) assert.doesNotMatch(p, /openai|resend|googleapis|twilio|livekit/i, `no network package ${p}`);

  for (const r of ROUTES) {
    const src = readFileSync(path.join(root, r), "utf8");
    // The detail route also takes sessionIsAdmin (a read-only role lookup)
    // for its admin-only adminTurnMetrics field; nothing else.
    const allowed =
      r === ROUTES[1]
        ? /import \{ resolveTargetUserId, sessionIsAdmin \} from "@\/lib\/api\/auth-guards";/
        : /import \{ resolveTargetUserId \} from "@\/lib\/api\/auth-guards";/;
    assert.match(src, allowed, `${r}: only the scope helper (+ the admin check on the detail)`);
    assert.match(src, /await resolveTargetUserId\(req\)/, `${r}: scoped`);
    assert.doesNotMatch(src, /export async function (POST|PUT|PATCH|DELETE)/, `${r}: GET only`);
  }
  const list = readFileSync(path.join(root, ROUTES[0]), "utf8");
  assert.match(list, /parseOutcome\(q\.get\("outcome"\)\)/, "list route parses ?outcome=");
  assert.match(list, /outcomeForRequest\(asked\.outcome, cursor\)/, "list route checks the cursor's filter");
  // Agent filter: ONE refusal path for another account's / unknown / malformed
  // ids (no isUuid pre-check that would answer differently or skip the query).
  assert.match(list, /connectorForRequest\(q\.get\("connectorId"\), cursor\)/, "list route reads ?connectorId= through the cursor rule");
  assert.match(list, /await ownedConnectorId\(r\.userId, agent\.connectorId\)/, "ownership checked against the scoped account");
  assert.equal(list.match(/ownedConnectorId\(/g)?.length, 1, "one ownership call");
  assert.equal(list.match(/\{ error: "not_found" \}, \{ status: 404 \}/g)?.length, 1, "one refusal body");
  assert.doesNotMatch(list, /isUuid/, "no format pre-check (malformed = unknown = another's)");
  // The test-only seam: set only from scripts/tests, defined in core.ts, read
  // by the list route only.
  for (const f of ["app", "lib", "components"].flatMap((d) =>
    readdirSync(path.join(root, d), { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile() && /\.(ts|tsx|js|mjs)$/.test(e.name))
      .map((e) => path.relative(root, path.join(e.parentPath, e.name))),
  )) {
    const src = readFileSync(path.join(root, f), "utf8");
    const setter = (src.match(/__forceAgentFilterAbsentForTests/g) ?? []).length;
    if (f === "lib/calls/core.ts") assert.equal(setter, 2, "core.ts: the setter definition only (its name + its error text)");
    else assert.equal(setter, 0, `${f}: never references the test-only seam setter`);
    const reader = /isAgentFilterForcedAbsent|agentFilterForcedAbsent/.test(src);
    if (!["lib/calls/core.ts", ROUTES[0]].includes(f)) assert.ok(!reader, `${f}: never reads the test-only seam`);
  }
  assert.equal(list.match(/isAgentFilterForcedAbsent\(\)/g)?.length, 1, "the route reads the seam once");
  const query = readFileSync(path.join(root, "lib/calls/query.ts"), "utf8");
  const owned = query.slice(query.indexOf("export async function ownedConnectorId"));
  assert.doesNotMatch(owned.slice(0, owned.indexOf("\n}\n")), /deleted_at/, "ownership includes soft-deleted connectors");
  const detail = readFileSync(path.join(root, ROUTES[1]), "utf8");
  assert.match(detail, /if \(!call\) return NextResponse\.json\(\{ error: "not_found" \}, \{ status: 404 \}\)/);

  // No write: lib/calls reads only.
  for (const f of ["lib/calls/query.ts", "lib/calls/core.ts"]) {
    const src = readFileSync(path.join(root, f), "utf8");
    assert.doesNotMatch(src, /\bdb\s*\.\s*(insert|update|delete)\b|\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b/i, `${f}: read-only`);
  }
  // Outcome never reads calls.call_type (it mixes keyword guesses).
  for (const f of ["lib/calls/query.ts", "lib/calls/core.ts"]) {
    const src = readFileSync(path.join(root, f), "utf8");
    assert.doesNotMatch(src, /call_type|callType\b|inferCallType|resolveCallType/, `${f}: no call_type / keywords`);
  }
}

console.log("ALL CALLS-ROUTES TESTS PASSED");
