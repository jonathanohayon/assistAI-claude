// No caller numbers or email addresses in clear in the `events` table.
// Mock data only (+1555 numbers, example.com addresses).
//   1. Static: every logEvent(...) / remoteLog(...) call site in app/, lib/
//      and auth.ts puts no email / phone expression in its message and no
//      email / phone key in its metadata (the tenant's own line excepted).
//   2. Dynamic: lib/event-pii.ts on mock events shaped like the call sites
//      and the worker's posts, and the real logEvent() (no DATABASE_URL: the
//      insert fails silently, the stdout mirror prints the stored copy).
//   3. Readers keep working on the new shape (Calls join, Monitoring label,
//      tenant resolution).
//   4. EVENT_PII_HASH_KEY: unset/blank = the pre-key plain sha256/12 byte for
//      byte; set = HMAC-SHA256/12 (vector from `openssl dgst -hmac`); the
//      call-id sha256/16 is unkeyed either way; the key never reaches a row
//      or a log line. Mock key only.
//   5. SECRETS_KEY (no override): HMAC-SHA256/12 under HKDF(SECRETS_KEY,
//      info "event-pii-hash"); EVENT_PII_HASH_KEY still wins; the call id
//      stays plain; no key material in a row or a log line. Mock key only.
// Run with:  npx tsx scripts/tests/events-no-pii.test.ts

import assert from "node:assert/strict";
import { createHash, createHmac, hkdfSync } from "node:crypto";

import { callReceivedEvent } from "../../lib/call-received-event";
import {
  KEPT_KEY_PATHS,
  callerFields,
  emailFields,
  eventForStorage,
  last4,
  maskPii,
  piiHash,
} from "../../lib/event-pii";
import { attachEvents, hashCallId, type JoinEvent } from "../../lib/calls/core";
import { setKeyProblemReporter } from "../../lib/crypto/secret-box";
import { sipLabelFromReceived } from "../../lib/monitoring-label";
import { assertScanRead, scanSources } from "./helpers/source-scan";

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;
const E164 = /\+[1-9]\d{6,14}/;

/** Paths (dot-joined) of every string in `v` that matches re, except kept paths. */
function leaks(v: unknown, re: RegExp, path = ""): string[] {
  if (typeof v === "string") return re.test(v.replace(/[\s().-]/g, "")) || re.test(v) ? [path || "(root)"] : [];
  if (Array.isArray(v)) return v.flatMap((x, i) => leaks(x, re, `${path}[${i}]`));
  if (v && typeof v === "object") {
    return Object.entries(v).flatMap(([k, x]) => {
      const p = path ? `${path}.${k}` : k;
      return KEPT_KEY_PATHS.includes(p) ? [] : leaks(x, re, p);
    });
  }
  return [];
}
const assertClean = (label: string, stored: { message: string; metadata: unknown }) => {
  assert.deepEqual(leaks(stored.message, EMAIL), [], `${label}: email in message: ${stored.message}`);
  assert.deepEqual(leaks(stored.message, E164), [], `${label}: number in message: ${stored.message}`);
  assert.deepEqual(leaks(stored.metadata, EMAIL), [], `${label}: email in metadata ${JSON.stringify(stored.metadata)}`);
  assert.deepEqual(leaks(stored.metadata, E164), [], `${label}: number in metadata ${JSON.stringify(stored.metadata)}`);
};

// ── 1. Static scan of the call sites ────────────────────────────────────
// An expression carrying an address or a number (interpolated in a message).
const PII_EXPR = /email|phone|fromNumber|toNumber|calledNumber|callerNumber|ownerWa|ownerWhatsapp|whatsapp|(?<![.\w])(to|from)(?![\w.])/i;
// A metadata key carrying an address or a number. toNumber / tenantLine are
// the tenant's own line (lib/event-pii.ts KEPT_KEY_PATHS).
const PII_KEY = /^(email|phone|phoneNumber|fromNumber|callerPhone|callerNumber|calledPhone|ownerWa|ownerWhatsapp|phoneToBuy|localFromNumber)$|[a-z](Email|Phone|PhoneNumber|FromNumber|Whatsapp|WhatsApp)$/;
const NUMBERISH = /number|phone|whatsapp|ownerWa/i;

/**
 * The source without its comments (`// …` to the end of the line, `/* … *\/`),
 * strings and templates kept as they are (a `//` inside a string is text).
 * An apostrophe in a comment then can't open a "string", and a word in a
 * comment can't read as a metadata key.
 */
function stripComments(src: string): string {
  let out = "";
  let i = 0;
  let quote: string | null = null;
  // Brace depth of each open template interpolation (`${ … }` is code again).
  const interp: number[] = [];
  while (i < src.length) {
    const c = src[i];
    if (quote) {
      out += c;
      if (c === "\\") {
        out += src[i + 1] ?? "";
        i += 2;
        continue;
      }
      if (c === quote) quote = null;
      else if (quote === "`" && c === "$" && src[i + 1] === "{") {
        out += "{";
        interp.push(0);
        quote = null;
        i += 2;
        continue;
      }
      i++;
      continue;
    }
    if (c === "/" && src[i + 1] === "/") {
      while (i < src.length && src[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      i = end < 0 ? src.length : end + 2;
      continue;
    }
    if (interp.length) {
      if (c === "{") interp[interp.length - 1]++;
      else if (c === "}") {
        if (interp[interp.length - 1] === 0) {
          interp.pop();
          quote = "`";
        } else interp[interp.length - 1]--;
      }
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    out += c;
    i++;
  }
  return out;
}

/** The text of each `name(` call, parentheses balanced (strings and templates skipped). */
function callBlocks(src: string, name: RegExp): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(name)) {
    const start = (m.index ?? 0) + m[0].length;
    // The definitions themselves are not call sites.
    if (/function\s*$/.test(src.slice(Math.max(0, (m.index ?? 0) - 12), m.index))) continue;
    let depth = 1;
    let i = start;
    let quote: string | null = null;
    while (i < src.length && depth > 0) {
      const c = src[i];
      if (quote) {
        if (c === "\\") i++;
        else if (c === quote) quote = null;
        else if (quote === "`" && c === "$" && src[i + 1] === "{") {
          // Template interpolation: count its braces, not its parentheses.
          let b = 1;
          i += 2;
          while (i < src.length && b > 0) {
            if (src[i] === "{") b++;
            else if (src[i] === "}") b--;
            i++;
          }
          continue;
        }
      } else if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "(") depth++;
      else if (c === ")") depth--;
      i++;
    }
    out.push(src.slice(start, i - 1));
  }
  return out;
}

// Helpers that turn a value into its safe fields: their arguments are fine.
const SAFE_CALL = /\b(?:callerFields|phoneFields|emailFields|last4|piiHash|callReceivedEvent)\((?:[^()]|\([^()]*\))*\)/g;

function offenders(raw: string): string[] {
  const found: string[] = [];
  const block = raw.replace(SAFE_CALL, "safe()");
  for (const m of block.matchAll(/\$\{((?:[^{}]|\{[^{}]*\})*)\}/g)) {
    if (PII_EXPR.test(m[1])) found.push(`message interpolates \${${m[1].trim()}}`);
  }
  // Object keys: `key:` or shorthand `key,` / `key }` / `key\n`, outside strings.
  const code = block
    .replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, "")
    .replace(/`[^`]*`|"[^"\n]*"|'[^'\n]*'/g, '""');
  for (const m of code.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)\s*(?::\s*([^,{}\n]*)|(?=\s*[,}\n]))/g)) {
    const key = m[1];
    const value = (m[2] ?? key).trim();
    if (PII_KEY.test(key)) found.push(`metadata key ${key}`);
    else if ((key === "to" || key === "from") && NUMBERISH.test(value)) found.push(`metadata key ${key}: ${value}`);
  }
  return found;
}

{
  // Self-test of the scanner on known shapes, so a broken regex can't pass silently.
  const bad = 'logEvent({ message: `Appel reçu de ${fromNumber} pour ${user.email}`, metadata: { fromNumber, to: cfg.ownerWhatsapp, email: me.email } })';
  const got = callBlocks(bad, /\blogEvent\(/g).flatMap(offenders);
  assert.equal(got.length, 5, `scanner self-test found ${JSON.stringify(got)}`);
  const good = 'logEvent({ message: `Plan ${from} → ${rule.to} (${durationSeconds}s)`.replace(/x/, ""), metadata: { toNumber, to: nextPlan, ...callerFields(fromNumber) } })';
  // `${from}` is a bare identifier: flagged on purpose (it is how numbers leaked).
  assert.deepEqual(callBlocks(good, /\blogEvent\(/g).flatMap(offenders), ["message interpolates ${from}"]);
}

{
  // Comments are not code (the apostrophe false positive, 09/12): an apostrophe
  // in a comment used to open a "string" that swallowed the rest of the call,
  // and a word in a comment ("the caller's email, …") read as a metadata key.
  const scanFile = (src: string) => callBlocks(stripComments(src), /\blogEvent\(/g).flatMap(offenders);
  // PROBE: the same shapes WITH a real metadata e-mail key are caught.
  const planted = [
    "logEvent({",
    "  // the caller's email, never stored here",
    "  message: \"m\",",
    "  metadata: { email: me.email },",
    "});",
  ].join("\n");
  assert.deepEqual(scanFile(planted), ["metadata key email"], "probe: a real metadata e-mail key under a comment with an apostrophe is caught");
  const plantedBlock = "logEvent({ /* it's the owner's email: kept out */ message: \"m\", metadata: { phone } });";
  assert.deepEqual(scanFile(plantedBlock), ["metadata key phone"], "probe: a block comment with an apostrophe, a real phone key caught");
  // The comment alone: no false positive.
  const clean = [
    "logEvent({",
    "  // the caller's email, never stored here",
    "  /* don't log the owner's phone: */",
    "  message: \"m\",",
    "  metadata: { callId },",
    "});",
    "const after = { email: 1 }; // outside the call: not a call site",
  ].join("\n");
  assert.deepEqual(scanFile(clean), [], "an apostrophe / a PII word in a comment is not a finding");
  // Strings that look like comments stay strings.
  assert.equal(stripComments('const u = "http://x"; // c\nconst t = `a // b`;'), 'const u = "http://x"; \nconst t = `a // b`;');
  assert.equal(stripComments("const s = 'it''s'; /* x */ y"), "const s = 'it''s';  y");
}

const scan = scanSources(["app", "lib", "auth.ts"], { ext: /\.tsx?$/ });
assertScanRead(scan, "events-no-pii", {
  minFiles: 300,
  sentinels: ["app/api/calls/end/route.ts", "auth.ts", "lib/logger.ts", "app/api/events/route.ts", "lib/campaigns/dispatch.ts"],
});
let callSites = 0;
const report: string[] = [];
for (const [file, src] of scan.text) {
  for (const block of callBlocks(stripComments(src), /\b(?:logEvent|remoteLog)\(/g)) {
    callSites++;
    for (const o of offenders(block)) report.push(`${file}: ${o}`);
  }
}
// The scan must have seen the real call sites (about 150 on 2026-11-15).
assert.ok(callSites >= 120, `only ${callSites} logEvent/remoteLog call sites found`);
assert.deepEqual(report, [], `PII at logEvent call sites:\n${report.join("\n")}`);

// ── 2. Dynamic: what is stored ──────────────────────────────────────────
{
  const n = "+15550100123";
  assert.equal(piiHash(n), piiHash("+1 555-010-0123"), "hash is format-independent");
  assert.equal(piiHash("Ana@Example.com"), piiHash("ana@example.com"));
  assert.match(piiHash(n), /^[0-9a-f]{12}$/);
  assert.equal(last4(n), "0123");
  assert.equal(maskPii(`from ${n} by ana@example.com`), "from …0123 by [email]");
  assert.deepEqual(callerFields(""), {});
  assert.deepEqual(callerFields(n), { fromHash: piiHash(n), fromLast4: "0123" });
  assert.deepEqual(emailFields("ana@example.com"), { emailHash: piiHash("ana@example.com") });
}

// Shapes of the web call sites (before this PR) and of the worker's posts.
const RAW: Array<[string, { message: string; metadata?: Record<string, unknown> }]> = [
  ["call_received", { message: "Appel reçu de +15550100123 pour owner@example.com", metadata: { fromNumber: "+15550100123", toNumber: "+15550100999", callId: "c1" } }],
  ["login_failed", { message: "Login refusé — email inconnu (ana@example.com)", metadata: { email: "ana@example.com" } }],
  ["whatsapp_sent_owner", { message: "WhatsApp envoyé au proprio whatsapp:+15550100777", metadata: { to: "whatsapp:+15550100777", sid: "SM1" } }],
  ["book_failed", { message: "Réservation refusée", metadata: { name: "Ana", phone: "+1 555 010 0123", date: "2026-11-20" } }],
  ["campaign_call_progress", { message: "Sonne — +15550100456 (3s)", metadata: { campaignId: "k", contactId: "x" } }],
  ["worker call_ended", { message: "Appel terminé · 4 entries · from=+15550100123 to=+15550100999", metadata: { fromNumber: "+15550100123", toNumber: "+15550100999" } }],
  ["worker call_started", { message: "Session démarrée — SIP +15550100999", metadata: { origin: { kind: "sip", calledNumber: "+15550100999", channel: "pstn" }, roomName: "r" } }],
  ["worker chatctx_snapshot", { message: "ChatCtx", metadata: { fromNumber: "+15550100123", toNumber: "+15550100999", callerHintBlock: "Caller +15550100123, ana@example.com", toolsRegistered: ["book_appointment"] } }],
  ["error text", { message: "Envoi échoué", metadata: { error: "Twilio 21211: invalid 'To' +15550100123" } }],
];
for (const [label, ev] of RAW) assertClean(label, eventForStorage(ev));
{
  const s = eventForStorage(RAW[0][1]);
  assert.equal(s.metadata["toNumber"], "+15550100999", "the tenant line stays: logger.ts and the Calls join read it");
  assert.equal(s.metadata["fromHash"], piiHash("+15550100123"));
  assert.equal(s.metadata["fromLast4"], "0123");
  assert.equal(s.metadata["callId"], "c1");
  assert.ok(!("fromNumber" in s.metadata));
  const started = eventForStorage(RAW[6][1]).metadata["origin"] as Record<string, unknown>;
  assert.equal(started["calledNumber"], "+15550100999", "origin.calledNumber stays (tenant resolution)");
  assert.equal(eventForStorage(RAW[3][1]).metadata["date"], "2026-11-20", "non-PII values untouched");
  assert.equal(eventForStorage({ message: "Usage 1200 in / 300 out · $0.0123" }).message, "Usage 1200 in / 300 out · $0.0123");
}

// The call_received builder used by /api/calls/end.
{
  const ev = callReceivedEvent({ fromNumber: "+15550100123", toNumber: "+15550100999", callId: "c1" });
  assertClean("callReceivedEvent", ev);
  assert.equal(ev.metadata.toNumber, "+15550100999");
  assert.equal(ev.metadata.fromLast4, "0123");
  const web = callReceivedEvent({ fromNumber: "", toNumber: "", callId: "c2" });
  assert.equal(web.metadata.toNumber, "", "web session: empty toNumber is kept (lib/calls/query.ts excludes it)");
  assert.ok(!("fromHash" in web.metadata));
}

// ── 3. Readers on the new shape ─────────────────────────────────────────
{
  // A raw room-name call id holding the caller's number is stored as its
  // sha256/16: the Calls join still ties the event to its call.
  const room = "call-_+15550100123_AbCd";
  const stored = eventForStorage({ message: "Transfer", metadata: { callId: room, roomName: room, ok: true } });
  assertClean("raw room-name callId", stored);
  assert.equal(stored.metadata["callId"], hashCallId(room));
  assert.equal(stored.metadata["roomName"], "call-_…0123_AbCd", "room name masked, prefix kept for the inbound filter");
  const e: JoinEvent = { id: "t1", userId: "u1", event: "call_transfer", createdAt: new Date("2026-11-01T10:00:00Z"), metadata: stored.metadata };
  const joined = attachEvents([{ id: "c9", userId: "u1", callId: room, createdAt: new Date("2026-11-01T10:00:05Z"), durationSeconds: 60 }], [e]);
  assert.ok(joined.get("c9")?.some((x) => x.id === "t1"), "hashed call id joins the raw-id call");
}
{
  // Calls page join: call_received is attached by callId (stamped with calls.id).
  const stored = eventForStorage(RAW[0][1]);
  const e: JoinEvent = { id: "e1", userId: "u1", event: "call_received", createdAt: new Date("2026-11-01T10:00:00Z"), metadata: stored.metadata };
  const joined = attachEvents([{ id: "c1", userId: "u1", callId: "room-1", createdAt: new Date("2026-11-01T10:00:05Z"), durationSeconds: 60 }], [e]);
  assert.ok(joined.get("c1")?.some((x) => x.id === "e1"), "call_received still joins its call");
}
{
  // Monitoring (logs-view groupEventsByCall): the SIP label is built from
  // metadata.toNumber + fromLast4 (lib/monitoring-label.ts; rendering tested
  // in monitoring-sip-label.test.ts).
  const m = eventForStorage(RAW[0][1]).metadata;
  assert.deepEqual(sipLabelFromReceived(m), { last4: "0123", to: "+1 555-010-0999" });
}

// ── 4. EVENT_PII_HASH_KEY ───────────────────────────────────────────────
// No master key from the environment, and no real admin alert from a test.
for (const v of ["SECRETS_KEY", "SECRETS_KEY_ID", "SECRETS_KEY_PREVIOUS", "SECRETS_KEY_PREVIOUS_ID"]) delete process.env[v];
setKeyProblemReporter(() => {});
const MOCK_KEY = "mock-event-pii-key-0001";
/** piiHash exactly as it was before the key existed (lib/event-pii.ts, #332). */
function legacyPiiHash(value: string): string {
  const v = value.trim();
  const norm = v.includes("@") ? v.toLowerCase() : `+${v.replace(/\D/g, "")}`;
  return createHash("sha256").update(norm, "utf8").digest("hex").slice(0, 12);
}
const HASH_INPUTS = ["+15550100123", "+1 555-010-0123", " whatsapp:+15550100777 ", "Ana@Example.com", "ana@example.com", "", "abc"];
const ROOM = "call-_+15550100123_AbCd";
/** Run fn with EVENT_PII_HASH_KEY set to v (undefined = unset), then restore. */
function withKey<T>(v: string | undefined, fn: () => T): T {
  const prev = process.env.EVENT_PII_HASH_KEY;
  if (v === undefined) delete process.env.EVENT_PII_HASH_KEY;
  else process.env.EVENT_PII_HASH_KEY = v;
  try {
    return fn();
  } finally {
    if (prev === undefined) delete process.env.EVENT_PII_HASH_KEY;
    else process.env.EVENT_PII_HASH_KEY = prev;
  }
}
for (const unset of [undefined, "", "   "]) {
  withKey(unset, () => {
    const label = JSON.stringify(unset ?? "(unset)");
    for (const x of HASH_INPUTS) assert.equal(piiHash(x), legacyPiiHash(x), `key ${label}: piiHash(${x}) = plain sha256/12`);
    assert.equal(piiHash("+15550100123"), "71e19f521d9d", `key ${label}: pinned plain sha256/12`);
    const s = eventForStorage(RAW[0][1]);
    assert.equal(s.metadata["fromHash"], legacyPiiHash("+15550100123"), `key ${label}: stored fromHash unchanged`);
  });
}
withKey(MOCK_KEY, () => {
  // Vectors: printf '%s' '+15550100123' | openssl dgst -sha256 -hmac 'mock-event-pii-key-0001'
  assert.equal(piiHash("+15550100123"), "08d64b82c376", "key set: HMAC-SHA256/12 of the phone");
  assert.equal(piiHash("+1 555-010-0123"), "08d64b82c376", "key set: still format-independent");
  assert.equal(piiHash("Ana@Example.com"), "b9a26916b14e", "key set: HMAC-SHA256/12 of the email");
  for (const x of HASH_INPUTS) {
    assert.notEqual(piiHash(x), legacyPiiHash(x), `key set: piiHash(${x}) differs from plain sha256`);
    assert.match(piiHash(x), /^[0-9a-f]{12}$/, "key set: same 12-hex format");
  }
});
for (const k of [undefined, MOCK_KEY]) {
  withKey(k, () => {
    // The call-id hash is the Calls join key (lib/calls/core.ts hashCallId,
    // lib/calls/query.ts SQL, the worker): plain sha256/16 whatever the key.
    const stored = eventForStorage({ message: "Transfer", metadata: { callId: ROOM } });
    const plain16 = createHash("sha256").update(ROOM, "utf8").digest("hex").slice(0, 16);
    assert.equal(stored.metadata["callId"], plain16, `key ${k ? "set" : "unset"}: callId stays plain sha256/16`);
    assert.equal(stored.metadata["callId"], hashCallId(ROOM), `key ${k ? "set" : "unset"}: callId = hashCallId`);
    // Pinned: printf '%s' 'call-_+15550100123_AbCd' | openssl dgst -sha256 (first 16 hex).
    assert.equal(stored.metadata["callId"], "8f9bfdcf580445df", `key ${k ? "set" : "unset"}: pinned call-id hash`);
  });
}

// ── 5. SECRETS_KEY (HKDF-derived key, no override) ──────────────────────
// Mock master key: 32 bytes of 0x33, never a real one.
const MOCK_MASTER = Buffer.alloc(32, 0x33);
const MASTER_ENV = { SECRETS_KEY: MOCK_MASTER.toString("base64"), SECRETS_KEY_ID: "mock" };
const DERIVED = Buffer.from(hkdfSync("sha256", MOCK_MASTER, Buffer.alloc(0), "event-pii-hash", 32));
const hkdfHash = (norm: string) => createHmac("sha256", DERIVED).update(norm, "utf8").digest("hex").slice(0, 12);
function withMaster<T>(fn: () => T): T {
  Object.assign(process.env, MASTER_ENV);
  try {
    return fn();
  } finally {
    for (const k of Object.keys(MASTER_ENV)) delete process.env[k];
  }
}
withMaster(() => {
  withKey(undefined, () => {
    assert.equal(piiHash("+15550100123"), hkdfHash("+15550100123"), "master key: HMAC under HKDF(SECRETS_KEY)");
    assert.equal(piiHash("Ana@Example.com"), hkdfHash("ana@example.com"), "master key: email normalised");
    for (const x of HASH_INPUTS) assert.notEqual(piiHash(x), legacyPiiHash(x), `master key: piiHash(${x}) differs from plain`);
    const stored = eventForStorage({ message: "Transfer", metadata: { callId: ROOM } });
    assert.equal(stored.metadata["callId"], "8f9bfdcf580445df", "master key: callId stays plain sha256/16");
  });
  // The override still wins over the derived key.
  withKey(MOCK_KEY, () => assert.equal(piiHash("+15550100123"), "08d64b82c376", "override beats the derived key"));
});

// The real logEvent(): no DATABASE_URL → insert fails (caught); the stdout
// mirror prints exactly what would be stored.
async function realLogEvent(key: string | undefined, master = false) {
  delete process.env.DATABASE_URL;
  if (master) Object.assign(process.env, MASTER_ENV);
  if (key === undefined) delete process.env.EVENT_PII_HASH_KEY;
  else process.env.EVENT_PII_HASH_KEY = key;
  const { logEvent } = await import("../../lib/logger");
  const printed: unknown[][] = [];
  const orig = { log: console.log, warn: console.warn, error: console.error };
  console.log = (...a: unknown[]) => void printed.push(a);
  console.warn = (...a: unknown[]) => void printed.push(a);
  const errors: unknown[][] = [];
  console.error = (...a: unknown[]) => void errors.push(a);
  try {
    for (const [label, ev] of RAW) {
      await logEvent({ source: "agent", event: label.replace(/\W/g, "_"), userId: "u1", level: "warn", ...ev });
    }
  } finally {
    Object.assign(console, orig);
    delete process.env.EVENT_PII_HASH_KEY;
    for (const k of Object.keys(MASTER_ENV)) delete process.env[k];
  }
  assert.equal(printed.length, RAW.length);
  // The key never reaches a stored row or any log line (stdout or stderr).
  const all = JSON.stringify([printed, errors.map((a) => a.map(String))]);
  assert.ok(!all.includes(MOCK_KEY), "EVENT_PII_HASH_KEY appears in a logged event or log line");
  for (const m of [MASTER_ENV.SECRETS_KEY, MOCK_MASTER.toString("hex"), DERIVED.toString("hex"), DERIVED.toString("base64")]) {
    assert.ok(!all.includes(m), "key material appears in a logged event or log line");
  }
  if (master && !key) {
    const caller = printed.find(([, , m]) => (m as Record<string, unknown>)?.["fromHash"]);
    assert.equal((caller?.[2] as Record<string, unknown>)["fromHash"], hkdfHash("+15550100123"), "logEvent stores the derived-key hash");
  }
  if (key) {
    const caller = printed.find(([, , m]) => (m as Record<string, unknown>)?.["fromHash"]);
    assert.equal((caller?.[2] as Record<string, unknown>)["fromHash"], "08d64b82c376", "logEvent stores the keyed hash");
  }
  for (const [i, [, message, metadata]] of printed.entries()) {
    assertClean(`logEvent ${RAW[i][0]}`, { message: String(message), metadata });
  }
}

realLogEvent(undefined)
  .then(() => realLogEvent(MOCK_KEY))
  .then(() => realLogEvent(undefined, true))
  .then(
  () => console.log(`events-no-pii: ${callSites} call sites scanned in ${scan.files.length} files, ${RAW.length} shapes stored clean (no key, override, derived key)`),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
