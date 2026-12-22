// The signed number offer (lib/connectors/offer-token.ts), pure: no DB, no
// network. Fixed instants only (never the wall clock). Every refusal has its
// PRESENCE control (the same call with the right value passes):
//   - the key: HMAC-SHA256(SECRETS_KEY, OFFER_KEY_LABEL), never the raw
//     secret (a token signed with the raw secret is refused); no key → refused;
//   - user A / connector X: refused for user B, for connector Y;
//   - a number the token does not name → refused;
//   - exp = issue + 10 min: valid 1 ms before, offer_expired at exp;
//   - a tampered body or MAC → refused; garbage / non-string → refused.
// Mock data only (+97235550…, a mock 32-byte key).
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";

import {
  issueOffer,
  offerTerms,
  OFFER_KEY_LABEL,
  OFFER_MAX_NUMBERS,
  OFFER_TTL_MS,
  offerKey,
  offerTokenDeps,
  signOffer,
  verifyOffer,
} from "../../lib/connectors/offer-token";
import { setKeyProblemReporter } from "../../lib/crypto/secret-box";

// The malformed-key case below must not reach the real admin alert (a DB): a recording reporter instead.
const keyProblems: string[][] = [];
setKeyProblemReporter((p) => keyProblems.push(p));

const RAW = Buffer.alloc(32, 9);
const ENV = { SECRETS_KEY: RAW.toString("base64"), SECRETS_KEY_ID: "mocktest" };
const A = "00000000-0000-4000-8000-0000000000a1";
const B = "00000000-0000-4000-8000-0000000000b1";
const X = "00000000-0000-4000-8000-0000000000c1";
const Y = "00000000-0000-4000-8000-0000000000c2";
const N = ["+97235550001", "+97235550002", "+97235550003"];
const T0 = Date.parse("2026-12-01T10:00:00.000Z");

const key = offerKey(ENV)!;
assert.ok(key, "a key from a valid SECRETS_KEY");
assert.equal(OFFER_KEY_LABEL, "connector-number-offer-v1");
assert.deepEqual(key, createHmac("sha256", RAW).update(OFFER_KEY_LABEL, "utf8").digest(), "key = HMAC-SHA256(SECRETS_KEY, label)");
assert.notDeepEqual(key, RAW, "never the raw secret");
assert.equal(offerKey({}), null, "no SECRETS_KEY → no key");
assert.equal(offerKey({ SECRETS_KEY: "short", SECRETS_KEY_ID: "mocktest" }), null, "a malformed SECRETS_KEY → no key");
assert.equal(keyProblems.length, 1, "…reported as E1's misconfigured key");
assert.equal(OFFER_TTL_MS, 10 * 60_000);
assert.equal(OFFER_MAX_NUMBERS, 5);

const IL = { country: "IL", type: "local" } as const;
const tok = signOffer({ userId: A, connectorId: X, e164s: N, terms: IL, exp: T0 + OFFER_TTL_MS }, key);
const check = (t: unknown, who: { userId?: string; connectorId?: string; e164?: string; country?: string } = {}, now = T0, k: Buffer | null = key) =>
  verifyOffer(t, { userId: who.userId ?? A, connectorId: who.connectorId ?? X, e164: who.e164 ?? N[0], country: who.country ?? "IL" }, k, now);

// The presence control, then each refusal differs from it by ONE thing.
assert.equal(check(tok), null, "PRESENCE: A / X / a named number / in time → valid");
for (const e164 of N) assert.equal(check(tok, { e164 }), null, `every named number (${e164})`);
assert.equal(check(tok, { e164: "+97235550099" }), "offer_invalid", "a number the token does not name");
assert.equal(check(tok, { country: "US" }), "offer_invalid", "another country than the one offered");
assert.deepEqual(offerTerms(tok), IL, "the terms read back");
assert.equal(check(tok, { userId: B }), "offer_invalid", "user B with A's token");
assert.equal(check(tok, { connectorId: Y }), "offer_invalid", "connector Y with X's token");
assert.equal(check(tok, { userId: A.toUpperCase(), connectorId: X.toUpperCase() }), null, "ids compared case-insensitively (the claim lowercases)");

// Expiry at fixed instants.
assert.equal(check(tok, {}, T0 + OFFER_TTL_MS - 1), null, "1 ms before exp → valid");
assert.equal(check(tok, {}, T0 + OFFER_TTL_MS), "offer_expired", "at exp → offer_expired");
assert.equal(check(tok, {}, T0 + OFFER_TTL_MS + 3_600_000), "offer_expired");
assert.equal(check(tok, { userId: B }, T0 + OFFER_TTL_MS), "offer_expired", "expired wins over the claims (both refused)");

// The key: the raw secret, another secret, no key.
const rawTok = signOffer({ userId: A, connectorId: X, e164s: N, terms: IL, exp: T0 + OFFER_TTL_MS }, RAW);
assert.equal(check(rawTok), "offer_invalid", "signed with the RAW SECRETS_KEY (no derivation) → refused");
assert.equal(check(rawTok, {}, T0, RAW), null, "…the same bytes verify only under the raw key (so the label is what separates them)");
const otherKey = offerKey({ SECRETS_KEY: Buffer.alloc(32, 8).toString("base64"), SECRETS_KEY_ID: "mocktest" })!;
assert.equal(check(signOffer({ userId: A, connectorId: X, e164s: N, terms: IL, exp: T0 + OFFER_TTL_MS }, otherKey)), "offer_invalid", "another SECRETS_KEY → refused");
assert.equal(check(tok, {}, T0, null), "offer_invalid", "no key → every token refused (fail closed)");

// Tampering and garbage.
const [body, mac] = tok.split(".");
const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Record<string, unknown>;
assert.deepEqual(Object.keys(claims), ["v", "u", "c", "n", "g", "t", "exp"]);
// Anyone can read a token: our price is never in it, whatever the caller passes.
const dear = signOffer({ userId: A, connectorId: X, e164s: N, exp: T0, terms: { country: "US", type: "local", monthlyUsd: 4.37 } as never }, key);
assert.ok(!/4\.37|usd|price/i.test(Buffer.from(dear.split(".")[0], "base64url").toString("utf8")), "no price in the decoded token");
const reencode = (o: Record<string, unknown>) => Buffer.from(JSON.stringify(o), "utf8").toString("base64url");
assert.equal(check(`${reencode({ ...claims, n: [...N, "+97235550099"] })}.${mac}`, { e164: "+97235550099" }), "offer_invalid", "a number added, the MAC kept");
assert.equal(check(`${reencode({ ...claims, exp: T0 + 10 * OFFER_TTL_MS })}.${mac}`, {}, T0 + OFFER_TTL_MS), "offer_invalid", "exp pushed, the MAC kept");
assert.equal(check(`${reencode({ ...claims, u: B })}.${mac}`, { userId: B }), "offer_invalid", "the user swapped, the MAC kept");
assert.equal(check(`${body}.${mac.slice(0, -1)}${mac.endsWith("A") ? "B" : "A"}`), "offer_invalid", "the MAC altered");
assert.equal(check(`${body}.${mac}x`), "offer_invalid", "the MAC lengthened");
assert.equal(check(`${reencode({ ...claims, v: 1 })}.${createHmac("sha256", key).update(reencode({ ...claims, v: 1 })).digest("base64url")}`), "offer_invalid", "another version, even well signed");
for (const t of ["", "x", "x.y", `${body}.`, `.${mac}`, `${body}.${mac}.z`, 42, null, undefined, { body, mac }, "a".repeat(5000)]) {
  assert.equal(check(t), "offer_invalid", `garbage ${JSON.stringify(t)?.slice(0, 30)}`);
}

// issueOffer: exp from the injected clock; a fresh token per call (another list → another token).
offerTokenDeps.now = () => T0;
const issued = issueOffer({ userId: A, connectorId: X, e164s: N, terms: IL }, ENV)!;
assert.equal(issued, tok, "issueOffer at T0 = the same token (exp = T0 + 10 min)");
const fresh = issueOffer({ userId: A, connectorId: X, e164s: ["+97235550004"], terms: IL }, ENV)!;
assert.notEqual(fresh, issued);
assert.equal(check(fresh, { e164: N[0] }), "offer_invalid", "the fresh token does not name the old numbers");
assert.equal(check(issued), null, "the old token stays valid for its own numbers until it expires");
assert.equal(issueOffer({ userId: A, connectorId: X, e164s: N, terms: IL }, {}), null, "no key → no token");

console.log("connector-number-offer-token: ok");
