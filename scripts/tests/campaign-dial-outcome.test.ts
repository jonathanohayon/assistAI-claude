// Unit tests for lib/campaigns/dial-outcome.ts: which failed dial proves that
// no call was placed (back in the queue) and which leaves it unknown (never
// queued again by itself). DB proof: scripts/campaign-dial-mark-db.sh (f).
// Run with:  npx tsx scripts/tests/campaign-dial-outcome.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { DialOutcomeUnknownError, isClearDialRefusal, isDialOutcomeUnknown } from "../../lib/campaigns/dial-outcome";

// The shape the LiveKit client throws when the server answered with an error
// (TwirpError: name, message, status, code, metadata).
const twirp = (status: number, code?: string, metadata?: Record<string, string>) =>
  Object.assign(new Error("mock"), { status, code, metadata });

// Clear refusals: the server answered 4xx, the request was rejected.
for (const [status, code] of [
  [400, "invalid_argument"],
  [401, "unauthenticated"],
  [403, "permission_denied"],
  [404, "not_found"],
  [409, "already_exists"],
  [412, "failed_precondition"],
  [429, "resource_exhausted"],
  [400, undefined],
] as const) {
  assert.equal(isClearDialRefusal(twirp(status, code)), true, `${status} ${code}`);
}

// Unknown: timeouts answered by the server, every 5xx, and anything outside 4xx.
for (const [status, code] of [
  [408, "deadline_exceeded"],
  [408, "canceled"],
  [408, undefined],
  [400, "deadline_exceeded"],
  [500, "internal"],
  [500, "unknown"],
  [501, "unimplemented"],
  [503, "unavailable"],
  [200, undefined],
  [302, undefined],
] as const) {
  assert.equal(isClearDialRefusal(twirp(status, code)), false, `${status} ${code}`);
}

// Unknown: a SIP status means the attempt reached the carrier.
assert.equal(isClearDialRefusal(twirp(400, "failed_precondition", { sip_status_code: "486" })), false);
assert.equal(isClearDialRefusal(twirp(403, "permission_denied", { sipStatusCode: "603" })), false);
assert.equal(isClearDialRefusal(twirp(404, "not_found", { other: "x" })), true);

// Unknown: no answer at all (what fetch rejects with), or not an error object.
const timeout = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
for (const e of [timeout, new TypeError("fetch failed"), new SyntaxError("Unexpected end of JSON input"), new Error("x"), null, undefined, "refused", 404, { status: "404" }, { status: 404.5 }]) {
  assert.equal(isClearDialRefusal(e), false, String(e));
}

// The marker the dispatcher reads.
const wrapped = new DialOutcomeUnknownError(timeout);
assert.equal(isDialOutcomeUnknown(wrapped), true);
assert.equal(wrapped.message, timeout.message, "the original message is kept for the log");
assert.equal(wrapped.cause, timeout);
assert.ok(wrapped instanceof Error);
assert.equal(isDialOutcomeUnknown(Object.assign(new Error("x"), { dialOutcome: "unknown" })), true);
for (const e of [new Error("x"), twirp(404, "not_found"), null, undefined, "unknown", { dialOutcome: "refused" }]) {
  assert.equal(isDialOutcomeUnknown(e), false, String(e));
}

// Source guards. dial.ts: only the request that places the call is wrapped,
// and a clear refusal passes through untouched.
const dial = readFileSync("lib/campaigns/dial.ts", "utf8");
const body = dial.slice(dial.indexOf("export async function dialContact("), dial.indexOf('// ── "Call me"'));
const tryAt = body.indexOf("try {");
assert.ok(tryAt > body.indexOf("createDispatch("), "what precedes the call request is outside the try");
assert.ok(body.indexOf("createSipParticipant(") > tryAt, "the call request is inside the try");
assert.match(body, /catch \(e\) \{\s*if \(isClearDialRefusal\(e\)\) throw e;\s*throw new DialOutcomeUnknownError\(e\);\s*\}/);

// dispatch.ts: the unknown branch leaves the loop turn before the requeue.
const dispatch = readFileSync("lib/campaigns/dispatch.ts", "utf8");
const unknownAt = dispatch.indexOf("if (isDialOutcomeUnknown(e)) {");
const requeueAt = dispatch.indexOf("await requeue(job.contactId, marked);");
assert.ok(unknownAt > 0 && requeueAt > unknownAt, "the unknown branch comes before the requeue");
assert.match(dispatch.slice(unknownAt, requeueAt), /continue;\s*\}/, "and leaves the turn without queuing");

console.log("ok campaign dial outcome: clear refusal vs unknown, the marker, the two source guards");
