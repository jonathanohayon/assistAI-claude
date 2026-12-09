// The PII mask matches Israeli numbers in LOCAL form (W2 d), not only E.164.
//
// The worker writes the caller's number in local form into events: its
// toIsraeliLocal ("+972…" → "0…") feeds chatctx_snapshot's metadata.fromNumber
// and the perCallContext text it logs. Before W2, lib/pii-mask.ts's PHONE_RE
// needed a leading "+", so those numbers were stored in clear.
//
// FIXTURE CONVERTER: a port of the worker's conversion, READ-ONLY from
//   jonathanohayon/assistAI-claude-agent, src/phone.ts (origin/main eb36f05,
//   file last changed in 85cdb6e):
//     export function toIsraeliLocal(phone: string): string {
//       return phone.startsWith('+972') ? '0' + phone.slice(4) : phone;
//     }
//   used for chatctx_snapshot at agent.ts:1778 (`const localFromNumber =
//   toIsraeliLocal(fromNumber)`) and :1902 (`fromNumber: localFromNumber`).
// Every E.164 fixture below (every shape we route: IL mobile, VoIP, each
// landline area, toll-free, and foreign callers the worker leaves as is) is
// converted the worker's way, and the mask is asserted on BOTH shapes, plus
// the separator variants a person or a sheet writes.
//
// Run with:  npx tsx scripts/tests/pii-mask-local.test.ts

import assert from "node:assert/strict";

import { last4, maskPii, PHONE_RE } from "../../lib/pii-mask";
import { eventForStorage, scrubMetadata } from "../../lib/event-pii";
import { metadataForDisplay } from "../../lib/monitoring-label";

/** The worker's src/phone.ts toIsraeliLocal, byte for byte (see the header). */
const toIsraeliLocal = (phone: string): string => (phone.startsWith("+972") ? "0" + phone.slice(4) : phone);

/** Mock numbers only (zero-filled shapes). [label, E.164] */
const ROUTED: Array<[string, string]> = [
  ["IL mobile 050", "+972500000123"],
  ["IL mobile 052", "+972520000456"],
  ["IL mobile 058", "+972580000789"],
  ["IL VoIP 077", "+972770000321"],
  ["IL VoIP 073", "+972730000654"],
  ["IL landline 02", "+97220000123"],
  ["IL landline 03", "+97230000456"],
  ["IL landline 04", "+97240000789"],
  ["IL landline 08", "+97280000321"],
  ["IL landline 09", "+97290000654"],
  ["IL toll-free 1800", "+9721800000123"],
  ["IL toll-free 1700", "+9721700000456"],
  ["FR mobile", "+33600000123"],
  ["US", "+12025550123"],
  ["UK mobile", "+447700900123"],
];

const whole = new RegExp(`^${PHONE_RE.source}$`);
const masked = (n: string) => `…${last4(n)}`;

/** The separator variants of a local number (Israeli grouping). */
function localVariants(local: string): string[] {
  if (!local.startsWith("0")) return [];
  const out = [local];
  const tollFree = /^01[78]00/.test(local);
  const pre = tollFree ? 5 : local.length === 10 ? 3 : 2;
  const p = local.slice(0, pre);
  const rest = local.slice(pre);
  const a = rest.slice(0, 3);
  const b = rest.slice(3);
  for (const sep of ["-", " ", "."]) out.push(`${p}${sep}${a}${sep}${b}`);
  out.push(`${p}-${rest}`, `(${p}) ${a}-${b}`);
  return out;
}

let checked = 0;
for (const [label, e164] of ROUTED) {
  const local = toIsraeliLocal(e164);
  const shapes = [e164, ...localVariants(local)];
  if (e164.startsWith("+972")) assert.ok(local.startsWith("0") && local !== e164, `${label}: converted the worker's way`);
  else assert.equal(local, e164, `${label}: a foreign number stays E.164 in the worker`);
  for (const shape of shapes) {
    // Whole value: the storage scrub turns it into a hash + last 4.
    assert.ok(whole.test(shape), `${label}: "${shape}" is a phone number`);
    const meta = scrubMetadata({ fromNumber: shape });
    assert.equal(meta.fromNumber, undefined, `${label}: "${shape}" not stored in clear`);
    assert.equal(meta.fromLast4, last4(e164), `${label}: "${shape}" keeps only the last 4`);
    // Inside free text (a message, the logged prompt): masked in place.
    assert.equal(maskPii(`Appel de ${shape} reçu`), `Appel de ${masked(e164)} reçu`, `${label}: "${shape}" masked in text`);
    assert.equal(maskPii(`caller=${shape}.`), `caller=${masked(e164)}.`, `${label}: "${shape}" masked before a full stop`);
    checked++;
  }
}
assert.ok(checked >= 60, `only ${checked} shapes checked`);

// ── The worker's chatctx_snapshot, as posted (local fromNumber + the prompt text) ──
{
  const caller = "+972500000123";
  const local = toIsraeliLocal(caller);
  const stored = eventForStorage({
    message: "ChatCtx assemblé · system 1200 chars · per-call 300 chars",
    metadata: {
      fromNumber: local,
      toNumber: "+972300000999",
      // per-call-context.ts:154 in the worker: the caller's number in local form, in backticks.
      perCallContext: `Le numéro de la personne qui appelle = \`${local}\` (format local).`,
      callerHintBlock: `Client connu : ${local}`,
      sessionStartedAt: "2026-12-09T10:30:00.000Z",
    },
  });
  const json = JSON.stringify(stored);
  assert.ok(!json.includes(local), `no local caller number stored: ${json}`);
  assert.ok(!json.includes(local.slice(1)), "not even without its trunk 0");
  assert.equal(stored.metadata.fromLast4, "0123");
  assert.equal(stored.metadata.toNumber, "+972300000999", "the tenant's own line is kept");
  assert.equal(stored.metadata.sessionStartedAt, "2026-12-09T10:30:00.000Z", "a timestamp is not a number");
  assert.match(String(stored.metadata.perCallContext), /`…0123`/);
  // Rows stored BEFORE W2 (local number in clear) are masked on display.
  const shown = JSON.stringify(metadataForDisplay({ fromNumber: local, perCallContext: `appelle = \`${local}\`` }));
  assert.ok(!shown.includes(local), `display masks an old row: ${shown}`);
}

// ── False positives: dates, times, ids, prices, counts stay as they are ──
const UNTOUCHED = [
  "2026-12-09",
  "09/12/2026",
  "09.12.2026 10:30",
  "12-09-2026",
  "2026-12-09T10:30:00.000Z",
  "10:30:45",
  "RDV le 09.12.2026 à 10:30 (30 min)",
  // order / call / row ids (uuids, Twilio SIDs, hashes)
  "order 05012345-6789-4abc-8def-050123456789",
  "e2b0a1c3-0500-4000-8000-000000000000",
  "SID PN0500000123abcdef",
  "hash 0500000123ab",
  "call c_0500000123",
  // prices and amounts
  "₪1,050.00",
  "1050.00 ILS",
  "0.50 €",
  "3.0500000123",
  "total 1 050,00 ₪",
  // counts, durations, versions
  "+12 ↻3 sur 45 (1203ms)",
  "elapsedMs 0500",
  "v0.5.1",
  "#0500000",
  // a short local-looking run (8 digits) and a 00-prefixed run
  "0500000",
  "0001234567",
];
for (const t of UNTOUCHED) {
  assert.equal(maskPii(t), t, `not a phone number: "${t}"`);
  assert.equal(new RegExp(PHONE_RE.source).test(t), false, `PHONE_RE does not match "${t}"`);
}
// The same values as metadata stay in clear (no hash, no last4).
assert.deepEqual(scrubMetadata({ date: "2026-12-09", orderId: "05012345-6789-4abc-8def-050123456789", amount: "1050.00" }), {
  date: "2026-12-09",
  orderId: "05012345-6789-4abc-8def-050123456789",
  amount: "1050.00",
});

console.log(`pii-mask-local: ${checked} number shapes masked (E.164 + local), ${UNTOUCHED.length} non-numbers untouched`);
