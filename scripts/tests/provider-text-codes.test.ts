// Supplier error text → CLOSED codes, everywhere it was stored or logged
// (lib/provider-failure-events.ts, lib/email-failure.ts,
// lib/connectors/release-failure.ts errorClassName).
//
// A planted supplier text naming « Twilio » / « Resend », a URL and a +1555
// number is thrown / returned by the fakes; it must be in NO stored row (after
// lib/event-pii.ts eventForStorage, what lib/logger.ts stores), in no
// calls.whatsapp_error value, and in no console line; the closed code must be
// there. Presence controls: the planted text IS in what the fakes produced.
// Outbound HTTP / fetch are blocked before anything is imported, and
// "@/lib/db" is a recording double (fixtures/connector-release/mock-db.ts,
// mapped by a module hook registered first): a network attempt fails the test.
//   1. The event builders, through eventForStorage: each writer's event.
//   2. The classifiers read structure only (a name token / status / socket
//      code), never the free text.
//   3. REAL lib/connectors/numbers.ts reconcileUnknownClaim (the provider
//      lookup throws): the connector_number_lookup_failed row the REAL
//      logger writes carries `outcome`, no text.
//   4. REAL lib/phone/provision.ts rollback: the discard / release failures'
//      console lines carry a code, no text.
//   5. REAL lib/campaigns/from-number.ts dialCallerId: the console line
//      carries the error class, no text.
//   6. calls.whatsapp_error after a failed summary (+ the worker's answer).
//   7. Static: each listed writer spreads its builder and references no raw
//      error; the console lines of provision / from-number / email.ts pass no
//      raw error. Planted sources as controls.
// Mock data only (+1555, example.test). No DB, no network.
// Run with:  npx tsx scripts/tests/provider-text-codes.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import * as nodeModule from "node:module";
import { format } from "node:util";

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
globalThis.fetch = (async (input: unknown) => {
  outbound.push(`fetch:${String(input)}`);
  throw new Error(`outbound fetch blocked in test: ${String(input)}`);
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
for (const k of Object.keys(env)) if (/^DATABASE_URL$|^EVENT_PII_HASH_KEY$|^SECRETS_KEY$|^RESEND_API_KEY$|^LIVEKIT_|^TWILIO_/.test(k)) delete env[k];
env.NODE_ENV = "test";

// ── console.error / warn / log → recorder (the server log) ──
const consoleLines: string[] = [];
const realStdout = process.stdout.write.bind(process.stdout);
const realStderr = process.stderr.write.bind(process.stderr);
for (const m of ["log", "info", "warn", "error", "debug"] as const) {
  (console as unknown as Record<string, (...a: unknown[]) => void>)[m] = (...args: unknown[]) => {
    consoleLines.push(format(...args));
  };
}

const PLANTED = "Twilio says: Resend rejected +15555550123, see https://www.twilio.com/docs/errors/21452 (planted-7731)";
const FORBIDDEN = ["Twilio", "Resend", "https://", "twilio.com", "+15555550123", "5555550123", "planted-7731"];
const USER = "00000000-0000-4000-8000-0000000000f1";
const CLAIM = "00000000-0000-4000-8000-0000000005a1";

const leaks = (s: string) => FORBIDDEN.filter((f) => s.includes(f));
const noLeak = (s: string, label: string) => assert.deepEqual(leaks(s), [], `${label}: supplier text leaked: ${s}`);

async function main() {
  const { eventForStorage } = await import("../../lib/event-pii");
  const ev = await import("../../lib/provider-failure-events");
  const { classifyEmailFailure, EMAIL_FAILURES } = await import("../../lib/email-failure");
  const { classifyReleaseFailure, errorClassName } = await import("../../lib/connectors/release-failure");
  const { writtenRows, setClaim } = (await import(MOCK_DB)) as typeof import("./fixtures/connector-release/mock-db");
  const { stripComments, codeOnly, topEntries } = await import("./helpers/caller-event-scan");
  let checks = 0;

  const twilio403 = Object.assign(new Error(PLANTED), { status: 403 });
  const socketReset = Object.assign(new TypeError(PLANTED), { cause: { code: "ECONNRESET" } });
  const plain = new Error(PLANTED);
  const resendRefused = `validation_error: ${PLANTED}`;
  assert.ok(twilio403.message.includes("planted-7731") && resendRefused.includes("+15555550123"), "presence control: the fakes carry the planted text");

  // ── 1. Every builder, through eventForStorage ──
  const stored = (e: { message: string; metadata: Record<string, unknown> }) => eventForStorage(e);
  const cases: { label: string; out: { message: string; metadata: Record<string, unknown> }; outcome: string | null }[] = [
    { label: "connector_number_search_failed", out: ev.connectorNumberSearchFailedEvent({ country: "IL", provider: "twilio" }, twilio403), outcome: "permission" },
    { label: "connector_number_purchase_unknown", out: ev.connectorNumberPurchaseUnknownEvent({ claimId: CLAIM, connectorId: "c1", provider: "twilio" }), outcome: null },
    { label: "connector_number_lookup_failed", out: ev.connectorNumberLookupFailedEvent({ claimId: CLAIM, owner: { accountId: USER } }, socketReset), outcome: "network" },
    { label: "trial_warning_failed", out: ev.trialWarningFailedEvent(USER, resendRefused), outcome: "rejected" },
    { label: "trial_number_release_failed", out: ev.trialNumberReleaseFailedEvent(USER, plain), outcome: "provider_error" },
    { label: "welcome_email_failed", out: ev.welcomeEmailFailedEvent(USER, `rate_limit_exceeded: ${PLANTED}`), outcome: "rate_limited" },
    { label: "welcome_email_crashed", out: ev.welcomeEmailCrashedEvent(socketReset), outcome: "network" },
    { label: "summary_failed", out: ev.summaryFailedEvent(CLAIM, Object.assign(new Error(PLANTED), { status: 429 })), outcome: "rate_limited" },
  ];
  for (const c of cases) {
    const row = stored(c.out);
    noLeak(JSON.stringify(row), c.label);
    assert.equal("error" in row.metadata, false, `${c.label}: no error key`);
    assert.equal(row.metadata.outcome, c.outcome ?? undefined, `${c.label}: the closed outcome`);
  }
  // Ids kept (they are what an admin acts on).
  assert.equal(cases[1].out.metadata.claimId, CLAIM);
  assert.equal(cases[2].out.metadata.accountId, USER);
  checks++;

  // ── 2. Structure only ──
  for (const [input, want] of [
    ["validation_error: Invalid `to` field: dana@example.test", "rejected"],
    ["invalid_from_address: x", "rejected"],
    ["daily_quota_exceeded: x", "rate_limited"],
    ["invalid_api_key: API key is invalid", "permission"],
    ["site_sender_not_configured", "not_configured"],
    ["sender_not_configured", "not_configured"],
    ["application_error: Unable to fetch data. The request could not be resolved.", "provider_error"],
    // The name must LEAD: a supplier text quoting a name is not read.
    [`Resend says rate_limit_exceeded: ${PLANTED}`, "provider_error"],
    ["dana@example.test: validation_error", "provider_error"],
    ["toString: x", "provider_error"],
    ["", "provider_error"],
    [undefined, "provider_error"],
  ] as const) {
    assert.equal(classifyEmailFailure(input), want, `classifyEmailFailure(${JSON.stringify(input)})`);
    assert.ok((EMAIL_FAILURES as readonly string[]).includes(classifyEmailFailure(input)));
  }
  assert.equal(classifyEmailFailure(socketReset), "network");
  assert.equal(classifyEmailFailure(Object.assign(new Error("x"), { status: 429 })), "rate_limited");
  assert.equal(classifyEmailFailure(new Error("rate_limit_exceeded: x")), "provider_error", "a thrown error's message is never read");
  assert.equal(classifyReleaseFailure(new Error("403 forbidden")), "provider_error");
  assert.equal(errorClassName(new TypeError(PLANTED)), "TypeError");
  assert.equal(errorClassName(Object.assign(new Error("x"), { name: `bad ${PLANTED}` })), "unknown", "a free-text name is not logged");
  assert.equal(errorClassName(PLANTED), "unknown");
  checks++;

  // ── 3. REAL reconcileUnknownClaim: the lookup throws ──
  {
    const numbers = await import("../../lib/connectors/numbers");
    const claims = await import("../../lib/connectors/number-claims");
    claims.numberClaimDeps.alert = (async () => ({ delivered: true })) as never;
    const claim = {
      id: CLAIM,
      userId: USER,
      site: "reception",
      idempotencyKey: "key-1",
      e164: "+15555550100",
      countryCode: "US",
      provider: "twilio",
      twilioSid: null,
      phoneNumberId: null,
      status: "unknown",
      connectorId: "00000000-0000-4000-8000-0000000000e1",
      releaseAttempts: 0,
      releasedAt: null,
    };
    setClaim(claim);
    writtenRows().length = 0;
    consoleLines.length = 0;
    const thrown: unknown[] = [];
    claims.numberClaimDeps.provider = (async () => ({
      listOwned: async () => {
        const e = Object.assign(new Error(PLANTED), { status: 503 });
        thrown.push(e);
        throw e;
      },
    })) as never;
    const r = await numbers.reconcileUnknownClaim(claim as never);
    assert.equal(r, "retry");
    assert.equal(thrown.length, 1, "presence control: the provider threw the planted text");
    const rows = writtenRows().map((w) => w.row);
    const failed = rows.filter((x) => x.event === "connector_number_lookup_failed");
    assert.equal(failed.length, 1, `one connector_number_lookup_failed row (rows: ${rows.map((x) => x.event).join(", ")})`);
    const meta = failed[0].metadata as Record<string, unknown>;
    assert.equal(meta.outcome, "provider_error", "the closed outcome stored");
    assert.equal(meta.claimId, CLAIM);
    assert.equal("error" in meta, false, "no error key");
    for (const x of rows) noLeak(JSON.stringify(x), `row ${String(x.event)}`);
    for (const l of consoleLines) noLeak(l, "console (logger mirror)");
    assert.ok(consoleLines.some((l) => l.includes("connector_number_lookup_failed") && l.includes("provider_error")), "presence: the mirrored line carries the code");
    checks++;
  }

  // ── 4. REAL provisionNumber rollback: console lines ──
  {
    const { provisionNumber } = await import("../../lib/phone/provision");
    consoleLines.length = 0;
    const res = await provisionNumber({
      phoneNumber: "+15555550123",
      friendlyName: "mock",
      provider: {
        purchase: async () => ({ sid: "PNmock01", phoneNumber: "+15555550123" }),
        addToTrunk: async () => {},
        removeFromTrunk: async () => {},
        release: async () => {
          throw Object.assign(new Error(PLANTED), { status: 404 });
        },
      } as never,
      persist: async () => {
        throw new Error(PLANTED);
      },
      discard: async () => {
        throw socketReset;
      },
    } as never);
    assert.equal(res.ok, false);
    assert.ok(!res.ok && res.stage === "rollback" && res.error.includes("planted-7731"), "presence control: the internal result keeps the text (internal return, unchanged)");
    const discardLine = consoleLines.find((l) => l.startsWith("[provision] rollback discard failed:"));
    const releaseLine = consoleLines.find((l) => l.startsWith("[provision] rollback release failed:"));
    assert.equal(discardLine, "[provision] rollback discard failed: network");
    assert.equal(releaseLine, "[provision] rollback release failed: not_found");
    for (const l of consoleLines) noLeak(l, "provision console");
    checks++;
  }

  // ── 5. REAL dialCallerId: the caller id check throws ──
  {
    const fromNumber = await import("../../lib/campaigns/from-number");
    consoleLines.length = 0;
    fromNumber.fromNumberDeps.isOwned = async () => {
      throw new TypeError(PLANTED);
    };
    const id = await fromNumber.dialCallerId({ userId: USER, campaignId: "camp-1", fromNumber: "+15555550123" });
    assert.equal(id, undefined, "fail-open to the default caller id");
    assert.equal(consoleLines.length, 1);
    assert.equal(consoleLines[0], "[campaigns] caller id check failed, default caller id used: TypeError");
    noLeak(consoleLines[0], "from-number console");
    checks++;
  }

  // ── 6. calls.whatsapp_error after a failed summary ──
  {
    const openai = Object.assign(new Error(PLANTED), { status: 401 });
    const col = ev.summaryFailedWhatsappError(openai, "client: invalid_number | owner: provider_error");
    assert.equal(col, "summary: permission | client: invalid_number | owner: provider_error");
    assert.equal(ev.summaryFailedWhatsappError(socketReset, null), "summary: network");
    noLeak(col, "whatsapp_error column");
    checks++;
  }

  // ── 7. Static: the writers use the builders; no raw error anywhere ──
  {
    const RAW_ERROR = /\b(err|error|e|ex|x)\s*\)?\s*\.(message|stack)\b|String\(\s*(err|error|e|ex)\s*\)|(?<![\w$.])error\s*:\s*(err|error|e|ex|msg|res\.error|result\.error)\b|errText|(?<![\w$])(msg|errMsg|errorMessage)(?![\w$])|res\.error\s*\?*\.slice|result\.error\.slice|\$\{\s*(r|res|result)\.error\s*\}/;
    const objectAround = (code: string, at: number): string => {
      let depth = 0;
      let open = -1;
      for (let i = at; i >= 0; i--) {
        const ch = code[i];
        if (ch === "}") depth++;
        else if (ch === "{") {
          if (depth === 0) {
            open = i;
            break;
          }
          depth--;
        }
      }
      let close = open;
      for (let d = 0; close < code.length; close++) {
        if (code[close] === "{") d++;
        else if (code[close] === "}" && --d === 0) break;
      }
      return code.slice(open, close + 1);
    };
    const eventObjects = (source: string, event: string): string[] => {
      const src = stripComments(source);
      const code = codeOnly(src);
      return [...src.matchAll(new RegExp(`event:\\s*"${event}"`, "g"))].map((m) => objectAround(code, m.index ?? 0));
    };
    const WRITERS: { file: string; event: string; builder: string }[] = [
      { file: "lib/connectors/numbers.ts", event: "connector_number_search_failed", builder: "connectorNumberSearchFailedEvent" },
      { file: "lib/connectors/numbers.ts", event: "connector_number_purchase_unknown", builder: "connectorNumberPurchaseUnknownEvent" },
      { file: "lib/connectors/numbers.ts", event: "connector_number_lookup_failed", builder: "connectorNumberLookupFailedEvent" },
      { file: "app/api/cron/trial-cleanup/route.ts", event: "trial_warning_failed", builder: "trialWarningFailedEvent" },
      { file: "app/api/cron/trial-cleanup/route.ts", event: "trial_number_release_failed", builder: "trialNumberReleaseFailedEvent" },
      { file: "app/api/onboarding/provision/route.ts", event: "welcome_email_failed", builder: "welcomeEmailFailedEvent" },
      { file: "app/api/onboarding/provision/route.ts", event: "welcome_email_crashed", builder: "welcomeEmailCrashedEvent" },
      { file: "app/api/calls/end/route.ts", event: "summary_failed", builder: "summaryFailedEvent" },
    ];
    const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
    const checkObj = (o: string, w: { event: string; builder: string }, where: string) => {
      const entries = topEntries(o);
      assert.ok(entries.some((e) => e.startsWith(`...${w.builder}(`)), `${where}: ${w.event} spreads ${w.builder}`);
      assert.ok(!entries.some((e) => /^(message|metadata)\s*:/.test(e)), `${where}: ${w.event} sets no message / metadata of its own`);
      assert.equal(RAW_ERROR.exec(o)?.[0], undefined, `${where}: ${w.event} references raw error text`);
    };
    for (const w of WRITERS) {
      const objs = eventObjects(read(w.file), w.event);
      assert.equal(objs.length, 1, `${w.file}: one ${w.event} writer`);
      checkObj(objs[0], w, w.file);
    }
    // Controls: the guard flags the old forms.
    for (const bad of [
      'message: `Échec envoi warning trial à ${u.id} : ${res.error?.slice(0, 200) ?? "?"}`, metadata: { error: res.error }',
      "metadata: { country, provider: kind, error: errText(e) }",
      "...welcomeEmailFailedEvent(me.id, res.error), metadata: { error: msg }",
      "...trialNumberReleaseFailedEvent(u.id, e), detail: e.message",
    ]) {
      const planted = eventObjects(`await logEvent({ source: "web", event: "trial_warning_failed", level: "error", ${bad} });`, "trial_warning_failed");
      assert.equal(planted.length, 1);
      assert.throws(() => checkObj(planted[0], { event: "trial_warning_failed", builder: "trialWarningFailedEvent" }, "planted"), `presence: the guard flags \`${bad}\``);
    }
    // calls/end: the column and the worker's answer go through the builder.
    // Comments stripped, string / template contents KEPT (the template is what is checked).
    const end = stripComments(read("app/api/calls/end/route.ts"));
    assert.ok(!/whatsappError:\s*waError\s*\?\s*`summary:/.test(end) && !/`summary: \$\{msg\}/.test(end), "calls/end: the summary text is not in whatsapp_error");
    assert.ok(/whatsappError:\s*summaryFailedWhatsappError\(e, waError\)/.test(end), "calls/end: whatsapp_error built from the codes");
    assert.ok(/return answer\(\{\s*ok:\s*false,\s*error:\s*summaryError\s*\}, 500\)/.test(end), "calls/end: the worker's answer carries the codes");
    assert.ok(/waError\s*=\s*`client: \$\{confirm\.error\}`/.test(end), "calls/end: client part = sendClientConfirm's closed code");
    // The console lines.
    const CONSOLE_RAW = /console\.(log|info|warn|error|debug)\(([^;]*)\);/g;
    const consoleRaw = (src: string) =>
      [...codeOnly(stripComments(src)).matchAll(CONSOLE_RAW)].map((m) => m[2]).filter((args) => /\.message\b|\.stack\b|,\s*(e|err|x)\s*\)?\s*$|,\s*e instanceof Error \? e\.message : e/.test(args));
    for (const f of ["lib/phone/provision.ts", "lib/campaigns/from-number.ts", "lib/email.ts"]) {
      assert.deepEqual(consoleRaw(read(f)), [], `${f}: a console line passes a raw error`);
    }
    assert.equal(consoleRaw('console.error("[email] Resend init failed:", e);').length, 1, "presence: the console guard flags a raw error");
    assert.equal(consoleRaw('console.error("[x] failed:", err instanceof Error ? err.message : "error");').length, 1, "presence: .message flagged");
    checks++;
  }

  assert.deepEqual(outbound, [], `no network attempt: ${outbound.join(", ")}`);
  realStdout(`ok: ${checks} provider-text checks (codes stored / logged, the supplier's text nowhere)\n`);
}

main().catch((e) => {
  realStderr(`${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`);
  process.exit(1);
});
