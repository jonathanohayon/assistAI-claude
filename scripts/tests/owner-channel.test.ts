// `hasOwnerChannel` (lib/owner-channel.ts), the inbound payload's flag: true
// only when the owner gets the end-of-call recap — WhatsApp number + the
// plan's whatsapp_recap feature on, or the recap email switched on + an
// address. Computing it fails open to false (a throw → false).
// Mock data only (+1555, example.com).
// Run with:  npx tsx scripts/tests/owner-channel.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { hasOwnerChannel, hasOwnerChannelSafely } from "../../lib/owner-channel";

const ON = { whatsapp_recap: true };
const OFF = { whatsapp_recap: false };
const none = { ownerWhatsapp: "", ownerRecapEmail: "", ownerRecapEmailEnabled: false };

// ── WhatsApp: number set AND the feature on ─────────────────────────────
assert.equal(hasOwnerChannel({ ...none, ownerWhatsapp: "+15550002222" }, ON), true);
assert.equal(hasOwnerChannel({ ...none, ownerWhatsapp: "+15550002222" }, {}), true, "feature unset = on (as the call-end route)");
assert.equal(hasOwnerChannel({ ...none, ownerWhatsapp: "+15550002222" }, OFF), false, "feature off");
assert.equal(hasOwnerChannel({ ...none, ownerWhatsapp: "   " }, ON), false, "blank number");
assert.equal(hasOwnerChannel(none, ON), false, "no channel at all");
assert.equal(hasOwnerChannel({}, ON), false, "fields absent");

// ── Email: switched on AND an address ───────────────────────────────────
assert.equal(hasOwnerChannel({ ...none, ownerRecapEmail: "owner@example.com", ownerRecapEmailEnabled: true }, ON), true);
assert.equal(hasOwnerChannel({ ...none, ownerRecapEmail: "owner@example.com", ownerRecapEmailEnabled: true }, OFF), true, "the email is its own channel");
assert.equal(hasOwnerChannel({ ...none, ownerRecapEmail: "owner@example.com", ownerRecapEmailEnabled: false }, ON), false, "switched off");
assert.equal(hasOwnerChannel({ ...none, ownerRecapEmail: "", ownerRecapEmailEnabled: true }, ON), false, "no address");
assert.equal(hasOwnerChannel({ ...none, ownerWhatsapp: "+15550002222", ownerRecapEmail: "owner@example.com", ownerRecapEmailEnabled: true }, OFF), true);

// ── Fail-open: any throw while computing → false, never a throw ────────
const throwing = new Proxy({}, { get() { throw new Error("injected"); } });
assert.throws(() => hasOwnerChannel(throwing, ON), /injected/, "the raw function does throw on the injected error");
assert.equal(hasOwnerChannelSafely(throwing, ON), false, "the wrapper turns it into false");
const throwingFeatures = new Proxy({}, { get() { throw new Error("injected"); } });
assert.equal(hasOwnerChannelSafely({ ...none, ownerWhatsapp: "+15550002222" }, throwingFeatures), false);
assert.equal(hasOwnerChannelSafely({ ...none, ownerWhatsapp: "+15550002222" }, ON), true, "the wrapper passes a true through");
assert.equal(hasOwnerChannelSafely(null as never, ON), false, "a null config → false");

// ── The inbound payload computes it through the wrapper (one key) ──────
const inbound = readFileSync(new URL("../../lib/agent/session-config/inbound.ts", import.meta.url), "utf8");
const uses = inbound.match(/hasOwnerChannel\w*/g) ?? [];
assert.deepEqual([...new Set(uses)].sort(), ["hasOwnerChannel", "hasOwnerChannelSafely"]);
assert.match(inbound, /hasOwnerChannel: hasOwnerChannelSafely\(tenant\.config, planFeatures\),/);

console.log("owner-channel: all assertions passed");
