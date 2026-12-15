// The vox sample agent (task C): lib/sample-agent.ts (the script) and
// lib/sample-agent-handler.ts (POST /api/public/sample-agent):
//   1. the script: every topic in fr / en / he, matched by keywords in any of
//      the three languages; an empty question (the call's opening turn) → the
//      greeting; anything else → the polite « no information » answer;
//   2. the content rules: no brand name, no phone number, every answer short
//      and non-empty, the same topics in each language;
//   3. the contract: `question` (else `caller_said`), `language` fr / en / he
//      (else fr) → 200 { answer } and nothing else; 400 / 413 / 429 with fixed
//      codes; the per-IP limit FAILS OPEN (a limiter outage still answers,
//      with one log call); the signature header changes nothing;
//   3b. the limit's key (#724): the VERIFIED worker (x-tamara-sample-secret =
//      SAMPLE_AGENT_SECRET) naming a connector → one count per connector in
//      its own bucket; anonymous, a wrong / forged secret, a valid
//      INTERNAL_SECRET (the master secret unlocks nothing here), an unset
//      server secret, or a malformed connector id → per IP as before;
//   4. the live constant: VOX_SAMPLE_AGENT_LIVE ⇒ the route file exists, and
//      SAMPLE_AGENT_URL's path IS that route.
// Mock data only; no database, no network.
// Run with:  npx tsx scripts/tests/sample-agent.test.ts
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";

import { VOX_SAMPLE_AGENT_LIVE } from "../../components/vox/sample-agent";
import { handleSampleAgent, sampleAgentLimit, type SampleAgentDeps } from "../../lib/sample-agent-handler";
import { RECEPTION_PUBLIC_ORIGIN } from "../../lib/site-url";
import {
  SAMPLE_AGENT_CONNECTOR_HEADER,
  SAMPLE_AGENT_CONNECTOR_LIMIT,
  SAMPLE_AGENT_LANGUAGES,
  SAMPLE_AGENT_LIMIT,
  SAMPLE_AGENT_MAX_BODY_BYTES,
  SAMPLE_AGENT_SECRET_HEADER,
  SAMPLE_AGENT_URL,
  SAMPLE_SCRIPT,
  parseSampleAgentBody,
  sampleAnswer,
  sampleLanguage,
  sampleTopic,
} from "../../lib/sample-agent";

const ROOT = path.resolve(__dirname, "../..");

// ── 1. The script ─────────────────────────────────────────────────────────
const QUESTIONS: Array<[string, ReturnType<typeof sampleTopic>]> = [
  ["", "greeting"],
  ["   ", "greeting"],
  ["Quels sont vos horaires ?", "hours"],
  ["Vous êtes ouverts le samedi ?", "hours"],
  ["What are your opening hours?", "hours"],
  ["מתי אתם פתוחים?", "hours"],
  ["Combien coûte une coupe ?", "prices"],
  ["How much is a haircut?", "prices"],
  ["כמה עולה תספורת?", "prices"],
  ["Quelle est votre adresse ?", "address"],
  ["Where are you located?", "address"],
  ["איפה המספרה?", "address"],
  ["Je voudrais prendre rendez-vous", "booking"],
  ["Can I book an appointment on Thursday?", "booking"],
  ["אפשר לקבוע תור?", "booking"],
  ["Vous vendez des voitures ?", "unknown"],
  ["Do you sell cars?", "unknown"],
];
for (const [q, want] of QUESTIONS) assert.equal(sampleTopic(q), want, JSON.stringify(q));
for (const l of SAMPLE_AGENT_LANGUAGES) {
  assert.equal(sampleAnswer("", l), SAMPLE_SCRIPT[l].greeting, `${l}: the opening turn gets the greeting`);
  assert.equal(sampleAnswer("Do you sell cars?", l), SAMPLE_SCRIPT[l].unknown, `${l}: no match → the « no information » answer`);
  assert.equal(sampleAnswer("price", l), SAMPLE_SCRIPT[l].prices, `${l}: a keyword in another language still matches`);
}
assert.equal(sampleLanguage("he"), "he");
assert.equal(sampleLanguage("en"), "en");
for (const bad of ["fr", "de", "", null, undefined, 1, "HE"]) assert.equal(sampleLanguage(bad), "fr", `${String(bad)} → fr`);
console.log("ok: the script — every topic in fr / en / he, the opening greeting, the « no information » default");

// ── 2. Content rules ──────────────────────────────────────────────────────
const topics = Object.keys(SAMPLE_SCRIPT.fr).sort();
for (const l of SAMPLE_AGENT_LANGUAGES) {
  assert.deepEqual(Object.keys(SAMPLE_SCRIPT[l]).sort(), topics, `${l}: the same topics`);
  for (const [topic, text] of Object.entries(SAMPLE_SCRIPT[l])) {
    assert.ok(text.trim().length > 0 && text.length <= 200, `${l}.${topic}: non-empty, short`);
    assert.doesNotMatch(text, /tamara|תמרה|aitamara/i, `${l}.${topic}: no brand name (a fictional business)`);
    assert.doesNotMatch(text, /\+?\d[\d\s-]{7,}\d/, `${l}.${topic}: no phone-number-like digits`);
  }
}
assert.match(SAMPLE_SCRIPT.fr.booking, /Ceci est un agent d'exemple : aucun rendez-vous n'est enregistré\./, "the booking answer says nothing is recorded (verbatim)");
// An obviously generic name and a fictional address, per language (never a real business).
assert.match(SAMPLE_SCRIPT.fr.greeting, /^Salon Exemple\b/);
assert.match(SAMPLE_SCRIPT.en.greeting, /^Example Salon\b/);
assert.match(SAMPLE_SCRIPT.he.greeting, /^מספרת דוגמה/);
assert.match(SAMPLE_SCRIPT.fr.address, /1 rue de l'Exemple/);
assert.match(SAMPLE_SCRIPT.en.address, /1 Example Street/);
assert.match(SAMPLE_SCRIPT.he.address, /רחוב הדוגמה 1/);
console.log("ok: content — same topics per language, short, no brand, no phone number");

// ── 3. The contract ───────────────────────────────────────────────────────
type Call = { bucket: string; accountId: string };
function deps(over: Partial<SampleAgentDeps> = {}) {
  const calls: Call[] = [];
  let down = 0;
  const d: SampleAgentDeps = {
    consume: async (a) => {
      calls.push({ bucket: a.bucket, accountId: a.accountId });
      return { ok: true };
    },
    ipKey: () => "mock-ip-key",
    onLimiterDown: () => {
      down++;
    },
    sampleSecret: undefined,
    safeEqual: (a, b) => a === b,
    ...over,
  };
  return { d, calls, downs: () => down };
}
const post = (body: string, headers: Record<string, string> = {}) =>
  new Request("https://example.test/api/public/sample-agent", { method: "POST", headers: { "content-type": "application/json", ...headers }, body });
const turn = (o: Record<string, unknown>) =>
  JSON.stringify({ call_id: "0123456789abcdef", turn_id: 1, history: [], ...o });

async function main() {
  {
    const { d, calls } = deps();
    const r = await handleSampleAgent(post(turn({ question: "Quels sont vos horaires ?", language: "fr" }), { "x-tamara-signature": "sha256=mock" }), d);
    assert.equal(r.status, 200);
    const body = (await r.json()) as Record<string, unknown>;
    assert.deepEqual(Object.keys(body), ["answer"], "the body is { answer } only");
    assert.equal(body.answer, SAMPLE_SCRIPT.fr.hours);
    assert.deepEqual(calls, [{ bucket: SAMPLE_AGENT_LIMIT.bucket, accountId: "mock-ip-key" }], "one per-IP count, keyed by the hashed IP");
    // The signature header changes nothing (accepted, ignored).
    const r2 = await handleSampleAgent(post(turn({ question: "Quels sont vos horaires ?", language: "fr" })), d);
    assert.deepEqual(await r2.json(), body);
  }
  {
    const { d } = deps();
    for (const [o, want] of [
      [{ question: "", language: "he" }, SAMPLE_SCRIPT.he.greeting],
      [{ question: "How much is a haircut?", language: "en" }, SAMPLE_SCRIPT.en.prices],
      [{ caller_said: "איפה המספרה?", language: "he" }, SAMPLE_SCRIPT.he.address],
      [{ question: "Où se trouve le salon ?", language: "de" }, SAMPLE_SCRIPT.fr.address],
      [{ language: "en" }, SAMPLE_SCRIPT.en.greeting],
    ] as const) {
      const r = await handleSampleAgent(post(turn(o)), d);
      assert.equal(r.status, 200, JSON.stringify(o));
      assert.deepEqual(await r.json(), { answer: want }, JSON.stringify(o));
    }
  }
  {
    const { d } = deps();
    for (const bad of ["not json", "[]", "null", '"text"']) {
      const r = await handleSampleAgent(post(bad), d);
      assert.equal(r.status, 400, bad);
      assert.deepEqual(await r.json(), { error: "invalid_body" });
    }
    const big = turn({ question: "x".repeat(SAMPLE_AGENT_MAX_BODY_BYTES) });
    const r = await handleSampleAgent(post(big), d);
    assert.equal(r.status, 413, "over the cap");
    assert.deepEqual(await r.json(), { error: "body_too_large" });
    const declared = await handleSampleAgent(post("{}", { "content-length": String(SAMPLE_AGENT_MAX_BODY_BYTES + 1) }), d);
    assert.equal(declared.status, 413, "a declared length over the cap");
    // Just under the cap is answered.
    const fits = turn({ question: "a" });
    assert.equal((await handleSampleAgent(post(fits), d)).status, 200);
  }
  {
    const { d } = deps({ consume: async () => ({ ok: false, scope: "account", retryAfterSec: 42 }) });
    const r = await handleSampleAgent(post(turn({ question: "hours" })), d);
    assert.equal(r.status, 429);
    assert.equal(r.headers.get("retry-after"), "42");
    assert.deepEqual(await r.json(), { error: "rate_limited" });
  }
  {
    const { d, downs } = deps({ consume: async () => { throw new Error("mock limiter down"); } });
    const r = await handleSampleAgent(post(turn({ question: "hours", language: "en" })), d);
    assert.equal(r.status, 200, "the limiter down: still answered (fail-open: a live call's turn)");
    assert.deepEqual(await r.json(), { answer: SAMPLE_SCRIPT.en.hours });
    assert.equal(downs(), 1, "one log call");
  }
  assert.equal(parseSampleAgentBody({ question: "q".repeat(900) })!.question.length, 500, "the question is capped");
  console.log("ok: the contract — { answer } only, fr / en / he, 400 / 413 / 429 fixed codes, fail-open limiter, signature ignored");

  // ── 3b. The limit's key (#724) ──────────────────────────────────────────
  {
    // The repo's constant-time helper, as the route injects it.
    delete process.env.DATABASE_URL;
    const { safeEqual } = await import("../../lib/api/auth-guards");
    const SECRET = "mock-sample-secret-0";
    const INTERNAL = "mock-internal-secret";
    // The server DOES hold an INTERNAL_SECRET for the whole section, so a
    // route that accepted it would be caught below.
    process.env.INTERNAL_SECRET = INTERNAL;
    const A = "00000000-0000-4000-8000-00000000000a";
    const B = "00000000-0000-4000-8000-00000000000b";
    // An in-memory limiter with the real numbers' shape but a tiny perAccount,
    // keyed by bucket + accountId, so exhaustion is observable.
    const PER = 3;
    const counts = new Map<string, number>();
    const seen: Call[] = [];
    const limited = (ip: string) =>
      deps({
        sampleSecret: SECRET,
        safeEqual,
        ipKey: () => `ip:${ip}`,
        consume: async (a) => {
          seen.push({ bucket: a.bucket, accountId: a.accountId });
          const k = `${a.bucket}|${a.accountId}`;
          const n = (counts.get(k) ?? 0) + 1;
          if (n > PER) return { ok: false, scope: "account", retryAfterSec: 30 };
          counts.set(k, n);
          return { ok: true };
        },
      }).d;
    const ask = (d: SampleAgentDeps, h: Record<string, string>) => handleSampleAgent(post(turn({ question: "hours" }), h), d);
    const worker = (connector: string, secret = SECRET) => ({ [SAMPLE_AGENT_SECRET_HEADER]: secret, [SAMPLE_AGENT_CONNECTOR_HEADER]: connector });

    // Verified worker, connectors A and B, all from the worker's ONE IP.
    const w = limited("worker-egress");
    for (let i = 0; i < PER; i++) assert.equal((await ask(w, worker(A))).status, 200, `A turn ${i + 1}`);
    assert.equal((await ask(w, worker(A))).status, 429, "A exhausted");
    assert.equal((await ask(w, worker(B))).status, 200, "B still allowed: its own bucket, same IP");
    assert.deepEqual(seen.at(-1), { bucket: SAMPLE_AGENT_CONNECTOR_LIMIT.bucket, accountId: `connector:${B}` }, "keyed by the connector, in the connector bucket");
    assert.equal((await ask(w, worker(B.toUpperCase()))).status, 200, "the id is normalised (case)");
    assert.deepEqual(seen.at(-1), { bucket: SAMPLE_AGENT_CONNECTOR_LIMIT.bucket, accountId: `connector:${B}` });
    // Presence control: the worker's own IP bucket was never touched by those turns.
    assert.equal(counts.get(`${SAMPLE_AGENT_LIMIT.bucket}|ip:worker-egress`), undefined, "no per-IP count for verified turns");

    // Anonymous: per IP, as before; exhausting it does not touch connector buckets.
    seen.length = 0;
    const anon = limited("client-1");
    for (let i = 0; i < PER; i++) assert.equal((await ask(anon, {})).status, 200, `anonymous turn ${i + 1}`);
    assert.equal((await ask(anon, {})).status, 429, "anonymous: limited per IP");
    assert.ok(seen.every((c) => c.bucket === SAMPLE_AGENT_LIMIT.bucket && c.accountId === "ip:client-1"), "anonymous → the per-IP bucket, the IP key");

    // Forged: a wrong secret (same length, other length, none, empty) and a
    // FRESH connector id on every request (the escape attempt) → per IP,
    // limited like anonymous.
    let fresh = 0;
    const freshId = () => `00000000-0000-4000-8000-${String(++fresh).padStart(12, "0")}`;
    for (const [label, h] of [
      ["wrong secret", () => worker(freshId(), "mock-sample-secret-X")],
      ["short secret", () => worker(freshId(), "x")],
      ["no secret", () => ({ [SAMPLE_AGENT_CONNECTOR_HEADER]: freshId() })],
      ["empty secret", () => worker(freshId(), "")],
      // The master secret does NOT unlock this: a valid INTERNAL_SECRET in
      // x-internal-secret, no sample secret (and a server holding the same
      // value as its INTERNAL_SECRET is irrelevant: this route never reads it).
      ["valid internal secret only", () => ({ "x-internal-secret": INTERNAL, [SAMPLE_AGENT_CONNECTOR_HEADER]: freshId() })],
      ["internal secret's value in the sample header", () => worker(freshId(), INTERNAL)],
    ] as const) {
      seen.length = 0;
      const forged = limited(`forger-${label}`);
      for (let i = 0; i < PER; i++) assert.equal((await ask(forged, h())).status, 200, `${label}: turn ${i + 1}`);
      assert.equal((await ask(forged, h())).status, 429, `${label}: inventing connector ids does not escape the IP limit`);
      assert.ok(seen.every((c) => c.bucket === SAMPLE_AGENT_LIMIT.bucket && c.accountId === `ip:forger-${label}`), `${label}: per IP`);
    }

    // The server has no SAMPLE_AGENT_SECRET (unset / empty): nobody is the
    // worker, whatever the headers (an empty one, the internal secret).
    for (const secret of [undefined, ""]) {
      for (const h of [worker(A, ""), worker(A, SECRET), { "x-internal-secret": INTERNAL, [SAMPLE_AGENT_CONNECTOR_HEADER]: A }]) {
        const r = sampleAgentLimit(new Headers(h), { ipKey: () => "ip:x", sampleSecret: secret, safeEqual });
        assert.deepEqual(r, { rule: SAMPLE_AGENT_LIMIT, accountId: "ip:x" }, `SAMPLE_AGENT_SECRET ${JSON.stringify(secret)} → per IP`);
      }
    }
    delete process.env.INTERNAL_SECRET;
    // Verified, but no / malformed connector id → per IP (today's rule).
    for (const bad of [undefined, "", "not-a-uuid", `${A}x`, "connector:" + A]) {
      const h = new Headers({ [SAMPLE_AGENT_SECRET_HEADER]: SECRET, ...(bad === undefined ? {} : { [SAMPLE_AGENT_CONNECTOR_HEADER]: bad }) });
      assert.deepEqual(sampleAgentLimit(h, { ipKey: () => "ip:w", sampleSecret: SECRET, safeEqual }), { rule: SAMPLE_AGENT_LIMIT, accountId: "ip:w" }, `verified + ${JSON.stringify(bad)} → per IP`);
    }
    // Same numbers, separate bucket.
    assert.notEqual(SAMPLE_AGENT_CONNECTOR_LIMIT.bucket, SAMPLE_AGENT_LIMIT.bucket);
    for (const k of ["windowMs", "perAccount", "global"] as const) assert.equal(SAMPLE_AGENT_CONNECTOR_LIMIT[k], SAMPLE_AGENT_LIMIT[k], `${k}: the same number`);
  }
  console.log("ok: the limit's key — verified worker per connector (A exhausted, B allowed); anonymous and forged per IP");

  // ── 4. The live constant and the route ──────────────────────────────────
  const route = path.join(ROOT, "app/api/public/sample-agent/route.ts");
  assert.equal(new URL(SAMPLE_AGENT_URL).pathname, "/api/public/sample-agent", "the URL's path is the route's");
  assert.equal(new URL(SAMPLE_AGENT_URL).protocol, "https:");
  // The literal stays the app's public origin (lib/site-url.ts), never a drifting copy.
  assert.equal(new URL(SAMPLE_AGENT_URL).origin, RECEPTION_PUBLIC_ORIGIN, "the sample's origin = RECEPTION_PUBLIC_ORIGIN");
  if (VOX_SAMPLE_AGENT_LIVE) assert.ok(existsSync(route), "the sample is LIVE in the UI ⇒ its route exists");
  assert.ok(existsSync(route), "the route ships");
  assert.equal(existsSync(path.join(ROOT, "app/api/v1/demo-agent/route.ts")), false, "the old demo-agent route is gone");
  console.log(`ok: the route exists; VOX_SAMPLE_AGENT_LIVE = ${VOX_SAMPLE_AGENT_LIVE}`);

  // ── 5. The route's secret source (#724) ─────────────────────────────────
  // The route injects SAMPLE_AGENT_SECRET (presence) and nothing on the path
  // names the INTERNAL_SECRET (absence; the sensor is the same regex, which
  // matches the internal-secret test's source as its control).
  const { readFileSync } = await import("node:fs");
  const routeSrc = readFileSync(route, "utf8");
  const handlerSrc = readFileSync(path.join(ROOT, "lib/sample-agent-handler.ts"), "utf8");
  assert.match(routeSrc, /sampleSecret:\s*process\.env\.SAMPLE_AGENT_SECRET\b/, "the route injects SAMPLE_AGENT_SECRET");
  const MASTER = /process\.env\.INTERNAL_SECRET|["']x-internal-secret["']/;
  assert.match(readFileSync(path.join(ROOT, "lib/api/auth-guards.ts"), "utf8"), MASTER, "control: the sensor sees the master secret where it is read");
  for (const [name, src] of [["route", routeSrc], ["handler", handlerSrc]] as const) assert.doesNotMatch(src, MASTER, `${name}: never the INTERNAL_SECRET`);
  console.log("ok: the route reads SAMPLE_AGENT_SECRET only, never the INTERNAL_SECRET");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
