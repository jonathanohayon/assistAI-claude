// Behavioural half of the caller-event guard (the static half:
// scripts/tests/caller-events-user-id.test.ts).
//
// The REAL routes (sheets/contact, sheets/call-log, calendar/book) and the
// REAL lib/logger.ts run; only the database is a recording double
// (fixtures/caller-events/mock-db.ts, mapped on "@/lib/db" by a module hook
// registered BEFORE anything imports it), the caller lookups are swapped
// through lib/google.ts agentCallerDeps, and the tenant's Google clients are
// in-memory fakes. Outbound HTTP / fetch are blocked first: a network attempt
// fails the test.
//   1. A tenant caller (the worker dialling the tenant's line, and a tenant
//      session): every row carrying the caller's data is written with
//      user_id = that account (client_added / client_updated, contact_failed,
//      call_log_added, call_log_failed, book_conflict, book_failed, book_past,
//      book_invalid). book_failed stores a closed code, never the error text.
//   1b. The failure events (contact_failed, call_log_failed,
//      book_conflict_check_failed, cancel_failed, book_failed) store a CLOSED
//      code (lib/google-failure.ts `outcome`), never the error's text: a
//      planted message (PLANTED) is thrown by the fake Google client
//      (presence control: it IS in the thrown error, and in the admin-only
//      safe_error_detail row of a session) and is absent from the row.
//      Static half: these routes' logEvent objects reference no raw error
//      (`error: msg`, `msg`, `err.message`, `String(err)`), with a planted
//      source as presence control.
//   2. No account (an unknown dialled number): book_past / book_invalid
//      write NO row (no caller data on an account-less row).
//   3. lib/logger.ts accountlessViolation: a "tenant" name without a user id
//      throws in test (nothing written); production never throws, writes the
//      row STRIPPED by lib/events/scrub.ts (no message, ids / codes / numbers
//      only: no name, hash, last 4 or free text) and an admin-only
//      tenant_event_without_account (its name only); a listed account-less
//      name and an admin name pass (presence controls).
// Mock data only (+1555, example.test). No DB, no network.
// Run with:  npx tsx scripts/tests/caller-events-user-id-route.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
globalThis.fetch = (async (input: unknown) => {
  outbound.push(`fetch:${String(input)}`);
  throw new Error(`outbound fetch blocked in test: ${String(input)}`);
}) as typeof fetch;

// registerHooks (Node >= 22.15) is missing from the repo's @types/node.
type ResolveHook = (specifier: string, context: unknown, next: (specifier: string, context: unknown) => unknown) => unknown;
const { registerHooks } = nodeModule as unknown as { registerHooks: (hooks: { resolve: ResolveHook }) => void };
const MOCK_DB = new URL("./fixtures/caller-events/mock-db.ts", import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    return specifier === "@/lib/db" ? { url: MOCK_DB, shortCircuit: true } : next(specifier, context);
  },
});

const SECRET = "test-internal-secret";
const env = process.env as Record<string, string | undefined>;
for (const k of Object.keys(env)) if (/^DATABASE_URL$|^BOOKING_HOURS$|^EVENT_PII_HASH_KEY$|^SECRETS_KEY$/.test(k)) delete env[k];
env.INTERNAL_SECRET = SECRET;
// Strict mode for the whole run: a tenant event with no account THROWS.
env.NODE_ENV = "test";

const PHONE_OK = "+15555550100";
const PHONE_UNKNOWN = "+15555550199";
const USER_OK = "00000000-0000-4000-8000-0000000000c1";
const SESSION_USER = "00000000-0000-4000-8000-0000000000c2";
const CALLER_NAME = "Mock Client";
const CALLER_PHONE = "+15555550123";
const CALLER_EMAIL = "mock.client@example.test";

type Fail = { api: string; error: () => Error } | null;
/** googleapis-shaped failure (GaxiosError: message + response); mock text quoting the caller. */
const invalidGrant = () =>
  Object.assign(new Error(`invalid_grant for ${CALLER_NAME} ${CALLER_PHONE}`), { response: { status: 400, data: { error: "invalid_grant" } } });

/** The text planted in a failing Google call's message: it must reach no stored failure event. */
const PLANTED = `planted-error-text-4411 for ${CALLER_NAME} ${CALLER_PHONE}`;
/** googleapis-shaped failures carrying PLANTED; each maps to a known closed code. */
const planted = {
  notFound: () => Object.assign(new Error(PLANTED), { response: { status: 404, data: { error: { status: "NOT_FOUND", message: PLANTED } } } }),
  forbidden: () => Object.assign(new Error(PLANTED), { response: { status: 403, data: { error: { status: "PERMISSION_DENIED", message: PLANTED } } } }),
  quota: () => Object.assign(new Error(PLANTED), { response: { status: 429, data: { error: { status: "RESOURCE_EXHAUSTED", message: PLANTED } } } }),
  reset: () => Object.assign(new Error(PLANTED), { code: "ECONNRESET" }),
};
/** Every error the fake clients threw (presence control: the planted text is really thrown). */
const thrown: Error[] = [];

function fakeGoogle(userId: string, fail: Fail) {
  const rec = (api: string, data: unknown) => async () => {
    if (fail && fail.api === api) {
      const e = fail.error();
      thrown.push(e);
      throw e;
    }
    return { data };
  };
  return {
    calendar: {
      events: {
        list: rec("calendar.events.list", {
          items: [{ id: "evt-1", summary: "RDV", start: { dateTime: "2030-01-07T11:00:00+02:00" }, end: { dateTime: "2030-01-07T11:30:00+02:00" } }],
        }),
        insert: rec("calendar.events.insert", { id: "evt-new", htmlLink: "https://calendar.example.test/evt-new" }),
        get: rec("calendar.events.get", { id: "evt-1", start: { dateTime: "2030-01-07T11:00:00+02:00" }, end: { dateTime: "2030-01-07T11:30:00+02:00" } }),
        delete: rec("calendar.events.delete", {}),
      },
    },
    sheets: {
      spreadsheets: {
        get: rec("sheets.spreadsheets.get", { sheets: [{ properties: { title: "Clients", sheetId: 11 } }, { properties: { title: "Appels", sheetId: 12 } }] }),
        batchUpdate: rec("sheets.spreadsheets.batchUpdate", { replies: [] }),
        values: {
          get: rec("sheets.spreadsheets.values.get", { values: [["Nom", "Téléphone"]] }),
          update: rec("sheets.spreadsheets.values.update", {}),
          append: rec("sheets.spreadsheets.values.append", {}),
        },
      },
    },
    calendarId: `cal-${userId}`,
    sheetId: `sheet-${userId}`,
    timeZone: null,
    site: "reception",
  };
}

/** Each event object (an object literal with top-level `source:` and `event:`) of a source, as its comment-free text. */
async function staticHelpers() {
  const { stripComments, codeOnly, topEntries } = await import("./helpers/caller-event-scan");
  const eventObjectTexts = (source: string) => {
    const src = stripComments(source);
    const code = codeOnly(src);
    const out: { line: number; text: string }[] = [];
    const seen = new Set<number>();
    for (const m of code.matchAll(/(?<![\w$.])event\s*:/g)) {
      let depth = 0;
      let open = -1;
      for (let i = m.index ?? 0; i >= 0; i--) {
        const c = code[i];
        if (c === "}" || c === ")" || c === "]") depth++;
        else if (c === "{" || c === "(" || c === "[") {
          if (depth === 0) { if (c === "{") open = i; break; }
          depth--;
        }
      }
      if (open < 0 || seen.has(open)) continue;
      let close = open;
      for (let d = 0; close < code.length; close++) {
        const c = code[close];
        if (c === "{" || c === "(" || c === "[") d++;
        else if (c === "}" || c === ")" || c === "]") { d--; if (d === 0) break; }
      }
      const entries = topEntries(code.slice(open, close + 1));
      if (!entries.some((e) => /^event\s*:/.test(e)) || !entries.some((e) => /^source(?:\s*:|$)/.test(e))) continue;
      seen.add(open);
      // The code text: string literals blanked, template interpolations kept (a `${msg}` in the message counts).
      out.push({ line: src.slice(0, open).split("\n").length, text: code.slice(open, close + 1) });
    }
    return out;
  };
  return { eventObjectTexts };
}

async function main() {
  const { NextRequest } = await import("next/server");
  const { writtenRows } = (await import(MOCK_DB)) as typeof import("./fixtures/caller-events/mock-db");
  const google = await import("../../lib/google");
  const { logEvent } = await import("../../lib/logger");
  const { eventClass } = await import("../../lib/event-classes");

  let fail: Fail = null;
  let sessionUser: string | null = null;
  const deps = google.agentCallerDeps as unknown as Record<string, unknown>;
  deps.auth = async () => (sessionUser ? { user: { id: sessionUser }, expires: "2099-01-01T00:00:00.000Z" } : null);
  deps.emailVerified = async () => true;
  deps.resolveTenantByPhone = async (phone: string) => (phone === PHONE_OK ? { user: { id: USER_OK } } : null);
  deps.getTenantGoogleClients = async (userId: string) => (userId === USER_OK || userId === SESSION_USER ? fakeGoogle(userId, fail) : null);

  const contact = await import("../../app/api/sheets/contact/route");
  const callLog = await import("../../app/api/sheets/call-log/route");
  const book = await import("../../app/api/calendar/book/route");
  const cancel = await import("../../app/api/calendar/cancel/route");

  type Who = "worker" | "session" | "unknown";
  const call = async (POST: (r: InstanceType<typeof NextRequest>) => Promise<Response>, route: string, who: Who, body: unknown, f: Fail = null) => {
    fail = f;
    sessionUser = who === "session" ? SESSION_USER : null;
    writtenRows().length = 0;
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (who !== "session") {
      headers["x-internal-secret"] = SECRET;
      headers["x-tenant-phone"] = who === "unknown" ? PHONE_UNKNOWN : PHONE_OK;
    }
    const res = await POST(new NextRequest(`https://example.test/api/${route}`, { method: "POST", headers, body: JSON.stringify(body) }));
    return { status: res.status, rows: writtenRows().map((w) => w.row) };
  };
  const one = (rows: Record<string, unknown>[], event: string) => {
    const got = rows.filter((r) => r.event === event);
    assert.equal(got.length, 1, `exactly one ${event} row (rows: ${rows.map((r) => r.event).join(", ")})`);
    return got[0];
  };

  let checks = 0;
  const CONTACT = { name: CALLER_NAME, phone: CALLER_PHONE, email: CALLER_EMAIL, notes: "first" };
  for (const [who, account] of [["worker", USER_OK], ["session", SESSION_USER]] as const) {
    // ── sheets/contact ──
    {
      const r = await call(contact.POST, "sheets/contact", who, CONTACT);
      assert.equal(r.status, 200, `contact ${who}: 200`);
      const row = one(r.rows, "client_added");
      assert.equal(row.userId, account, `client_added (${who}): user_id = the caller's account`);
      assert.ok((row.metadata as Record<string, unknown>).phoneHash, "client_added carries the caller's phone hash (the data this guard is about)");
      checks++;
    }
    {
      const r = await call(contact.POST, "sheets/contact", who, CONTACT, { api: "sheets.spreadsheets.values.get", error: invalidGrant });
      assert.equal(r.status, 500, `contact failure ${who}: 500`);
      assert.equal(one(r.rows, "contact_failed").userId, account, `contact_failed (${who}): user_id = the caller's account`);
      checks++;
    }
    // ── calendar/book ──
    const BOOK = { name: CALLER_NAME, phone: CALLER_PHONE, date: "2030-01-07", time: "14:00", duration: 30 };
    {
      const r = await call(book.POST, "calendar/book", who, BOOK, { api: "calendar.events.insert", error: invalidGrant });
      assert.equal(r.status, 500, `book failure ${who}: 500`);
      const row = one(r.rows, "book_failed");
      assert.equal(row.userId, account, `book_failed (${who}): user_id = the caller's account`);
      const meta = row.metadata as Record<string, unknown>;
      assert.equal(meta.outcome, "token", "book_failed: the closed code (lib/google-failure.ts)");
      assert.equal("error" in meta, false, "book_failed: no error text in metadata");
      assert.equal(row.message, "Réservation échouée : token", "book_failed: the message carries the code, not the error text");
      assert.ok(!String(row.message).includes("invalid_grant for"), "book_failed: Google's text is not in the message");
      checks++;
    }
    {
      const r = await call(book.POST, "calendar/book", who, { ...BOOK, time: "11:00" });
      assert.equal(r.status, 409, `book conflict ${who}: 409`);
      assert.equal(one(r.rows, "book_conflict").userId, account, `book_conflict (${who}): user_id`);
      checks++;
    }
    {
      // The clock is real: a 2001 slot is always past.
      const r = await call(book.POST, "calendar/book", who, { ...BOOK, date: "2001-01-08" });
      assert.equal(r.status, 400, `book past ${who}: 400`);
      assert.equal(one(r.rows, "book_past").userId, account, `book_past (${who}): user_id`);
      checks++;
    }
    {
      const r = await call(book.POST, "calendar/book", who, { name: CALLER_NAME });
      assert.equal(r.status, 400, `book invalid ${who}: 400`);
      assert.equal(one(r.rows, "book_invalid").userId, account, `book_invalid (${who}): user_id`);
      checks++;
    }
  }

  // ── sheets/call-log (worker only: requireInternalSecret) ──
  {
    const body = { fromNumber: CALLER_PHONE, callerName: CALLER_NAME, durationSeconds: 61, type: "info" };
    const ok = await call(callLog.POST, "sheets/call-log", "worker", body);
    assert.equal(ok.status, 200, "call-log: 200");
    assert.equal(one(ok.rows, "call_log_added").userId, USER_OK, "call_log_added: user_id = the caller's account");
    const ko = await call(callLog.POST, "sheets/call-log", "worker", body, { api: "sheets.spreadsheets.batchUpdate", error: invalidGrant });
    assert.equal(ko.status, 500, "call-log failure: 500");
    assert.equal(one(ko.rows, "call_log_failed").userId, USER_OK, "call_log_failed: user_id = the caller's account");
    checks += 2;
  }

  // ── 1b. Failure events: a closed code, never the error's text ──
  {
    /** The failure row: the code in message + metadata, no `error` key, no planted text anywhere in it. */
    const coded = (rows: Record<string, unknown>[], event: string, label: string, outcome: string, ctx: string) => {
      const row = one(rows, event);
      const meta = row.metadata as Record<string, unknown>;
      assert.equal(meta.outcome, outcome, `${event} (${ctx}): metadata.outcome = the closed code`);
      assert.equal("error" in meta, false, `${event} (${ctx}): no error key in metadata`);
      assert.equal(row.message, `${label} : ${outcome}`, `${event} (${ctx}): the message carries the code`);
      assert.ok(!JSON.stringify(row).includes("planted-error-text-4411"), `${event} (${ctx}): the planted error text is not stored`);
      // Every other tenant-visible row of the request: no planted text either
      // (admin-class rows, lib/event-classes.ts, keep the raw detail by design:
      // safe_error_detail, google_events_list_error).
      for (const r of rows) if (eventClass(String(r.event)) !== "admin") assert.ok(!JSON.stringify(r).includes("planted-error-text-4411"), `${r.event} (${ctx}): no planted text`);
      return row;
    };
    const plantedThrown = (ctx: string) => {
      assert.ok(thrown.length > 0 && thrown.every((e) => e.message.includes("planted-error-text-4411")), `presence (${ctx}): the planted text IS in the thrown error`);
      thrown.length = 0;
    };
    const BOOK = { name: CALLER_NAME, phone: CALLER_PHONE, date: "2030-01-07", time: "14:00", duration: 30 };
    for (const [who, account] of [["worker", USER_OK], ["session", SESSION_USER]] as const) {
      thrown.length = 0;
      const c = await call(contact.POST, "sheets/contact", who, CONTACT, { api: "sheets.spreadsheets.values.get", error: planted.notFound });
      assert.equal(c.status, 500, `contact planted ${who}: 500`);
      assert.equal(coded(c.rows, "contact_failed", "Upsert client échoué", "sheet_not_found", who).userId, account);
      plantedThrown(`contact ${who}`);

      const k = await call(book.POST, "calendar/book", who, BOOK, { api: "calendar.events.list", error: planted.forbidden });
      assert.equal(k.status, 502, `conflict check planted ${who}: 502`);
      assert.equal(coded(k.rows, "book_conflict_check_failed", "Vérification créneau échouée", "permission_denied", who).userId, account);
      // Presence control on the store side: the admin-only list error does carry the text.
      assert.ok(JSON.stringify(one(k.rows, "google_events_list_error")).includes("planted-error-text-4411"), `presence (${who}): the admin-only google_events_list_error row carries the planted text`);
      plantedThrown(`conflict check ${who}`);

      const b = await call(book.POST, "calendar/book", who, BOOK, { api: "calendar.events.insert", error: planted.quota });
      assert.equal(b.status, 500, `book planted ${who}: 500`);
      assert.equal(coded(b.rows, "book_failed", "Réservation échouée", "quota", who).userId, account);
      plantedThrown(`book ${who}`);

      const x = await call(cancel.POST, "calendar/cancel", who, { eventId: "evt-1" }, { api: "calendar.events.delete", error: planted.quota });
      assert.equal(x.status, 500, `cancel planted ${who}: 500`);
      assert.equal(coded(x.rows, "cancel_failed", "Annulation échouée", "quota", who).userId, account);
      plantedThrown(`cancel ${who}`);

      if (who === "session") {
        // Presence control on the STORE side: the admin-only detail row of a
        // session does carry the (scrubbed) planted text, so the text reached
        // the logging path and only the tenant failure rows lack it.
        const detail = x.rows.filter((r) => r.event === "safe_error_detail");
        assert.equal(detail.length, 1, "session: one admin-only safe_error_detail row");
        assert.ok(JSON.stringify(detail[0]).includes("planted-error-text-4411"), "presence: the admin-only detail row carries the planted text");
      }
      checks += 4;
    }
    thrown.length = 0;
    const body = { fromNumber: CALLER_PHONE, callerName: CALLER_NAME, durationSeconds: 61, type: "info" };
    const l = await call(callLog.POST, "sheets/call-log", "worker", body, { api: "sheets.spreadsheets.batchUpdate", error: planted.reset });
    assert.equal(l.status, 500, "call-log planted: 500");
    assert.equal(coded(l.rows, "call_log_failed", "Push appel échoué", "network", "worker").userId, USER_OK);
    plantedThrown("call-log");
    checks++;
  }

  // ── 1b static: the failure routes' event objects reference no raw error ──
  {
    const { eventObjectTexts } = await staticHelpers();
    const RAW_ERROR = /(?<![\w$.])(msg|errMsg|errorMessage)(?![\w$])|\b(err|error|e|ex)\.message\b|String\(\s*(err|error|e|ex)\s*\)|(?<![\w$.])error\s*:\s*(err|error|e|ex)(?![\w$])/;
    const ROUTES = ["app/api/sheets/contact/route.ts", "app/api/sheets/call-log/route.ts", "app/api/calendar/book/route.ts", "app/api/calendar/cancel/route.ts", "app/api/calls/end/route.ts", "app/api/orders/record/route.ts", "app/api/cron/sync-tenants/route.ts"];
    let objects = 0;
    for (const file of ROUTES) {
      const src = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
      const objs = eventObjectTexts(src);
      assert.ok(objs.length >= 2, `${file}: the scan read its event objects (${objs.length})`);
      objects += objs.length;
      for (const o of objs) assert.equal(RAW_ERROR.exec(o.text)?.[0], undefined, `${file}:${o.line}: an event object stores raw error text`);
    }
    // Presence controls: the scan flags each raw-error shape.
    for (const bad of ["error: msg", "message: `x ${msg.slice(0, 200)}`", "error: err.message", "detail: String(err)"]) {
      const objs = eventObjectTexts(`await logEvent({ source: "sheets", event: "contact_failed", ${bad} });`);
      assert.equal(objs.length, 1, `planted source read (${bad})`);
      assert.ok(RAW_ERROR.test(objs[0].text), `presence: the static guard flags \`${bad}\``);
    }
    assert.ok(objects >= 10, `the static guard read the routes' event objects (${objects})`);
    checks += 2;
  }

  // ── No account: no caller data on an account-less row ──
  {
    const past = await call(book.POST, "calendar/book", "unknown", { name: CALLER_NAME, phone: CALLER_PHONE, date: "2001-01-08", time: "14:00", duration: 30 });
    assert.equal(past.status, 400, "unknown tenant, past slot: 400 as before");
    assert.deepEqual(past.rows, [], "unknown tenant, past slot: no row at all (no account to attribute the caller's data to)");
    const invalid = await call(book.POST, "calendar/book", "unknown", { name: CALLER_NAME });
    assert.equal(invalid.status, 400, "unknown tenant, invalid body: 400 as before");
    assert.deepEqual(invalid.rows, [], "unknown tenant, invalid body: no row");
    checks += 2;
  }

  // ── lib/logger.ts accountlessViolation ──
  {
    writtenRows().length = 0;
    await assert.rejects(
      logEvent({ source: "calendar", event: "book_conflict", message: "m", metadata: { date: "2030-01-07" } }),
      /tenant event "book_conflict" written with no account/,
      "test mode: a tenant name with no user id throws",
    );
    assert.deepEqual(writtenRows(), [], "test mode: nothing is written");
    // Presence controls: the same event WITH a user id is written; a listed
    // account-less name and an admin name without one are written.
    await logEvent({ source: "calendar", event: "book_conflict", message: "m", userId: USER_OK });
    await logEvent({ source: "auth", event: "login_failed", message: "Login refusé — email inconnu", level: "warn" });
    await logEvent({ source: "tenant", event: "unknown_dialed_number", message: "m", metadata: { toNumber: PHONE_UNKNOWN } });
    assert.deepEqual(writtenRows().map((w) => [w.row.event, w.row.userId]), [["book_conflict", USER_OK], ["login_failed", null], ["unknown_dialed_number", null]]);
    checks += 2;

    env.NODE_ENV = "production";
    writtenRows().length = 0;
    const errors: unknown[][] = [];
    const realError = console.error;
    console.error = (...a: unknown[]) => void errors.push(a);
    try {
      await logEvent({
        source: "calendar",
        event: "book_conflict",
        message: `Réservation refusée pour ${CALLER_NAME} (${CALLER_PHONE})`,
        level: "warn",
        metadata: { eventId: "evt-1", outcome: "token", duration: 30, name: CALLER_NAME, phone: CALLER_PHONE, email: CALLER_EMAIL, note: `rappeler ${CALLER_NAME}`, nested: { callerName: CALLER_NAME, fromLast4: "0123" } },
      });
      // Control: the same event WITH its account is written whole, no report.
      await logEvent({ source: "calendar", event: "book_conflict", message: `Réservation refusée pour ${CALLER_NAME}`, userId: USER_OK, metadata: { name: CALLER_NAME } });
    } finally {
      console.error = realError;
      env.NODE_ENV = "test";
    }
    const control = writtenRows().map((w) => w.row).slice(2);
    assert.deepEqual(control.map((r) => [r.event, r.userId, r.message]), [["book_conflict", USER_OK, `Réservation refusée pour ${CALLER_NAME}`]], "control: an event with its account is neither stripped nor reported");
    writtenRows().splice(2);
    const rows = writtenRows().map((w) => w.row);
    assert.deepEqual(rows.map((r) => [r.event, r.userId]), [["tenant_event_without_account", null], ["book_conflict", null]], "production: never throws; the admin-only report, then the stripped row");
    assert.deepEqual(rows[0].metadata, { originalEvent: "book_conflict" }, "the report carries the name only");
    const stripped = rows[1];
    assert.equal(stripped.message, "", "the stripped row: no free-text message (SCRUBBED_MESSAGE)");
    assert.equal(stripped.level, "warn", "the stripped row keeps its level");
    assert.equal(stripped.source, "calendar", "the stripped row keeps its source");
    assert.deepEqual(stripped.metadata, { eventId: "evt-1", outcome: "token", duration: 30 }, "the stripped row: ids / codes / numbers only");
    for (const r of rows) {
      const text = JSON.stringify(r);
      for (const bit of [CALLER_NAME, "Mock", "0123", "Hash", "Last4", "rappeler", "example.test"]) assert.ok(!text.includes(bit), `no caller-derived value (${bit}) in ${r.event}`);
    }
    assert.ok(errors.some((a) => String(a[0]).includes('tenant event "book_conflict" written with no account')), "production: a server-log line");
    checks += 2;
  }

  assert.deepEqual(outbound, [], `no network attempt: ${outbound.join(", ")}`);
  console.log(`ok: ${checks} caller-event checks (rows on the caller's account; none without one; failure events store a closed code; the logger's class assert)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
