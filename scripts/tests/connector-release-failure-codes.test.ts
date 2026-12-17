// connector_number_release_failed stores a CLOSED code, never the provider's
// text (lib/connectors/release-failure.ts).
//
// The REAL release paths (lib/connectors/number-claims.ts releaseClaim and
// retryFailedRelease), the REAL lib/logger.ts and the REAL Twilio release
// (lib/twilio-numbers.ts releaseNumber, answered by an in-memory fake fetch)
// run; only the database is a recording double
// (fixtures/connector-release/mock-db.ts, mapped on "@/lib/db" by a module
// hook registered BEFORE anything imports it), and the provider / alert deps
// are swapped. Outbound HTTP / fetch are blocked first: a network attempt
// fails the test.
//   1. Each failure shape (Twilio 403, LiveKit Twirp 429 / 404, a socket
//      reset, a plain error) throws a planted text; the row stores its code
//      (permission / rate_limited / not_found / network / provider_error),
//      no `error` key, and the planted text is in no row. Presence control:
//      the planted text IS in every thrown error.
//   2. The classifier reads structure only: a message that names a status
//      ("404", "rate limit") is still provider_error.
//   3. Static: the release events of number-claims.ts reference no raw error
//      (`e.message`, `String(e)`, `error: e`), planted sources as controls.
// Mock data only (+1555, example.test). No DB, no network.
// Run with:  npx tsx scripts/tests/connector-release-failure-codes.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import * as nodeModule from "node:module";

// ── Network blocked before any driver / module is imported ────────────────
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
/** The in-memory Twilio answer for the next DELETE (never the network); null = blocked. */
let twilioAnswer: { status: number; body: string } | null = null;
globalThis.fetch = (async (input: unknown, init?: { method?: string }) => {
  const url = String(input);
  if (twilioAnswer && init?.method === "DELETE" && url.startsWith("https://api.twilio.com/") && url.includes("/IncomingPhoneNumbers/")) {
    const a = twilioAnswer;
    twilioAnswer = null;
    return new Response(a.body, { status: a.status });
  }
  outbound.push(`fetch:${url}`);
  throw new Error(`outbound fetch blocked in test: ${url}`);
}) as typeof fetch;

// registerHooks (Node >= 22.15) is missing from the repo's @types/node.
type ResolveHook = (specifier: string, context: unknown, next: (specifier: string, context: unknown) => unknown) => unknown;
const { registerHooks } = nodeModule as unknown as { registerHooks: (hooks: { resolve: ResolveHook }) => void };
const MOCK_DB = new URL("./fixtures/connector-release/mock-db.ts", import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    return specifier === "@/lib/db" ? { url: MOCK_DB, shortCircuit: true } : next(specifier, context);
  },
});

const env = process.env as Record<string, string | undefined>;
for (const k of Object.keys(env)) if (/^DATABASE_URL$|^EVENT_PII_HASH_KEY$|^SECRETS_KEY$|^RESEND_API_KEY$|^LIVEKIT_/.test(k)) delete env[k];
env.TWILIO_ACCOUNT_SID = "ACmock0000000000000000000000000000";
env.TWILIO_AUTH_TOKEN = "mock-token";
env.NODE_ENV = "test";

const PLANTED = "planted-error-text-4411 for +15555550123 at mock.client@example.test";
const USER = "00000000-0000-4000-8000-0000000000d1";
const claim = (status: string, n: number) => ({
  id: `00000000-0000-4000-8000-0000000004${String(n).padStart(2, "0")}`,
  userId: USER,
  site: "reception",
  idempotencyKey: "key-1",
  e164: "+15555550100",
  countryCode: "US",
  provider: "twilio",
  twilioSid: "PNmock0000000000000000000000000001",
  phoneNumberId: null,
  status,
  connectorId: "00000000-0000-4000-8000-0000000000e1",
  releaseAttempts: 0,
  releasedAt: null,
});

async function main() {
  const { writtenRows, setClaim } = (await import(MOCK_DB)) as typeof import("./fixtures/connector-release/mock-db");
  const claims = await import("../../lib/connectors/number-claims");
  const { releaseNumber } = await import("../../lib/twilio-numbers");
  const { TwirpError } = await import("livekit-server-sdk");
  const { classifyReleaseFailure } = await import("../../lib/connectors/release-failure");
  const { stripComments, codeOnly, topEntries } = await import("./helpers/caller-event-scan");

  const alerts: string[] = [];
  claims.numberClaimDeps.alert = (async (a: { key: string }) => {
    alerts.push(a.key);
    return { delivered: true };
  }) as never;

  const thrown: unknown[] = [];
  type Step = () => Promise<void>;
  const provider = (release: Step, removeFromTrunk: Step) =>
    ({
      release: async () => {
        try {
          await release();
        } catch (e) {
          thrown.push(e);
          throw e;
        }
      },
      removeFromTrunk: async () => {
        try {
          await removeFromTrunk();
        } catch (e) {
          thrown.push(e);
          throw e;
        }
      },
    }) as never;
  const ok: Step = async () => {};

  let checks = 0;
  const cases: { label: string; status: "releasing" | "failed"; release: Step; trunk: Step; outcome: string }[] = [
    {
      label: "Twilio 403 (real releaseNumber, fake answer)",
      status: "releasing",
      release: async () => {
        twilioAnswer = { status: 403, body: JSON.stringify({ code: 20003, message: PLANTED }) };
        await releaseNumber("PNmock0000000000000000000000000001");
      },
      trunk: ok,
      outcome: "permission",
    },
    {
      label: "LiveKit Twirp 429",
      status: "releasing",
      release: ok,
      trunk: async () => {
        throw new TwirpError("Too Many Requests", PLANTED, 429, "resource_exhausted");
      },
      outcome: "rate_limited",
    },
    {
      label: "socket reset (retry)",
      status: "failed",
      release: async () => {
        throw Object.assign(new TypeError(PLANTED), { cause: { code: "ECONNRESET" } });
      },
      trunk: ok,
      outcome: "network",
    },
    {
      label: "LiveKit Twirp 404 (retry)",
      status: "failed",
      release: ok,
      trunk: async () => {
        throw new TwirpError("Not Found", PLANTED, 404, "not_found");
      },
      outcome: "not_found",
    },
    {
      label: "plain error",
      status: "releasing",
      release: async () => {
        throw new Error(PLANTED);
      },
      trunk: ok,
      outcome: "provider_error",
    },
  ];
  let n = 0;
  for (const c of cases) {
    const row0 = claim(c.status, ++n);
    setClaim(row0);
    writtenRows().length = 0;
    thrown.length = 0;
    claims.numberClaimDeps.provider = (async () => provider(c.release, c.trunk)) as never;
    const result = c.status === "releasing" ? await claims.releaseClaim(row0.id) : await claims.retryFailedRelease(row0.id);
    assert.equal(result, "failed", `${c.label}: the release failed`);
    // Presence control: the planted text IS in the thrown error.
    assert.equal(thrown.length, 1, `${c.label}: one provider error thrown`);
    const t = thrown[0] as Error;
    assert.ok(t.message.includes("planted-error-text-4411"), `presence (${c.label}): the planted text is in the thrown error`);
    const rows = writtenRows().map((w) => w.row);
    const failed = rows.filter((r) => r.event === "connector_number_release_failed");
    assert.equal(failed.length, 1, `${c.label}: one connector_number_release_failed row (rows: ${rows.map((r) => r.event).join(", ")})`);
    const meta = failed[0].metadata as Record<string, unknown>;
    assert.equal(meta.outcome, c.outcome, `${c.label}: metadata.outcome = the closed code`);
    assert.equal("error" in meta, false, `${c.label}: no error key in metadata`);
    assert.equal(meta.claimId, row0.id, `${c.label}: the claim id kept`);
    assert.ok(!String(failed[0].message).includes("planted"), `${c.label}: no provider text in the message`);
    assert.equal(failed[0].userId, USER, `${c.label}: on the account`);
    for (const r of rows) assert.ok(!JSON.stringify(r).includes("planted-error-text-4411"), `${c.label}: the planted text is in no row (${r.event})`);
    checks++;
  }
  assert.equal(alerts.length, cases.length, "one admin alert per failed release (the path ran to its end)");

  // ── 2. Structure only: a message naming a status is not read ──
  for (const text of ["Twilio release 404: not found", "429 rate limit exceeded", "ECONNRESET", "permission_denied 403"]) {
    assert.equal(classifyReleaseFailure(new Error(text)), "provider_error", `the message is never read: "${text}"`);
  }
  assert.equal(classifyReleaseFailure(Object.assign(new Error("x"), { status: 401 })), "permission");
  assert.equal(classifyReleaseFailure(Object.assign(new Error("x"), { name: "TimeoutError" })), "network");
  assert.equal(classifyReleaseFailure(new TwirpError("Unavailable", "x", 503, "unavailable")), "network");
  assert.equal(classifyReleaseFailure(Object.assign(new Error("x"), { status: 500 })), "provider_error");
  assert.equal(classifyReleaseFailure("a string"), "provider_error");
  assert.equal(classifyReleaseFailure(null), "provider_error");
  checks++;

  // ── 3. Static: the release events reference no raw error ──
  {
    const RAW_ERROR = /\b(err|error|e|ex)\s*\)?\s*\.message\b|String\(\s*(err|error|e|ex)\s*\)|(?<![\w$.])error\s*:\s*(err|error|e|ex)(?![\w$])|(?<![\w$.])(msg|errMsg|errorMessage)(?![\w$])/;
    const releaseEvents = (source: string) => {
      const src = stripComments(source);
      const code = codeOnly(src);
      const out: { line: number; text: string }[] = [];
      for (const m of src.matchAll(/event:\s*"connector_number_release_failed"/g)) {
        let depth = 0;
        let open = -1;
        for (let i = m.index ?? 0; i >= 0; i--) {
          const ch = code[i];
          if (ch === "}") depth++;
          else if (ch === "{") {
            if (depth === 0) { open = i; break; }
            depth--;
          }
        }
        let close = open;
        for (let d = 0; close < code.length; close++) {
          if (code[close] === "{") d++;
          else if (code[close] === "}" && --d === 0) break;
        }
        const text = code.slice(open, close + 1);
        assert.ok(topEntries(text).some((e) => /^metadata\s*:/.test(e)), "the scan read the event object");
        out.push({ line: src.slice(0, open).split("\n").length, text });
      }
      return out;
    };
    const objs = releaseEvents(readFileSync(new URL("../../lib/connectors/number-claims.ts", import.meta.url), "utf8"));
    assert.equal(objs.length, 2, "both release-failure events of number-claims.ts read");
    for (const o of objs) assert.equal(RAW_ERROR.exec(o.text)?.[0], undefined, `number-claims.ts:${o.line}: the event stores raw error text`);
    for (const bad of ["error: (e instanceof Error ? e.message : String(e)).slice(0, 200)", "error: e", "detail: String(e)", "message: `x ${msg}`"]) {
      const planted = releaseEvents(`await logEvent({ source: "web", event: "connector_number_release_failed", message: "m", metadata: { claimId: 1, ${bad} } });`);
      assert.ok(planted.length === 1 && RAW_ERROR.test(planted[0].text), `presence: the static guard flags \`${bad}\``);
    }
    checks++;
  }

  assert.deepEqual(outbound, [], `no network attempt: ${outbound.join(", ")}`);
  console.log(`ok: ${checks} release-failure checks (the code stored, the provider's text in no row; structure only; static guard)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
