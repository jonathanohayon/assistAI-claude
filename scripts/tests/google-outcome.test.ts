// The mixed Google events (W2 c): the failure is classified AT THE SOURCE into
// a fixed `outcome` (lib/google-failure.ts) from the googleapis error's status
// / reason code, never its message; the tenant console shows `outcome` only,
// and only when it is the customer's side (lib/console-theirs-events.ts).
//
// Run with:  npx tsx scripts/tests/google-outcome.test.ts

import assert from "node:assert/strict";

import { classifyGoogleFailure, googleFailureFacts, googleFailureLine, GOOGLE_THEIRS_OUTCOMES as SOURCE_THEIRS, isTheirsGoogleOutcome } from "../../lib/google-failure";
import { GOOGLE_MIXED_EVENTS, GOOGLE_THEIRS_OUTCOMES as CONSOLE_THEIRS, theirsView } from "../../lib/console-theirs-events";
import { eventsForViewer } from "../../lib/engine-visibility";
import { CONSOLE_INTERNAL_FR } from "../../lib/safe-error-codes";
import { wireWords } from "../wire-words.mjs";

// The console module is import-free: its copy of the list must equal the source's.
assert.deepEqual([...CONSOLE_THEIRS], [...SOURCE_THEIRS], "the console and the classifier agree on the customer's outcomes");

/** A gaxios-shaped error (the shape googleapis throws). The message is PLANTED to lie. */
const gaxios = (status: number, data: unknown, message = "Requested entity was not found. quota invalid_grant ECONNRESET") =>
  Object.assign(new Error(message), { response: { status, data }, config: { url: "https://sheets.googleapis.com/v4/spreadsheets/x" } });
const apiErr = (code: number, status: string, reasons: string[] = [], details: string[] = []) => ({
  error: { code, message: "free text", status, errors: reasons.map((reason) => ({ reason })), details: details.map((reason) => ({ reason })) },
});

// ── Classification: from the structure only ─────────────────────────────
const CASES: Array<[string, unknown, "sheet" | "calendar", string]> = [
  ["404 sheet", gaxios(404, apiErr(404, "NOT_FOUND", ["notFound"])), "sheet", "sheet_not_found"],
  ["404 calendar", gaxios(404, apiErr(404, "NOT_FOUND", ["notFound"])), "calendar", "calendar_not_found"],
  ["404 without a body", gaxios(404, ""), "sheet", "sheet_not_found"],
  ["403 not shared", gaxios(403, apiErr(403, "PERMISSION_DENIED", ["forbidden"])), "sheet", "permission_denied"],
  ["403 calendar requiredAccessLevel", gaxios(403, apiErr(403, "", ["requiredAccessLevel"])), "calendar", "permission_denied"],
  ["403 scope", gaxios(403, apiErr(403, "PERMISSION_DENIED", [], ["ACCESS_TOKEN_SCOPE_INSUFFICIENT"])), "sheet", "permission_denied"],
  ["403 rate limit (Calendar's shape)", gaxios(403, apiErr(403, "", ["rateLimitExceeded"])), "calendar", "quota"],
  ["429", gaxios(429, apiErr(429, "RESOURCE_EXHAUSTED")), "sheet", "quota"],
  ["403 API disabled in OUR project", gaxios(403, apiErr(403, "PERMISSION_DENIED", ["accessNotConfigured"], ["SERVICE_DISABLED"])), "sheet", "unknown"],
  ["token endpoint invalid_grant", gaxios(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." }, "sheet not found"), "sheet", "token"],
  ["401", gaxios(401, apiErr(401, "UNAUTHENTICATED", ["authError"])), "calendar", "token"],
  ["socket reset", Object.assign(new Error("Requested entity was not found"), { code: "ECONNRESET" }), "sheet", "network"],
  ["DNS in the cause", Object.assign(new Error("fetch failed: permission denied"), { cause: { code: "ENOTFOUND" } }), "sheet", "network"],
  ["500", gaxios(500, apiErr(500, "INTERNAL")), "sheet", "unknown"],
  ["400 bad range", gaxios(400, apiErr(400, "INVALID_ARGUMENT", ["badRequest"])), "sheet", "unknown"],
  // Not a Google error at all: whatever the message says, it is ours.
  ["plain Error saying not found", new Error("404 Requested entity was not found. PERMISSION_DENIED notFound"), "sheet", "unknown"],
  ["a DB error", Object.assign(new Error("Failed query: select"), { code: "23505" }), "calendar", "unknown"],
  ["a string", "permission_denied", "sheet", "unknown"],
  ["null", null, "sheet", "unknown"],
];
for (const [label, err, resource, want] of CASES) assert.equal(classifyGoogleFailure(err, resource), want, label);
assert.equal(isTheirsGoogleOutcome("sheet_not_found"), true);
for (const o of ["quota", "token", "network", "unknown", "SHEET_NOT_FOUND", "", null]) assert.equal(isTheirsGoogleOutcome(o), false, String(o));

// ── The facts an event keeps: the outcome, the HTTP status, a LISTED reason word ──
const NAMED = "Dana Mock dana.mock@example.com";
const FACTS: Array<[string, unknown, unknown, string]> = [
  ["our project's API is off", gaxios(403, apiErr(403, "PERMISSION_DENIED", ["accessNotConfigured"])), { outcome: "unknown", googleStatus: 403, googleReason: "accessNotConfigured" }, "unknown (403 accessNotConfigured)"],
  ["quota", gaxios(429, apiErr(429, "RESOURCE_EXHAUSTED", ["rateLimitExceeded"])), { outcome: "quota", googleStatus: 429, googleReason: "rateLimitExceeded" }, "quota (429 rateLimitExceeded)"],
  ["the general status alone", gaxios(404, apiErr(404, "NOT_FOUND")), { outcome: "sheet_not_found", googleStatus: 404, googleReason: "NOT_FOUND" }, "sheet_not_found (404 NOT_FOUND)"],
  ["dead token", gaxios(400, { error: "invalid_grant", error_description: NAMED }), { outcome: "token", googleStatus: 400, googleReason: "invalid_grant" }, "token (400 invalid_grant)"],
  ["no answer", Object.assign(new Error(NAMED), { code: "ECONNRESET" }), { outcome: "network", googleReason: "ECONNRESET" }, "network (ECONNRESET)"],
  ["a name and an address as text, reason, status and token error", gaxios(403, { error: { code: 403, status: NAMED, message: NAMED, errors: [{ reason: NAMED, message: NAMED }], details: [{ reason: NAMED }] } }), { outcome: "permission_denied", googleStatus: 403, googleReason: "other" }, "permission_denied (403 other)"],
  ["a name as the token error", gaxios(400, { error: NAMED, error_description: NAMED }), { outcome: "unknown", googleStatus: 400, googleReason: "other" }, "unknown (400 other)"],
  ["a listed word beside an unlisted one", gaxios(403, apiErr(403, NAMED, [NAMED, "forbidden"])), { outcome: "permission_denied", googleStatus: 403, googleReason: "forbidden" }, "permission_denied (403 forbidden)"],
  ["a status that is not one", { response: { status: 15550100123, data: {} } }, { outcome: "unknown", errorKind: "other" }, "unknown (other)"],
  ["a code that is not a network one", Object.assign(new Error(NAMED), { code: NAMED }), { outcome: "unknown", errorKind: "other" }, "unknown (other)"],
  ["a plain error", new Error(NAMED), { outcome: "unknown", errorKind: "other" }, "unknown (other)"],
  ["a bug of ours", new TypeError(NAMED), { outcome: "unknown", errorKind: "TypeError" }, "unknown (TypeError)"],
  ["a bug of ours, wrapped", new Error(NAMED, { cause: new RangeError(NAMED) }), { outcome: "unknown", errorKind: "RangeError" }, "unknown (RangeError)"],
  ["a database error", Object.assign(new Error(NAMED), { code: "23505" }), { outcome: "unknown", errorKind: "23505" }, "unknown (23505)"],
  ["a database error, wrapped", new Error(NAMED, { cause: Object.assign(new Error(NAMED), { code: "57P01" }) }), { outcome: "unknown", errorKind: "57P01" }, "unknown (57P01)"],
  ["a made-up class and code holding a name", Object.assign(new Error(NAMED), { name: "DanaMockError", code: "DANA MOCK" }), { outcome: "unknown", errorKind: "other" }, "unknown (other)"],
  ["the same on the cause", new Error(NAMED, { cause: Object.assign(new Error(NAMED), { name: NAMED, code: NAMED }) }), { outcome: "unknown", errorKind: "other" }, "unknown (other)"],
  ["a five-letter name as the code", Object.assign(new Error(NAMED), { code: "DANAM" }), { outcome: "unknown", errorKind: "other" }, "unknown (other)"],
  ["a five-digit postal code as the code", Object.assign(new Error(NAMED), { code: "75001" }), { outcome: "unknown", errorKind: "other" }, "unknown (other)"],
  ["a string", NAMED, { outcome: "unknown", errorKind: "other" }, "unknown (other)"],
  ["null", null, { outcome: "unknown", errorKind: "other" }, "unknown (other)"],
];
for (const [label, err, facts, line] of FACTS) {
  const got = googleFailureFacts(err, "sheet");
  assert.deepEqual(got, facts, label);
  assert.equal(googleFailureLine(got), line, label);
  assert.ok(!/dana|mock|@/i.test(JSON.stringify(got) + googleFailureLine(got)), `${label}: nothing of the name or the address`);
}

// ── The console: planted words never reach the tenant ───────────────────
const USER = "11111111-1111-4111-8111-111111111111";
/** Upstream text a stored row may carry (message + metadata). */
const PLANTED_MSG = "Google Sheets API error: The caller does not have permission (GOOGLE_CLIENT_SECRET sk-proj-abc) at /app/lib/sheets.ts:12";
const PLANTED_META = { error: "googleapis: invalid_grant; TWILIO_AUTH_TOKEN; Failed query: select * from users", errors: ["events.list: OAuth token revoked"], callId: "c1", reason: "calendar_fetch_failed" };

// PROBE FIRST: the sensor sees the planted words when they ARE on the wire (the admin's raw row).
{
  const row = { id: "p", level: "error", event: "order_failed", message: PLANTED_MSG, metadata: { ...PLANTED_META, outcome: "sheet_not_found" }, userId: USER };
  const admin = JSON.stringify(eventsForViewer([row], true));
  const caught = wireWords(admin) as string[];
  for (const w of ["google", "token", "Failed query", "source path"]) assert.ok(caught.includes(w), `probe: the word list sees "${w}" in the admin's raw row (got ${caught.join(", ")})`);
}

for (const event of GOOGLE_MIXED_EVENTS) {
  for (const level of ["error", "warn"]) {
    // Customer's side: the rebuilt line + { outcome } only.
    for (const outcome of CONSOLE_THEIRS) {
      const row = { id: "r", level, event, message: PLANTED_MSG, metadata: { ...PLANTED_META, outcome, googleStatus: 403, googleReason: "accessNotConfigured", errorKind: "TypeError" }, userId: USER };
      const [shown] = eventsForViewer([row], false);
      assert.deepEqual(shown.metadata, { outcome }, `${event}/${outcome}: outcome only`);
      assert.ok(shown.message.includes(outcome), `${event}/${outcome}: the line names the outcome: ${shown.message}`);
      assert.notEqual(shown.message, CONSOLE_INTERNAL_FR);
      assert.deepEqual(wireWords(JSON.stringify(shown)), [], `${event}/${outcome}: no listed word: ${JSON.stringify(shown)}`);
    }
    // Ours (quota / token / network / unknown), a planted value, or no outcome (a row stored before W2): the fixed sentence.
    for (const outcome of ["quota", "token", "network", "unknown", "sheet_not_found GOOGLE_CLIENT_SECRET", { v: "sheet_not_found" }, undefined]) {
      const metadata = outcome === undefined ? { ...PLANTED_META } : { ...PLANTED_META, outcome };
      const row = { id: "r", level, event, message: PLANTED_MSG, metadata, userId: USER };
      assert.equal(theirsView(row), null, `${event}/${JSON.stringify(outcome)}: stays "ours"`);
      const [shown] = eventsForViewer([row], false);
      assert.equal(shown.message, CONSOLE_INTERNAL_FR, `${event}/${JSON.stringify(outcome)}: the fixed sentence`);
      assert.deepEqual(shown.metadata, {}, `${event}/${JSON.stringify(outcome)}: no metadata`);
      assert.deepEqual(wireWords(JSON.stringify(shown)), []);
    }
  }
}

console.log(`google-outcome: ${CASES.length} classifications; ${GOOGLE_MIXED_EVENTS.length} mixed events × outcomes, planted words never reach the tenant`);
