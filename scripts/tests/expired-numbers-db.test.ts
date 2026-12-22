// The numbers of an expired paid account, the REAL effects (lib/expired-numbers-deps.ts) on a THROWAWAY Postgres;
// the sender, the clock, the gates and the number provider are injected: no e-mail, no real release.
//   1. the real cron route, switch unset (= dry): the same answer, no row changed, one line;
//   2. on: who is warned (and who never is), the recorded date, one e-mail for two runs at once, retries;
//   3. nothing is released without an accepted warning, nor before the promised date;
//   4. a payment wins: an order in progress, the checkout's lock, a paid account, a payment racing the release;
//   5. the release: claimed numbers only, the agents stay; a provider failure is left to the hourly cleanup;
//   6. free access removed by an admin, given back, removed again: a new period, a new warning;
//   7. a deleted account takes its row with it.
// Mock data only. Run with:  bash scripts/expired-numbers-db.sh
import assert from "node:assert/strict";

const url = process.env.EXPIRED_NUMBERS_DB_TEST_URL;
if (!url) {
  console.log("skip: expired-numbers-db (no EXPIRED_NUMBERS_DB_TEST_URL — see scripts/expired-numbers-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /RESEND|TWILIO|WHATSAPP|LIVEKIT|EMAIL_FROM|OPENAI|REALTIME_API_KEY|EXPIRED_NUMBERS_RELEASE|PRODUCT_ORDERS/i.test(k))) {
  throw new Error("refusing to run with a provider env or a switch set");
}
process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "mock-internal-secret";
globalThis.fetch = (async () => {
  throw new Error("network attempt");
}) as typeof fetch;

const DAY = 86_400_000;

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { expiredNumbersDeps: deps, freeAccessRemovalNoticeFor } = await import("../../lib/expired-numbers-deps");
  const { runExpiredNumbers } = await import("../../lib/expired-numbers");
  const { numberClaimDeps } = await import("../../lib/connectors/number-claims");
  const { GET } = await import("../../app/api/cron/billing/route");

  const rows = async <T>(q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown;
    return (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as T[];
  };
  const one = async <T>(q: ReturnType<typeof sql>) => (await rows<T>(q))[0];

  const T0 = Date.UTC(2026, 11, 22, 9, 0, 0);
  let clock = T0;
  const day = (d: number) => new Date(T0 + d * DAY);
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const phone = (n: number, i = 0) => `+3310000${String(n).padStart(3, "0")}${i}`;

  // ── The injected edges ────────────────────────────────────────────────
  const sent: { to: string; numbers: string[]; releaseAt: Date; freeAccess: boolean }[] = [];
  let accept: { ok: boolean; fallback?: string } = { ok: true };
  const realSend = deps.send;
  deps.send = async (m) => {
    await new Promise((r) => setTimeout(r, 20)); // widen the race window
    sent.push({ to: m.email, numbers: m.numbers, releaseAt: m.releaseAt, freeAccess: m.freeAccess });
    return accept;
  };
  const lines: string[] = [];
  deps.line = (s) => void lines.push(s);
  const alerts: string[] = [];
  deps.alertSendFailing = async (a) => void alerts.push(a.userId);
  let providerDown = false;
  const provider: string[] = [];
  numberClaimDeps.alert = async () => true;
  numberClaimDeps.provider = (async () => ({
    release: async (sid: string) => {
      if (providerDown) throw new Error("mock provider down");
      provider.push(`release ${sid}`);
    },
    removeFromTrunk: async (n: string) => void provider.push(`trunk ${n}`),
  })) as unknown as typeof numberClaimDeps.provider;

  // ── Fixtures ──────────────────────────────────────────────────────────
  type U = { n: number; site?: string; role?: string; status?: string; end: Date | null; claims?: number; plain?: number; email?: string };
  async function user(u: U) {
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, site, subscription_plan, subscription_status, paid_until, locale)
      VALUES (${id(u.n)}, ${u.email ?? `exp-${u.n}@example.com`}, 'x', ${u.role ?? "user"}, ${u.site ?? "vox"}, 'premium', ${u.status ?? "expired"}, ${u.end ? u.end.toISOString() : null}, 'fr')`);
    const total = (u.claims ?? 0) + (u.plain ?? 0);
    for (let i = 0; i < total; i++) {
      const num = id(u.n * 100 + i + 10_000);
      await db.execute(sql`INSERT INTO phone_numbers (id, user_id, phone_number) VALUES (${num}, ${id(u.n)}, ${phone(u.n, i)})`);
      await db.execute(sql`INSERT INTO connectors (id, user_id, name, mode, phone_number_id) VALUES (${id(u.n * 100 + i + 50_000)}, ${id(u.n)}, 'Agent exemple', 'voice', ${num})`);
      if (i < (u.claims ?? 0)) {
        await db.execute(sql`INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, twilio_sid, phone_number_id, status)
          VALUES (${id(u.n)}, ${u.site ?? "vox"}, ${`key-${u.n}-${i}`}, ${phone(u.n, i)}, 'FR', 'dry', ${`SID-${u.n}-${i}`}, ${num}, 'active')`);
      }
    }
  }
  const state = async (n: number) =>
    (await one<{ claims: string | null; numbers: number; attached: number; agents: number }>(sql`SELECT
      (SELECT string_agg(status, ',' ORDER BY e164) FROM connector_number_claims WHERE user_id = ${id(n)}) AS claims,
      (SELECT count(*)::int FROM phone_numbers WHERE user_id = ${id(n)}) AS numbers,
      (SELECT count(*)::int FROM connectors WHERE user_id = ${id(n)} AND phone_number_id IS NOT NULL) AS attached,
      (SELECT count(*)::int FROM connectors WHERE user_id = ${id(n)} AND deleted_at IS NULL) AS agents`))!;
  const run = async (at: number) => {
    clock = T0 + at * DAY;
    sent.length = 0;
    return (await runExpiredNumbers(deps))!;
  };

  const W = 1, RECENT = 2, OLD = 3, ADMIN = 4, ACTIVE = 5, PLAIN = 6, NODATE = 7, CLINIC = 8, MIXED = 9;
  await user({ n: W, end: day(-24), claims: 2 });
  await user({ n: RECENT, end: day(-22), claims: 1 });
  await user({ n: OLD, end: day(-200), claims: 1 });
  await user({ n: ADMIN, end: day(-200), claims: 1, role: "admin" });
  await user({ n: ACTIVE, end: day(300), claims: 1, status: "active" });
  await user({ n: PLAIN, end: day(-200), plain: 1 });
  await user({ n: NODATE, end: null, claims: 1 });
  await user({ n: CLINIC, end: day(-200), claims: 1, site: "reception" });
  await user({ n: MIXED, end: day(-200), claims: 1, plain: 1 });

  // 1. The real cron, switch unset.
  {
    const TABLES = ["connector_number_claims", "phone_numbers", "connectors", "expired_number_releases", "users"];
    const snap = async () => (await Promise.all(TABLES.map((t) => one<{ h: string }>(sql`SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) AS h FROM ${sql.identifier(t)} x`)))).map((r) => r.h).join();
    const before = await snap();
    const res = await GET(new NextRequest("http://localhost/api/cron/billing", { headers: { "x-internal-secret": "mock-internal-secret" } }));
    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys((await res.json()) as object), ["ok", "downgraded", "expired", "health", "tookMs"], "the cron's answer is unchanged");
    assert.equal(await snap(), before, "dry: no row changed");
    assert.deepEqual([sent.length, provider.length, lines.length], [0, 0, 1]);
    assert.match(lines[0], /^\[expired-numbers\] dry vox: /);
    assert.doesNotMatch(lines[0], /@|\+33/);
    assert.match((await freeAccessRemovalNoticeFor(id(W), "vox"))!, /^Ses 2 numéros .* Aujourd'hui, elle ne l'est pas\.$/);
    assert.deepEqual([await freeAccessRemovalNoticeFor(id(PLAIN), "vox"), await freeAccessRemovalNoticeFor(id(CLINIC), "reception")], [null, null]);
    // « on » in the environment, today's gates: still dry.
    process.env.EXPIRED_NUMBERS_RELEASE = "on";
    const blocked = await run(0);
    assert.deepEqual([blocked.mode, sent.length], ["dry", 0]);
    assert.deepEqual(blocked.blockers, ["payments_closed", "lost_payment_fix_missing", "hebrew_not_reviewed"]);
    assert.equal(await snap(), before);
    console.log("ok: 1. the real cron in dry, and « on » while blocked: one line, nothing changed, nothing sent");
  }

  deps.mode = () => "on";
  deps.gates = () => ({ ordersOpen: true, lostPaymentFixed: true, hebrewReviewed: true });
  deps.now = () => new Date(clock);

  // 2. The warnings; two runs at once.
  {
    clock = T0;
    const [a, b] = await Promise.all([runExpiredNumbers(deps), runExpiredNumbers(deps)]);
    assert.equal(a!.warned + b!.warned, 3, "two runs at once: one e-mail each");
    assert.deepEqual(sent.map((s) => s.to).sort(), [W, OLD, MIXED].map((n) => `exp-${n}@example.com`).sort(), "never: recent, admin, active, admin-attached number, no end date, reception");
    const w = sent.find((s) => s.to === `exp-${W}@example.com`)!;
    assert.deepEqual(w.numbers, [phone(W, 0), phone(W, 1)], "every number in one e-mail");
    assert.equal(w.releaseAt.getTime(), day(7).getTime(), "expired 24 days ago: 7 full days");
    assert.deepEqual(sent.find((s) => s.to === `exp-${MIXED}@example.com`)!.numbers, [phone(MIXED, 0)], "the admin-attached number is not announced");
    const rec = await one<{ w: Date | string; r: Date | string }>(sql`SELECT warned_at AS w, release_at AS r FROM expired_number_releases WHERE user_id = ${id(W)}`);
    assert.deepEqual([new Date(rec.w).getTime(), new Date(rec.r).getTime()], [T0, day(7).getTime()], "the date sent is the date recorded");
    const ev = await rows<{ user_id: string; metadata: Record<string, string> }>(sql`SELECT user_id, metadata FROM events WHERE event = 'expired_number_warning_sent'`);
    assert.equal(ev.length, 3);
    assert.deepEqual(Object.keys(ev[0].metadata).sort(), ["periodEnd", "releaseAt"]);
    const r = await run(0.1);
    assert.deepEqual([r.warned, sent.length, r.vox.warned], [0, 0, 3], "warned once");
    console.log("ok: 2. one warning per account and period, all its claimed numbers, the promised date recorded");
  }

  // 3. No accepted warning → no release, whatever the time; the date moves.
  {
    const LOST = 20;
    await user({ n: LOST, end: day(-100), claims: 1 });
    accept = { ok: true, fallback: "console_log" };
    await run(0.2);
    assert.equal(sent.length, 1);
    await run(0.21);
    assert.equal(sent.length, 0, "not again within 30 minutes");
    accept = { ok: false };
    await run(1);
    assert.deepEqual(alerts, [], "under 24 h: no alert");
    await run(1.3);
    assert.deepEqual(alerts, [id(LOST)], "24 h of failures → the admins");
    assert.deepEqual(await state(LOST), { claims: "active", numbers: 1, attached: 1, agents: 1 });
    accept = { ok: true };
    await run(5);
    assert.equal(sent.find((s) => s.to === `exp-${LOST}@example.com`)!.releaseAt.getTime(), day(12).getTime(), "accepted on day 5 → day 12");
    const early = await run(6.9);
    assert.deepEqual([early.released, provider.length], [0, 0], "the others: not one hour before their date");
    // A blank address is a failed send, through the real sender.
    assert.deepEqual(await realSend({ email: " ", locale: "fr", site: "vox", numbers: [], paidUntil: day(0), releaseAt: day(0), freeAccess: false }), { ok: false });
    console.log("ok: 3. not accepted = not warned = never released; retried, alert after 24 h; nothing before the date");
  }

  // 4 + 5. The release on day 7; a payment wins.
  {
    const order = (n: number, status: string, expires: Date) =>
      db.execute(sql`INSERT INTO payment_orders (id, user_id, plan_key, period, currency, coin, expected_amount, status, expires_at) VALUES (${id(900 + n)}, ${id(n)}, 'premium', 'monthly', 'EUR', '3', 10, ${status}, ${expires.toISOString()})`);
    // W: an order in progress. OLD: the checkout's 2 h lock. MIXED: free to go.
    await order(W, "pending", new Date(T0 + 7 * DAY + 20 * 60_000));
    await db.execute(sql`UPDATE users SET deletion_locked_until = ${new Date(T0 + 7 * DAY + 3_600_000).toISOString()} WHERE id = ${id(OLD)}`);
    const r = await run(7);
    assert.deepEqual([r.released, r.releaseFailed], [1, 0]);
    assert.deepEqual(provider, [`release SID-${MIXED}-0`, `trunk ${phone(MIXED, 0)}`]);
    assert.deepEqual(await state(MIXED), { claims: "released", numbers: 1, attached: 1, agents: 2 }, "both agents stay; the admin-attached number stays");
    assert.equal((await state(W)).claims, "active,active", "an order in progress protects");
    assert.equal((await state(OLD)).claims, "active", "the checkout's lock protects");
    const q = await one<{ reason: string }>(sql`SELECT metadata->>'reason' AS reason FROM events WHERE event = 'connector_number_release_queued' AND user_id = ${id(MIXED)}`);
    assert.equal(q.reason, "subscription_expired");
    assert.ok((await one<{ r: unknown }>(sql`SELECT released_at AS r FROM expired_number_releases WHERE user_id = ${id(MIXED)}`)).r);

    // W pays: nothing is ever released.
    await db.execute(sql`UPDATE users SET subscription_status = 'active', paid_until = ${day(37).toISOString()} WHERE id = ${id(W)}`);
    // OLD: a payment holds the account lock when the release arrives; the release waits, then sees it.
    provider.length = 0;
    clock = T0 + 8 * DAY;
    let paidDone = false;
    const paying = db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM users WHERE id = ${id(OLD)} FOR UPDATE`);
      await new Promise((ok) => setTimeout(ok, 400));
      await tx.execute(sql`UPDATE users SET subscription_status = 'active', paid_until = ${day(38).toISOString()} WHERE id = ${id(OLD)}`);
      paidDone = true;
    });
    await new Promise((ok) => setTimeout(ok, 100));
    const raced = await deps.release({ userId: id(OLD), paidUntil: day(-200), now: day(8) });
    assert.ok(paidDone, "presence: the release waited for the payment");
    await paying;
    assert.deepEqual([raced, provider.length], [{ released: 0, failed: 0 }, 0], "the payment wins");
    await run(8);
    assert.deepEqual([(await state(W)).claims, (await state(OLD)).claims, provider.length], ["active,active", "active", 0], "paid accounts keep their numbers");

    // A provider failure on day 12 (LOST and RECENT, both warned on day 5): « releasing », for the hourly cleanup.
    providerDown = true;
    const down = await run(12);
    assert.deepEqual([down.released, down.releaseFailed], [0, 2]);
    assert.deepEqual([(await state(20)).claims, (await state(RECENT)).claims], ["releasing", "releasing"]);
    providerDown = false;
    console.log("ok: 4-5. released on the date, claims only, agents kept; an order, a lock, a payment, even at the same second, win; a failure is left to the cleanup");
  }

  // 6. A free access removed, given back, removed again.
  {
    const FREE = 30;
    const removed = new Date(T0 - 40 * DAY);
    await user({ n: FREE, end: removed, claims: 1 });
    await db.execute(sql`INSERT INTO events (user_id, source, event, message, metadata, created_at) VALUES (NULL, 'web', 'admin_subscription_set', 'admin_subscription_set', ${JSON.stringify({ targetUserId: id(FREE), changed: ["free_unlimited=off"] })}::jsonb, ${new Date(removed.getTime() + 500).toISOString()})`);
    await run(13);
    assert.deepEqual(sent.map((s) => [s.to, s.freeAccess]), [[`exp-${FREE}@example.com`, true]], "the e-mail says « free access »");
    // Given back, then removed on day 15.
    await db.execute(sql`UPDATE users SET subscription_status = 'active', paid_until = '2099-12-31' WHERE id = ${id(FREE)}`);
    await run(21);
    assert.equal((await state(FREE)).claims, "active", "given back: nothing released on the promised date");
    await db.execute(sql`UPDATE users SET subscription_status = 'expired', paid_until = ${day(21).toISOString()} WHERE id = ${id(FREE)}`);
    await run(22);
    assert.deepEqual([sent.length, (await state(FREE)).claims], [0, "active"], "removed again: a new period, the old warning does not count");
    await run(44.1);
    assert.equal(sent.find((s) => s.to === `exp-${FREE}@example.com`)?.releaseAt.getTime(), T0 + 51.1 * DAY);
    console.log("ok: 6. free access removed, given back, removed again: each end has its own warning");
  }

  // 7. A deleted account.
  await db.execute(sql`DELETE FROM connectors WHERE user_id = ${id(30)}`);
  await db.execute(sql`DELETE FROM users WHERE id = ${id(30)}`);
  assert.equal((await rows(sql`SELECT 1 FROM expired_number_releases WHERE user_id = ${id(30)}`)).length, 0);
  assert.equal((await rows(sql`SELECT 1 FROM events WHERE (message || coalesce(metadata::text, '')) ~ '@example|\\+33'`)).length, 0, "no address, no number in any event");
  console.log("ok: 7. a deleted account leaves no row; no event names an address or a number");
  console.log("expired-numbers-db: all ok");
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
