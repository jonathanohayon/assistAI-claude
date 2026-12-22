// AUDIT events survive the account's deletion (VP 17/12, lib/events/audit-events.ts).
//   1. The list: every name classified, unique, order_recorded NOT in it,
//      no kept key looks personal (PERSONAL_KEY_RE), the SQL spec is the list.
//   2. The per-event keep spec (scrubAuditEvent): a CURRENT-shape row is left
//      identical; an OLD-shape row (self_account_deleted with an e-mail in
//      its message / metadata) loses the e-mail and keeps its listed keys;
//      unsafe strings under a kept key go.
//   3. The at-deletion scrub (lib/events/scrub-account.ts scrubAccountEvents,
//      through a stub transaction): the paying account's subscription_paid
//      row is written back BYTE-IDENTICAL; a non-audit tenant row of the
//      same account IS blanked (presence control); an old-shape audit row
//      is cleaned. A mutant (the audit branch removed from
//      scrubEventForDeletion) is run by hand: see the PR body.
//   4. The orphan scrub: the decision returns null for a current-shape row of
//      EVERY audit name, changes an old-shape one to its spec; the SQL
//      candidate filter carries every audit name and every kept key, and
//      the generic branch excludes the audit names (the SQL ≡ the list).
//   5. THE GUARD: every audit write in app/ + lib/ (static scan) carries the
//      code as message and only its spec's keys, nothing personal; every
//      audit name has a writer; presence controls (a planted write with an
//      e-mail, a template message, an extra key, a spread, a variable
//      metadata, a mixed ternary) → each flagged.
//   6. The unresolved number-release count: its SQL; the trial-cleanup
//      summary carries it (fake DB), "failed" when its query throws (the
//      run still 200).
//   8. The connector purchase-failure path (lib/connectors/numbers.ts
//      reportClaimPurchaseFailure, what claimNumber runs on a failed
//      purchase): stage "purchase" and "rollback" (released and not), with a
//      provider error text carrying a planted number: console.error IS called
//      (presence), and NO console argument, NO event row, NO claim update and
//      NO admin alert holds the planted text. A mutant restoring the old
//      console line (the text as 2nd argument) is run by hand: see the PR body.
//   7. A lifecycle transition that wrote no event now writes it:
//      internal-set-subscription → internal_subscription_set { status, plan,
//      clearTrialDates } on the account's row.
// Network is blocked BEFORE any import (a network attempt fails the test);
// lib/db is the fake database (no Postgres). Mock data only.
// Run with:  npx tsx scripts/tests/audit-events.test.ts
import assert from "node:assert/strict";
import Module from "node:module";
import { join } from "node:path";

globalThis.fetch = (async (input: unknown) => {
  throw new Error(`network is disabled in audit-events.test: ${String(input)}`);
}) as typeof fetch;
const ROOT = new URL("../../", import.meta.url).pathname;
const SWAP: Record<string, string> = { [join(ROOT, "lib/db/index.ts")]: join(ROOT, "scripts/tests/helpers/fake-db.ts") };
const M = Module as unknown as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
const resolveFile = M._resolveFilename;
M._resolveFilename = function (req: string, ...rest: unknown[]) {
  const file = resolveFile.call(this, req, ...rest);
  return SWAP[file] ?? file;
};
for (const k of Object.keys(process.env)) {
  if (/^(TWILIO|OPENAI|RESEND|WHATSAPP|DATABASE|ADMIN_ALERT|TRIAL_END_EMAIL|ORPHAN_EVENTS_SCRUB|LIVEKIT|GOOGLE|HYP|EMAIL_FROM)/.test(k)) delete process.env[k];
}

let groups = 0;
const ok = (m: string) => {
  groups++;
  console.log(`  ok - ${m}`);
};

async function main() {
  const { readdirSync, readFileSync, statSync } = await import("node:fs");
  const { PgDialect } = await import("drizzle-orm/pg-core");
  const { NextRequest } = await import("next/server");
  const A = await import("../../lib/events/audit-events");
  const { EVENT_CLASSES } = await import("../../lib/event-classes");
  const { PERSONAL_KEY_RE, scrubEventForDeletion } = await import("../../lib/events/scrub");
  const { scrubAccountEvents } = await import("../../lib/events/scrub-account");
  const O = await import("../../lib/events/orphan-scrub");
  const { orphanCandidateSql } = await import("../../lib/events/orphan-scrub-run");
  const { auditWrites } = await import("./helpers/audit-write-scan");
  const { stringConstants } = await import("./helpers/event-name-scan");
  const fake = await import("./helpers/fake-db");
  const dialect = new PgDialect();

  const ACCOUNT = "00000000-0000-4000-8000-0000000000a1";
  const ORDER = "00000000-0000-4000-8000-0000000000b1";
  const CLAIM = "00000000-0000-4000-8000-0000000000c1";
  const CONNECTOR = "00000000-0000-4000-8000-0000000000d1";
  const ISO = "2026-12-15T10:00:00.000Z";
  /** A current-shape metadata for each audit name (what its writer writes; mock values). */
  const CURRENT: Record<string, Record<string, unknown>> = {
    subscription_checkout_started: { orderId: ORDER, plan: "global", period: "monthly", currency: "EUR", amount: 89 },
    subscription_paid: { orderId: ORDER, plan: "global", period: "monthly", amount: 89, currency: "EUR", txnId: "123456789", lines: ["base", "addon"] },
    subscription_payment_failed: { orderId: ORDER, ccode: "33" },
    subscription_payment_rejected: { orderId: ORDER, reason: "amount_mismatch" },
    subscription_payment_duplicate: { orderId: ORDER, txnId: "123456789" },
    renewal_reminder_sent: { periodEnd: ISO },
    expired_number_warning_sent: { periodEnd: ISO, releaseAt: ISO },
    signup_verified: {},
    signup_google: { plan: "global" },
    trial_reused: { site: "vox" },
    trial_paused: { trialEndsAt: ISO, cause: "minutes", previousTrialEndsAt: ISO, trialSecondsUsed: 3600 },
    trial_override_granted: { by: ACCOUNT, trialEndsAt: ISO },
    subscription_cancelled: { paidUntil: ISO },
    subscription_resumed: {},
    subscription_expired: { paidUntil: null },
    subscription_downgrade_scheduled: { from: "premium", to: "global", period: "annual", effectiveAt: ISO },
    subscription_downgrade_applied: { from: "premium", to: "global", period: "annual" },
    subscription_schedule_cleared: { cause: "customer" },
    admin_subscription_set: { targetUserId: ACCOUNT, changed: ["plan=global", "free_unlimited=on", "time_zone"] },
    internal_subscription_set: { status: "active", plan: null, clearTrialDates: true },
    self_account_deleted: { deletedUserId: ACCOUNT, twilioReleased: 1, twilioFailed: 0 },
    tenant_deleted: { deletedUserId: ACCOUNT, twilioReleased: 0, twilioFailed: 1 },
    provision_success: { twilioSid: "PNmock0000000000000000000000000001", countryCode: "US", trialStarted: true },
    twilio_number_released: { sid: "PNmock0000000000000000000000000001" },
    twilio_number_release_failed: { sid: "PNmock0000000000000000000000000001" },
    livekit_trunk_remove_failed: { sid: "PNmock0000000000000000000000000001" },
    trial_number_released: { released: 1, failed: 0 },
    connector_number_claimed: { claimId: CLAIM, connectorId: CONNECTOR, provider: "twilio", recheckMs: 1840 },
    connector_number_purchase_failed: { claimId: CLAIM, connectorId: CONNECTOR, provider: "twilio" },
    connector_number_rollback: { claimId: CLAIM, connectorId: CONNECTOR, provider: "twilio", released: true },
    connector_number_released: { claimId: CLAIM, accountId: ACCOUNT, connectorId: CONNECTOR, provider: "twilio", after: "failed" },
    connector_number_released_trial_end: { claimId: CLAIM },
    connector_number_release_queued: { claimId: CLAIM, reason: "trial_ended" },
    connector_number_release_failed: { claimId: CLAIM, accountId: ACCOUNT, connectorId: CONNECTOR },
    connector_deleted: { connectorId: CONNECTOR, claimId: CLAIM, release: "released" },
  };

  // ── 1. the list ─────────────────────────────────────────────────────────
  {
    assert.deepEqual([...A.AUDIT_EVENT_NAMES].sort(), Object.keys(CURRENT).sort(), "the fixture covers every audit name");
    for (const n of A.AUDIT_EVENT_NAMES) {
      assert.ok(Object.prototype.hasOwnProperty.call(EVENT_CLASSES, n), `${n}: classified in lib/event-classes.ts`);
      const spec = A.AUDIT_EVENTS[n];
      assert.ok(spec.reason.length > 10, `${n}: has its reason`);
      assert.equal(new Set(spec.keep).size, spec.keep.length, `${n}: keys unique`);
      for (const k of spec.keep as readonly string[]) assert.ok(!PERSONAL_KEY_RE.test(k), `${n}.${k}: a kept key never looks personal`);
    }
    for (const out of ["order_recorded", "order_failed", "client_added", "trial_exhausted_block"]) assert.equal(A.isAuditEvent(out), false, `${out}: NOT an audit name`);
    assert.equal(A.isAuditEvent("toString"), false, "a prototype key is not an audit name");
    assert.deepEqual(
      O.AUDIT_KEEP_SPEC.map((s) => [s.name, [...s.keep]]),
      A.AUDIT_EVENT_NAMES.map((n) => [n, [...A.AUDIT_EVENTS[n].keep]]),
      "the SQL spec IS the list",
    );
    assert.deepEqual(O.ORPHAN_MESSAGE_KEPT_LISTS.auditNames, A.AUDIT_EVENT_NAMES);
    assert.equal(A.AUDIT_SAFE_STRING.source, A.AUDIT_SAFE_STRING_SOURCE, "the JS and jsonpath safe-string patterns are one");
    ok(`list: ${A.AUDIT_EVENT_NAMES.length} audit names, all classified, no personal-looking key, order_recorded out, SQL spec ≡ list`);
  }

  // ── 2. the keep spec ────────────────────────────────────────────────────
  {
    for (const n of A.AUDIT_EVENT_NAMES) {
      const r = A.scrubAuditEvent(n, CURRENT[n]);
      assert.equal(r.message, n, `${n}: the message is the code`);
      assert.deepEqual(r.metadata, CURRENT[n], `${n}: a current-shape row is left identical`);
    }
    // OLD shape (before this PR): the e-mail hash, the error texts, the free-text message.
    const old = A.scrubAuditEvent("self_account_deleted", {
      deletedUserId: ACCOUNT,
      emailHash: "0123456789ab",
      email: "owner@example.test",
      twilioReleased: 1,
      twilioFailed: 1,
      twilioErrors: ["+15550001234: release failed"],
    });
    assert.deepEqual(old, { message: "self_account_deleted", metadata: { deletedUserId: ACCOUNT, twilioReleased: 1, twilioFailed: 1 } });
    assert.ok(!JSON.stringify(old).includes("example.test") && !JSON.stringify(old).includes("5550001234"), "old shape: the e-mail and the number are gone");
    // Unsafe values under KEPT keys: an e-mail, a phone, free text, an object → dropped; array items filtered.
    const unsafe = A.scrubAuditEvent("admin_subscription_set", { targetUserId: "owner@example.test", changed: ["plan=global", "time_zone=Asia/Jerusalem", { x: 1 }, "+15550001234"] });
    assert.deepEqual(unsafe.metadata, { changed: ["plan=global"] }, "unsafe strings / objects under a kept key go");
    assert.deepEqual(A.scrubAuditEvent("subscription_paid", "not an object").metadata, {}, "a non-object metadata → {}");
    assert.deepEqual(A.scrubAuditEvent("trial_paused", { trialSecondsUsed: Number.NaN, cause: { a: 1 } }).metadata, {}, "NaN / object dropped");
    // The writers' sanitizer.
    assert.equal(A.auditCode("123456789"), "123456789");
    for (const bad of ["owner@example.test", "+15550001234", "two words", "", "x".repeat(81), null, 12]) assert.equal(A.auditCode(bad), null, `auditCode(${JSON.stringify(bad)}) → null`);
    // The deletion dispatch: audit → spec, other → generic blank.
    assert.deepEqual(scrubEventForDeletion("subscription_paid", CURRENT.subscription_paid), { message: "subscription_paid", metadata: CURRENT.subscription_paid });
    assert.deepEqual(scrubEventForDeletion("client_added", { callId: "c-1", name: "planted-name-8812" }), { message: "", metadata: { callId: "c-1" } });
    ok("keep spec: current shape identical for every name; old self_account_deleted loses e-mail / hash / error text; unsafe values go; deletion dispatch");
  }

  // ── 3. the at-deletion scrub, through a stub transaction ───────────────
  {
    type Row = { id: string; eventName: string; metadata: unknown };
    const rows: Row[] = [
      { id: "00000000-0000-4000-8000-000000000001", eventName: "subscription_paid", metadata: CURRENT.subscription_paid },
      { id: "00000000-0000-4000-8000-000000000002", eventName: "client_added", metadata: { callId: "c-1", name: "planted-name-8812", fromNumber: "+15550001234" } },
      { id: "00000000-0000-4000-8000-000000000003", eventName: "trial_paused", metadata: { trialEndsAt: ISO, note: "compte owner@example.test" } },
    ];
    const executed: unknown[] = [];
    let served = false;
    const chain = (): unknown =>
      new Proxy(function () {} as unknown as Record<string, unknown>, {
        get(_t, prop) {
          if (prop === "then") {
            const out = served ? [] : rows;
            served = true;
            return (okf: (v: unknown) => unknown) => Promise.resolve(out).then(okf);
          }
          return () => chain();
        },
      });
    const tx = { select: () => chain(), execute: async (q: unknown) => void executed.push(q) };
    const n = await scrubAccountEvents(tx as never, ACCOUNT);
    assert.equal(n, 3);
    assert.equal(executed.length, 1, "one UPDATE");
    const q = dialect.sqlToQuery(executed[0] as never);
    assert.match(q.sql, /SET message = v\.msg, metadata = v\.m/);
    // VALUES (id, msg, m) × 3, then the WHERE's user id.
    const triples = [0, 1, 2].map((i) => q.params.slice(i * 3, i * 3 + 3) as [string, string, string]);
    const byId = new Map(triples.map(([id, msg, m]) => [id, { msg, m: JSON.parse(m) as unknown }]));
    const paid = byId.get(rows[0].id)!;
    assert.equal(paid.msg, "subscription_paid", "the paying account's subscription_paid: message = its code (as written)");
    assert.equal(JSON.stringify(paid.m), JSON.stringify(CURRENT.subscription_paid), "… and its metadata BYTE-IDENTICAL");
    const tenant = byId.get(rows[1].id)!;
    assert.equal(tenant.msg, "", "presence control: a non-audit row of the same account IS blanked");
    assert.deepEqual(tenant.m, { callId: "c-1" }, "… and its personal fields gone");
    const oldPaused = byId.get(rows[2].id)!;
    assert.deepEqual(oldPaused, { msg: "trial_paused", m: { trialEndsAt: ISO } }, "an old-shape audit row: the e-mail note gone, the date kept");
    assert.equal(q.params[9], ACCOUNT, "scoped to the account");
    ok("at-deletion scrub: subscription_paid written back byte-identical; a tenant row blanked (presence); an old-shape audit row cleaned");
  }

  // ── 4. the orphan scrub ─────────────────────────────────────────────────
  {
    const BEFORE = new Date(O.ORPHAN_EVENTS_CUTOFF.getTime() - 86_400_000);
    for (const n of A.AUDIT_EVENT_NAMES) {
      assert.equal(O.decideOrphanEventScrub({ userId: null, createdAt: BEFORE, eventName: n, message: n, metadata: CURRENT[n] }), null, `${n}: current shape → untouched`);
    }
    const old = O.decideOrphanEventScrub({
      userId: null,
      createdAt: BEFORE,
      eventName: "tenant_deleted",
      message: "Admin x a supprimé le tenant y · owner@example.test",
      metadata: { deletedUserId: ACCOUNT, emailHash: "0123456789ab", twilioReleased: 0, twilioFailed: 0, twilioErrors: [] },
    });
    assert.deepEqual(old, { blankMessage: false, message: "tenant_deleted", metadata: { deletedUserId: ACCOUNT, twilioReleased: 0, twilioFailed: 0 }, unclassified: false }, "old shape → the spec");
    const msgOnly = O.decideOrphanEventScrub({ userId: null, createdAt: BEFORE, eventName: "subscription_resumed", message: "Renouvellement auto réactivé", metadata: {} });
    assert.deepEqual(msgOnly, { blankMessage: false, message: "subscription_resumed", metadata: null, unclassified: false }, "old message only → the code, metadata untouched");
    // Presence control: a non-audit tenant row is still blanked by the generic rule.
    const t = O.decideOrphanEventScrub({ userId: null, createdAt: BEFORE, eventName: "client_added", message: "planted", metadata: {} });
    assert.ok(t && t.blankMessage && t.message === "", "a tenant row: still blanked");
    // The SQL: every audit name and every kept key in the candidate filter; the generic branch excludes the audit names.
    const q = dialect.sqlToQuery(orphanCandidateSql());
    const params = q.params.map(String);
    for (const n of A.AUDIT_EVENT_NAMES) {
      assert.ok(params.filter((p) => p === n).length >= 3, `${n}: in the audit IN list, the CASE and the generic NOT IN list`);
      for (const k of A.AUDIT_EVENTS[n].keep as readonly string[]) assert.ok(params.includes(k), `${n}.${k}: a kept key in the SQL`);
    }
    // The IN lists, as names: the audit branch's list and the generic branch's NOT IN list are EXACTLY the audit names.
    const lists = [...q.sql.matchAll(/(NOT )?"events"\."event" IN \(([^)]*)\)/g)].map((m) => ({
      not: !!m[1],
      names: m[2].split(",").map((ph) => String(q.params[Number(ph.trim().slice(1)) - 1])),
    }));
    const audit = JSON.stringify([...A.AUDIT_EVENT_NAMES]);
    assert.ok(lists.some((l) => !l.not && JSON.stringify(l.names) === audit), "the audit branch selects exactly the audit names");
    assert.ok(lists.some((l) => l.not && JSON.stringify(l.names) === audit), "the generic branch excludes exactly the audit names");
    assert.match(q.sql, /"events"\."message" <> "events"\."event"/, "an audit row whose message is not its code is a candidate");
    assert.ok(params.includes(O.AUDIT_BAD_VALUE_JSONPATH), "the audit value rule is in the SQL");
    assert.ok(O.AUDIT_BAD_VALUE_JSONPATH.includes(A.AUDIT_SAFE_STRING_SOURCE));
    ok("orphan scrub: null for a current-shape row of every audit name; old shape → spec; tenant still blanked; SQL carries every name / key + the exclusion");
  }

  // ── 5. THE GUARD: every audit write ─────────────────────────────────────
  {
    const spec = (n: string) => (A.isAuditEvent(n) ? (A.AUDIT_EVENTS[n].keep as readonly string[]) : undefined);
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(join(ROOT, dir))) {
        const rel = `${dir}/${e}`;
        if (statSync(join(ROOT, rel)).isDirectory()) walk(rel);
        else if (/\.(ts|tsx)$/.test(e) && !/\.test\.tsx?$/.test(e)) files.push(rel);
      }
    };
    walk("app");
    walk("lib");
    const sources = new Map(files.map((f) => [f, readFileSync(join(ROOT, f), "utf8")]));
    const constants = new Map<string, string>();
    for (const s of sources.values()) for (const [k, v] of stringConstants(s)) constants.set(k, v);
    const seen = new Map<string, number>();
    const problems: string[] = [];
    let writes = 0;
    for (const [f, s] of sources) {
      for (const w of auditWrites(s, constants, spec)) {
        writes++;
        for (const n of w.names) seen.set(n, (seen.get(n) ?? 0) + 1);
        for (const p of w.problems) problems.push(`${f}:${w.line} ${w.names.join("|")}: ${p}`);
      }
    }
    assert.deepEqual(problems, [], "every audit write carries the code and only its spec's keys, nothing personal");
    for (const n of A.AUDIT_EVENT_NAMES) assert.ok((seen.get(n) ?? 0) > 0, `${n}: the scan found its writer (the guard is not vacuous)`);
    // Presence controls: each planted write is flagged.
    const C = new Map([["PLANTED_EVENT", "tenant_deleted"]]);
    const planted: Array<[string, RegExp]> = [
      [`logEvent({ source: "web", event: "tenant_deleted", message: "tenant_deleted", metadata: { deletedUserId: id, ...emailFields(email) } });`, /metadata-shape/],
      [`logEvent({ source: "web", event: "tenant_deleted", message: "tenant_deleted", metadata: { deletedUserId: id, emailHash: emailFields(email).emailHash } });`, /metadata-key:emailHash/],
      [`logEvent({ source: "web", event: "tenant_deleted", message: "tenant_deleted", metadata: { deletedUserId: target.email } });`, /personal:/],
      [`logEvent({ source: "web", event: "tenant_deleted", message: \`deleted \${id}\`, metadata: {} });`, /^message$/],
      [`logEvent({ source: "web", event: "subscription_paid", message: "subscription_paid", metadata: meta });`, /metadata-shape/],
      [`logEvent({ source: "web", event: ok ? "subscription_paid" : "order_failed", message: ok ? "subscription_paid" : "order_failed", metadata: {} });`, /^mixed$/],
      [`logEvent({ source: "web", event: PLANTED_EVENT, message: "free text", metadata: { deletedUserId: id } });`, /^message$/],
      [`logEvent({ source: "web", event: "trial_paused", message: "trial_paused", extra: name, metadata: {} });`, /key:extra/],
      [`logEvent({ source: "web", event: "subscription_payment_failed", message: "subscription_payment_failed", metadata: { orderId, ccode: verify.raw.CCode } });`, /personal:raw/],
    ];
    for (const [src, want] of planted) {
      const w = auditWrites(src, C, spec);
      assert.equal(w.length, 1, `planted write found: ${src}`);
      assert.ok(w[0].problems.some((p) => want.test(p)), `planted write flagged ${want}: ${src} → ${JSON.stringify(w[0].problems)}`);
    }
    // And a clean planted write passes (the controls are not trivially red).
    assert.deepEqual(auditWrites(`logEvent({ source: "web", event: PLANTED_EVENT, message: PLANTED_EVENT, userId: me.id, metadata: { deletedUserId: id, twilioReleased: 1 } });`, C, spec)[0].problems, []);
    ok(`guard: ${writes} audit writes in ${files.length} files clean, every name has a writer; ${planted.length} planted writes each flagged, a clean one passes`);
  }

  // ── 6. the unresolved number-release count ─────────────────────────────
  {
    const { unresolvedClaimReleaseSql, countUnresolvedClaimReleases } = await import("../../lib/connectors/number-claims");
    const q = dialect.sqlToQuery(unresolvedClaimReleaseSql());
    assert.match(q.sql, /"connector_number_claims"\."status" = 'releasing' OR \("connector_number_claims"\."status" = 'failed' AND "connector_number_claims"\."twilio_sid" <> '' AND "connector_number_claims"\."released_at" IS NULL\)/);
    fake.setFakeDb((op) => (op.kind === "select" && op.table === "connector_number_claims" ? [{ n: 3 }] : []));
    assert.equal(await countUnresolvedClaimReleases(), 3);

    process.env.INTERNAL_SECRET = "mock-internal-secret";
    const purge = await import("../../lib/voice-try/purge");
    const orphan = await import("../../lib/events/orphan-scrub-run");
    purge.voiceTryCleanupHook.run = async () => ({ calls: 0, events: 0, ledgerEntries: 0, failed: 0, history: "skipped", ledgers: "ran" });
    orphan.orphanEventsScrubHook.run = async () => ({ state: "skipped" });
    const { GET } = await import("../../app/api/cron/trial-cleanup/route");
    const call = async () => {
      const res = await GET(new NextRequest("http://localhost/api/cron/trial-cleanup", { headers: { "x-internal-secret": "mock-internal-secret" } }));
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    };
    fake.setFakeDb((op) => (op.kind === "select" && op.table === "connector_number_claims" ? [{ n: 2 }] : []));
    const good = await call();
    assert.equal(good.status, 200);
    assert.deepEqual(good.body.unresolvedNumberReleases, { claims: 2, legacy: 0 }, "the summary carries the count");
    fake.setFakeDb((op) => {
      if (op.kind === "select" && op.table === "connector_number_claims") throw new Error("planted");
      return [];
    });
    const ko = await call();
    assert.equal(ko.status, 200, "a failing count never breaks the run");
    assert.equal(ko.body.unresolvedNumberReleases, "failed");
    fake.setFakeDb(() => []);
    ok("unresolved releases: SQL = releasing OR failed-unreleased; counted; in the hourly summary; \"failed\" fail-open");
  }

  // ── 7. a lifecycle transition that wrote nothing now writes its event ──
  {
    const { POST } = await import("../../app/api/admin/internal-set-subscription/route");
    fake.resetFakeDbOps();
    fake.setFakeDb((op) => (op.kind === "update" && op.table === "users" ? [{ id: ACCOUNT, email: "owner@example.test", site: "reception", subscriptionStatus: "active" }] : []));
    const res = await POST(
      new NextRequest("http://localhost/api/admin/internal-set-subscription", {
        method: "POST",
        headers: { "x-internal-secret": "mock-internal-secret", "content-type": "application/json" },
        body: JSON.stringify({ userId: ACCOUNT, status: "active", clearTrialDates: true }),
      }),
    );
    assert.equal(res.status, 200);
    const evs = fake.fakeDbOps().filter((o) => o.kind === "insert" && o.table === "events").map((o) => o.values as { event: string; message: string; userId: string; metadata: unknown });
    assert.equal(evs.length, 1, "one event at the transition");
    assert.equal(evs[0].event, "internal_subscription_set");
    assert.equal(evs[0].message, "internal_subscription_set");
    assert.equal(evs[0].userId, ACCOUNT, "on the account's row");
    assert.deepEqual(evs[0].metadata, { status: "active", plan: null, clearTrialDates: true });
    assert.ok(!JSON.stringify(evs[0]).includes("example.test"), "no e-mail in the row");
    fake.setFakeDb(() => []);
    ok("lifecycle: internal-set-subscription writes internal_subscription_set { status, plan, clearTrialDates } on the account's row");
  }

  // ── 8. the connector purchase-failure path: no provider text anywhere ──
  {
    const { reportClaimPurchaseFailure } = await import("../../lib/connectors/numbers");
    const { numberClaimDeps } = await import("../../lib/connectors/number-claims");
    const PLANTED = "+15550001234 planted-err-7731";
    const PLANTED_PARTS = ["5550001234", "planted-err-7731"];
    const alerts: unknown[] = [];
    numberClaimDeps.alert = async (args) => {
      alerts.push(args);
      return true;
    };
    const purchased = { phoneNumber: "+15550009999", sid: "PNmock0000000000000000000000000002", friendlyName: `connector claim ${CLAIM}` };
    const cases = [
      { label: "purchase", result: { ok: false as const, stage: "purchase" as const, error: `Twilio 21422: ${PLANTED} is not available`, unknown: false } },
      { label: "rollback released", result: { ok: false as const, stage: "rollback" as const, error: `persist failed for ${PLANTED}`, purchased, released: true, discarded: null } },
      { label: "rollback NOT released", result: { ok: false as const, stage: "rollback" as const, error: `release failed: ${PLANTED}`, purchased, released: false, discarded: null } },
    ];
    const realError = console.error;
    for (const c of cases) {
      const consoleArgs: unknown[][] = [];
      console.error = (...args: unknown[]) => void consoleArgs.push(args);
      fake.resetFakeDbOps();
      fake.setFakeDb(() => []);
      alerts.length = 0;
      try {
        await reportClaimPurchaseFailure({ userId: ACCOUNT } as never, "twilio", CLAIM, CONNECTOR, c.result as Parameters<typeof reportClaimPurchaseFailure>[4]);
      } finally {
        console.error = realError;
      }
      const ops = fake.fakeDbOps();
      const evs = ops.filter((o) => o.kind === "insert" && o.table === "events").map((o) => o.values as { event: string; message: string; metadata: Record<string, unknown> });
      assert.equal(evs.length, 1, `${c.label}: one event row`);
      assert.equal(evs[0].event, c.result.stage === "purchase" ? "connector_number_purchase_failed" : "connector_number_rollback");
      assert.ok(consoleArgs.length >= 1, `${c.label}: presence: console.error IS called`);
      assert.ok(consoleArgs.some((args) => args.some((x) => String(x).includes(CLAIM))), `${c.label}: presence: the line names the claim`);
      const everything = JSON.stringify({ consoleArgs: consoleArgs.map((args) => args.map(String)), evs, ops: ops.map((o) => o.values), alerts });
      for (const p of PLANTED_PARTS) assert.ok(!everything.includes(p), `${c.label}: « ${p} » in no console argument, event row, claim update or alert`);
      if (c.label === "rollback NOT released") assert.equal(alerts.length, 1, "presence: the release alert IS raised (without the text)");
    }
    // The sensor sees the text when it is there (presence of the check itself).
    assert.ok(JSON.stringify([[`x`, PLANTED]].map((a) => a.map(String))).includes(PLANTED_PARTS[1]));
    ok("purchase failure (purchase, rollback released / not): console.error called, the planted provider text in no console arg, event, claim update or alert");
  }

  console.log(`audit-events: all assertions passed (${groups} groups)`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
