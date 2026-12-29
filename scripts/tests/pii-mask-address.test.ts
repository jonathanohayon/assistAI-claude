// The address mask (lib/pii-mask.ts EMAIL_RE): everything around an "@" up to
// the next space, quote, bracket or separator, whatever the alphabet; ordinary
// text holding an "@" stays readable; a very long line stays fast. And what
// uses it: a stored event, the server console, a safe error text, Monitoring,
// the owner's view. Made-up addresses only.
//
// Run with:  npx tsx scripts/tests/pii-mask-address.test.ts

import assert from "node:assert/strict";

import { detailForLog } from "../../lib/api/safe-error";
import { maskConsoleArgs } from "../../lib/console-mask";
import { ownerMessage } from "../../lib/engine-visibility";
import { eventForStorage, piiHash } from "../../lib/event-pii";
import { messageForDisplay, metadataForDisplay } from "../../lib/monitoring-label";
import { maskPii } from "../../lib/pii-mask";

const ADDRESSES = [
  "ana@example.com",
  "Ana.Test+tag@EXAMPLE.Com",
  "josé@example.com",
  "jose\u0301@example.com", // the accent as its own character
  "jérôme.x@example.com",
  "ana@exämple.com",
  "דנה@example.com",
  "דנה@דוגמה.קום",
  "ana@localhost",
  "o'neil@example.com",
  "o’neil@example.com",
  "a!b#c$d%e*f^g~h@example.com",
  "ana@10.0.0.1",
  "a@b",
];

// ── 1. Each address, alone and in every surrounding ──
const AROUND: Array<[string, string]> = [
  ["", ""],
  ["to ", " refused"],
  ["<", ">"],
  ["Ana <", ">, next"],
  ["[", "]"],
  ["(", ")"],
  ["{", "}"],
  ['"', '"'],
  ["'", "'"],
  ["`", "`"],
  ["« ", " »"],
  ["“", "”"],
  ["", ", then"],
  ["", "; then"],
  ["to ", "."],
  ["to ", "!"],
  ["to ", "?"],
  ["to ", ": no"],
  ["mailto:", ""],
  ["to=", "&x=1"],
  ["line\n", "\nline"],
  ["\u200f", "\u200f"], // right-to-left marks
];
for (const address of ADDRESSES) {
  for (const [before, after] of AROUND) {
    assert.equal(maskPii(`${before}${address}${after}`), `${before}[email]${after}`, JSON.stringify([before, address, after]));
  }
}

// ── 2. Several in one line ──
assert.equal(maskPii("ana@example.com, josé@example.com;דנה@example.com <a@b> x"), "[email], [email];[email] <[email]> x");
assert.equal(maskPii(ADDRESSES.join(" ")), ADDRESSES.map(() => "[email]").join(" "));
assert.equal(maskPii("ana@example.com called +15550100123"), "[email] called …0123");

// ── 3. Ordinary text stays as it is ──
for (const text of [
  "5 @ 3 €",
  "a @ b",
  "@name",
  "thanks @name, see you",
  "https://example.com/@name",
  "@scope/pkg",
  "pkg@1.2.3",
  "pkg@1.2.3.",
  "(pkg@10.20.30)",
  "end@ of",
  "@",
  "@@",
  "RDV le 09.12.2026 à 10:30",
  "no address here",
]) {
  assert.equal(maskPii(text), text, text);
}

// ── 4. A very long line: read once, and what surrounds the address stays ──
const N = 400_000;
const LONG: Array<[string, string]> = [
  ["one run", "a".repeat(N)],
  ["a@ repeated", "a@".repeat(N / 2)],
  ["only @", "@".repeat(N)],
  ["apostrophes", "'".repeat(N)],
  ["dots after @", `a@${".".repeat(N)}`],
  ["long run, @, dots", `${"a".repeat(N)}@${".".repeat(N)}`],
  ["versions", "a@1.2.3".repeat(N / 8)],
  ["digits and dots after @", `a@${"1.".repeat(N / 2)}`],
  ["words", "word ".repeat(N / 5)],
  ["addresses", "ana@example.com ".repeat(N / 16)],
];
for (const [label, line] of LONG) {
  const t0 = performance.now();
  maskPii(line);
  const ms = performance.now() - t0;
  // Read once: a few ms. A rule that re-reads the line takes minutes here.
  assert.ok(ms < 2_000, `${label}: ${Math.round(ms)} ms`);
}
assert.equal(maskPii(`${"word ".repeat(50_000)}ana@example.com end`), `${"word ".repeat(50_000)}[email] end`);

// ── 5. What uses it ──
for (const address of ADDRESSES) {
  const stored = eventForStorage({ message: `sent to ${address}`, metadata: { email: address, error: `550 <${address}> refused`, list: [address] } });
  assert.deepEqual(stored, { message: "sent to [email]", metadata: { emailHash: piiHash(address), error: "550 <[email]> refused", list: ["[email]"] } }, address);
  assert.equal(maskConsoleArgs(["sent to %s", address]), "sent to [email]");
  assert.ok(!maskConsoleArgs([{ to: address }]).includes(address), `console object: ${address}`);
  assert.equal(detailForLog(`refused ${address}`).includes(address), false, `safe error: ${address}`);
  assert.equal(messageForDisplay(`sent to ${address}`), "sent to [email]");
  assert.deepEqual(metadataForDisplay({ note: `to ${address}` }), { note: "to [email]" });
}
// Case: the hash is the same person's whatever the case.
assert.equal(piiHash("Ana@EXAMPLE.com"), piiHash("ana@example.com"));

// ── 6. The owner's view: a supplier name stays hidden ──
const text = ((key: string) => key) as unknown as Parameters<typeof ownerMessage>[1];
assert.equal(ownerMessage("openai refused ana@example.com", text), "generic");
assert.equal(ownerMessage("ana@example.com refused by gemini", text), "generic");
assert.equal(ownerMessage("openai@1.2.3 failed", text), "generic");
// Glued to an "@", it leaves masked like the rest of the address.
for (const glued of ["openai@localhost", "livekit@node", "grok@example.com"]) {
  assert.equal(ownerMessage(`to ${glued}`, text), "to [email]", glued);
}
assert.equal(ownerMessage("Booked for 10:30", text), "Booked for 10:30");

console.log(`pii-mask-address: ${ADDRESSES.length} addresses in ${AROUND.length} surroundings, ${LONG.length} long lines`);
