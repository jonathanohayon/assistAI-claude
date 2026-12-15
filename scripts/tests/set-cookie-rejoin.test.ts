// The Set-Cookie rejoin (scripts/tests/browser/set-cookie.ts): WebKit's Playwright split a session
// cookie at the comma inside its Expires date (15/12), so the renewal suite read « Expires=Tue » → NaN.
import assert from "node:assert/strict";

import { rejoinSetCookies, setCookieExpires } from "./browser/set-cookie";

// The exact split WebKit reported (the value withheld).
const webkit = ["__Secure-authjs.session-token=<v>; Path=/; Expires=Tue", "15 Dec 2026 08:46:55 GMT; HttpOnly; Secure; SameSite=Lax"];
const joined = rejoinSetCookies(webkit);
assert.deepEqual(joined, ["__Secure-authjs.session-token=<v>; Path=/; Expires=Tue, 15 Dec 2026 08:46:55 GMT; HttpOnly; Secure; SameSite=Lax"]);
assert.equal(setCookieExpires(joined[0]), Math.floor(Date.UTC(2026, 11, 15, 8, 46, 55) / 1000), "the rejoined Expires parses");
// Presence control: unjoined, the same line reads NaN (the bug).
assert.ok(Number.isNaN(setCookieExpires(webkit[0])), "mutant: the split line's Expires is NaN");
// Chromium's whole lines stay as they are, several cookies stay apart.
const chromium = ["a=1; Path=/; Expires=Tue, 15 Dec 2026 08:46:55 GMT; HttpOnly", "b=2; Path=/"];
assert.deepEqual(rejoinSetCookies(chromium), chromium, "whole lines and separate cookies are untouched");
// Two split cookies in a row.
assert.deepEqual(rejoinSetCookies(["a=1; Expires=Tue", "15 Dec 2026 08:46:55 GMT", "b=2; Expires=Wed", "16 Dec 2026 08:00:00 GMT"]), ["a=1; Expires=Tue, 15 Dec 2026 08:46:55 GMT", "b=2; Expires=Wed, 16 Dec 2026 08:00:00 GMT"]);
assert.ok(Number.isNaN(setCookieExpires("a=1; Path=/")), "no Expires → NaN");
console.log("✓ Set-Cookie rejoin: WebKit's split rejoined and parsed; the split alone is NaN; whole / several cookies untouched");
