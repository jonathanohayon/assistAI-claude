// An account deletion beside another transaction on the same account, against
// a THROWAWAY Postgres, through the REAL routes (POST
// /api/dashboard/delete-account, POST /api/agent/campaign-result, GET
// /api/dashboard/hyp/callback). Each case makes one transaction wait at a
// known point (a mock trigger), starts the other, and lets both finish.
//   1. a campaign result, then the deletion: both succeed, no lock conflict;
//      the same with the deletion of the campaign (DELETE
//      /api/dashboard/campaigns/[id]);
//   2. the deletion, then a campaign result: the deletion succeeds, the
//      result writes nothing;
//   3. a transaction that holds a contact and then wants the account: Postgres
//      stops the deletion once, the deletion runs its transaction again and
//      succeeds; its number is released ONCE at the provider;
//   4. always a lock conflict (40P01, 40001): 4 tries, then 500
//      deletion_undone; another error: 1 try, the same answer;
//   5. a payment confirmed, then the deletion, and the deletion, then the
//      payment (a plan order and a products order): both finish, no lock
//      conflict, the account gone, the order kept with the accounting fields
//      of the provider's answer at most; the same for a payment refused.
//   6. a campaign result while an ordinary edit of the account and of the
//      campaign is not committed yet: it doesn't wait for it;
//   7. a number deleted elsewhere (its claim follows, ON DELETE SET NULL)
//      beside its release, and beside the account's deletion: no lock conflict.
// Without the account's and the campaign's locks first in campaign-result, 1
// is RED (a lock conflict); without the retry, 3 and 4 are RED. 2 and 5 are controls.
// With a stronger lock (FOR UPDATE) in campaign-result, 6 is RED.
// Provoked states (declared): the rows seeded by SQL, the mock triggers.
// Plain `npm test` skips it. Run it with:  bash scripts/lock-order-db.sh
// Mock data only (example.test, +1555 numbers).

import assert from "node:assert/strict";

import { fakeState } from "./fixtures/connector-numbers/fake-state";

const url = process.env.LOCK_ORDER_DB_TEST_URL;
if (!url) {
  console.log("skip: lock-order DB part (no LOCK_ORDER_DB_TEST_URL — see scripts/lock-order-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /HYP|^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|ADMIN_ALERT|CAMPAIGN_|PRODUCT_ORDERS|TRIAL_EMAIL_KEY/i.test(k))) {
  throw new Error("refusing to run with provider env or product flags set");
}
if (!(globalThis as { __lockOrderHooks?: boolean }).__lockOrderHooks) throw new Error("module hooks missing: run through scripts/lock-order-db.sh");
process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "mock-internal-secret";
process.env.HYP_TERMINAL = "0000000001";
process.env.HYP_PASSP = "mock-passp";
process.env.HYP_KEY = "mock-key";
process.env.APP_URL = "http://app.example.test";
process.env.RESEND_API_KEY = "mock-resend-key";

const g = globalThis as { __delacctSession?: { user: { id: string; email?: string } } | null };
const fake = fakeState();
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const mail = (uid: string) => `lockorder-${uid.slice(-4)}@example.test`;

async function main() {
  const mock = await import("./fixtures/hyp-orders/mock-hyp");
  process.env.HYP_API_URL = mock.MOCK_HYP_URL;
  mock.installMockHyp(); // any other URL throws
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { default: postgres } = await import("postgres");
  const { db } = await import("../../lib/db");
  const { trialHistoryDeps } = await import("../../lib/trial-history");
  const { setAnalysisRuntimeForTests } = await import("../../lib/campaigns/analysis-runtime");
  const deleteRoute = await import("../../app/api/dashboard/delete-account/route");
  const resultRoute = await import("../../app/api/agent/campaign-result/route");
  const campaignRoute = await import("../../app/api/dashboard/campaigns/[id]/route");
  const callback = await import("../../app/api/dashboard/hyp/callback/route");
  trialHistoryDeps.alert = (async () => true) as never; // no key in this env
  setAnalysisRuntimeForTests({
    enabled: () => true,
    llm: async () => {
      throw new Error("test: the analysis LLM must never run");
    },
    schedule: () => {},
  });

  const rows = async <T = Record<string, unknown>>(q: ReturnType<typeof sql>) => (await db.execute(q)) as unknown as T[];
  const n = async (q: ReturnType<typeof sql>) => (await rows<{ n: number }>(q))[0]!.n;
  const userThere = (uid: string) => n(sql`SELECT count(*)::int AS n FROM users WHERE id = ${uid}`);
  /** Deadlocks Postgres resolved in this database so far (its own counter, read fresh). */
  const deadlocks = async () => {
    await db.execute(sql`SELECT pg_stat_force_next_flush()`);
    await new Promise((r) => setTimeout(r, 1200)); // the sessions' counters are flushed within a second
    return n(sql`SELECT deadlocks::int AS n FROM pg_stat_database WHERE datname = current_database()`);
  };

  // ── Mock triggers ─────────────────────────────────────────────────────
  await db.execute(sql.raw(`
    CREATE SEQUENCE mock_tries;
    CREATE FUNCTION mock_wait() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_sleep(1.5); IF TG_OP = 'DELETE' THEN RETURN OLD; END IF; RETURN NEW; END $$;
    CREATE FUNCTION mock_count() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM nextval('mock_tries'); RETURN OLD; END $$;
    CREATE FUNCTION mock_raise() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM nextval('mock_tries'); RAISE EXCEPTION 'mock' USING ERRCODE = TG_ARGV[0]; END $$;`));
  const withTrigger = async <T>(when: string, table: string, call: string, run: () => Promise<T>, each: "ROW" | "STATEMENT" = "ROW"): Promise<T> => {
    await db.execute(sql.raw(`CREATE TRIGGER mock_trigger ${when} ON ${table} FOR EACH ${each} EXECUTE FUNCTION ${call}`));
    try {
      return await run();
    } finally {
      await db.execute(sql.raw(`DROP TRIGGER mock_trigger ON ${table}`));
    }
  };
  const tries = async () => (await rows<{ n: number }>(sql`SELECT (CASE WHEN is_called THEN last_value ELSE 0 END)::int AS n FROM mock_tries`))[0]!.n;
  const waiting = async () => {
    for (let i = 0; i < 200; i++) {
      if (await n(sql`SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event = 'PgSleep'`)) return;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error("test: no transaction reached the mock wait");
  };
  const settle = async <T>(p: Promise<T>) => p.then((v) => ({ v, e: undefined }), (e: unknown) => ({ v: undefined, e }));

  // ── Seeds and requests ────────────────────────────────────────────────
  const account = async (k: number) => {
    const uid = id(0x1000 + k);
    await db.execute(sql`INSERT INTO users (id, email, password_hash, subscription_plan, subscription_status, email_verified, locale)
      VALUES (${uid}, ${mail(uid)}, 'x', 'premium', 'active', true, 'fr')`);
    return uid;
  };
  const campaign = async (k: number, uid: string) => {
    const c = id(0x2000 + k);
    const contact = id(0x3000 + k);
    await db.execute(sql`INSERT INTO campaigns (id, user_id, name, status) VALUES (${c}, ${uid}, 'Mock', 'running')`);
    await db.execute(sql`INSERT INTO campaign_contacts (id, campaign_id, user_id, phone_number, status, attempts) VALUES (${contact}, ${c}, ${uid}, '+15550100001', 'calling', 1)`);
    return { c, contact };
  };
  const del = (uid: string) => {
    g.__delacctSession = { user: { id: uid, email: mail(uid) } };
    return deleteRoute.POST(
      new NextRequest("http://localhost/api/dashboard/delete-account", { method: "POST", body: JSON.stringify({ confirmEmail: mail(uid) }), headers: { "content-type": "application/json" } }),
    );
  };
  const result = (x: { c: string; contact: string }) =>
    resultRoute.POST(
      new NextRequest("http://localhost/api/agent/campaign-result", {
        method: "POST",
        body: JSON.stringify({ campaignId: x.c, contactId: x.contact, outcome: "no_answer" }),
        headers: { "content-type": "application/json", "x-internal-secret": "mock-internal-secret" },
      }),
    );

  // ── 1. A campaign result, then the deletion ───────────────────────────
  {
    const uid = await account(1);
    const x = await campaign(1, uid);
    const before = await deadlocks();
    const [r, d] = await withTrigger("BEFORE INSERT", "campaign_calls", "mock_wait()", async () => {
      const first = settle(result(x));
      await waiting();
      return Promise.all([first, settle(del(uid))]);
    });
    assert.equal(r.e, undefined, `the result: ${r.e}`);
    assert.equal(r.v!.status, 200);
    assert.equal(d.e, undefined, `the deletion: ${d.e}`);
    assert.equal(d.v!.status, 200);
    assert.equal(await userThere(uid), 0);
    assert.equal((await deadlocks()) - before, 0, "no lock conflict");
    console.log("ok: 1. a campaign result, then the deletion: both succeed, no lock conflict");
  }

  {
    const uid = await account(7);
    await db.execute(sql`UPDATE users SET role = 'admin' WHERE id = ${uid}`); // campaigns are admin-only today
    const x = await campaign(7, uid);
    const before = await deadlocks();
    g.__delacctSession = { user: { id: uid, email: mail(uid) } };
    const [r, d] = await withTrigger("BEFORE INSERT", "campaign_calls", "mock_wait()", async () => {
      const first = settle(result(x));
      await waiting();
      const drop = campaignRoute.DELETE(new NextRequest(`http://localhost/api/dashboard/campaigns/${x.c}`, { method: "DELETE" }), { params: Promise.resolve({ id: x.c }) });
      return Promise.all([first, settle(drop)]);
    });
    assert.equal(r.e, undefined, `the result: ${r.e}`);
    assert.equal(r.v!.status, 200);
    assert.equal(d.e, undefined, `the campaign's deletion: ${d.e}`);
    assert.equal(d.v!.status, 200);
    assert.equal(await n(sql`SELECT count(*)::int AS n FROM campaigns WHERE id = ${x.c}`), 0);
    assert.equal(await userThere(uid), 1);
    assert.equal((await deadlocks()) - before, 0, "no lock conflict");
    console.log("ok: 1. a campaign result, then the deletion of the campaign: both succeed, no lock conflict");
  }

  // ── 2. The deletion, then a campaign result ───────────────────────────
  {
    const uid = await account(2);
    const x = await campaign(2, uid);
    const before = await deadlocks();
    const [d, r] = await withTrigger("BEFORE DELETE", "users", "mock_wait()", async () => {
      const first = settle(del(uid));
      await waiting();
      return Promise.all([first, settle(result(x))]);
    });
    assert.equal(d.e, undefined, `the deletion: ${d.e}`);
    assert.equal(d.v!.status, 200);
    assert.equal(await userThere(uid), 0);
    assert.ok(r.e || r.v!.status === 200, "the result is refused, or was taken before the account went");
    assert.equal(await n(sql`SELECT count(*)::int AS n FROM campaign_calls WHERE user_id = ${uid}`), 0);
    assert.equal((await deadlocks()) - before, 0, "no lock conflict");
    console.log("ok: 2. the deletion, then a campaign result: the account gone, nothing left of the result");
  }

  // ── 3. Postgres stops the deletion once: it runs again ────────────────
  {
    const uid = await account(3);
    const x = await campaign(3, uid);
    const SID = "PNmocklockorder03";
    await db.execute(sql`INSERT INTO phone_numbers (user_id, phone_number, label, twilio_sid) VALUES (${uid}, '+15550100003', 'Mock', ${SID})`);
    (fake.owned ??= []).push({ sid: SID, phoneNumber: "+15550100003", friendlyName: "mock" });
    const callsBefore = fake.calls.length;
    const before = await deadlocks();
    const triesBefore = await tries();
    const other = postgres(url!, { max: 1, prepare: false });
    const warned: string[] = [];
    const warn = console.warn;
    console.warn = (...a: unknown[]) => void warned.push(a.join(" "));
    const d = await withTrigger("BEFORE DELETE", "users", "mock_count()", async () => {
      const gone = await other.begin(async (tx) => {
        await tx`SET LOCAL deadlock_timeout = '30s'`; // so the deletion is the one stopped
        await tx`SELECT id FROM campaign_contacts WHERE id = ${x.contact} FOR UPDATE`;
        const started = settle(del(uid));
        for (let i = 0; i < 300 && !(await n(sql`SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock'`)); i++) await new Promise((r) => setTimeout(r, 10));
        await tx`SELECT id FROM users WHERE id = ${uid} FOR KEY SHARE`;
        return { started };
      });
      return gone.started;
    });
    console.warn = warn;
    await other.end();
    assert.deepEqual(warned.filter((l) => l.startsWith("[account-deletion]")), ["[account-deletion] try 1 stopped (40P01), trying again"], "one line, a count and a code");
    assert.equal(d.e, undefined, `the deletion: ${d.e}`);
    assert.equal(d.v!.status, 200);
    assert.equal(await userThere(uid), 0);
    assert.equal((await deadlocks()) - before, 1, "one lock conflict (the presence control of cases 1, 2 and 5)");
    assert.equal((await tries()) - triesBefore, 2, "the transaction ran twice");
    assert.deepEqual(fake.calls.slice(callsBefore), [`release ${SID}`, "trunk- +15550100003"], "one release, one trunk removal");
    console.log("ok: 3. stopped once for a lock conflict: the transaction runs again, the provider is called once");
  }

  // ── 4. How many tries, for which error ────────────────────────────────
  for (const [k, code, expected] of [
    [4, "40P01", 4],
    [5, "40001", 4],
    [6, "23514", 1],
  ] as const) {
    const uid = await account(k);
    const before = await tries();
    const d = await withTrigger("BEFORE DELETE", "users", `mock_raise('${code}')`, () => settle(del(uid)));
    assert.equal(d.v?.status, 500, `${code}: refused`);
    assert.deepEqual(await d.v!.json(), { error: "deletion_undone" }, `${code}: nothing was deleted, and it says so`);
    assert.equal((await tries()) - before, expected, `${code}: ${expected} tries`);
    assert.equal(await userThere(uid), 1);
  }
  console.log("ok: 4. a lock conflict: 4 tries, then deletion_undone; another error: 1 try");

  // ── 5. A payment and the deletion, in both orders ─────────────────────
  const PERSONAL = { ClientName: "Mock", ClientLName: "Payer", L4digit: "9876", Token: "mock-token", UserId: "987654321", email: "payer@example.test" };
  let k = 10;
  const { closeWithoutAccount } = await import("../../lib/payment-return");
  const { paymentDeletedAccountDeps } = await import("../../lib/payment-deleted-account");
  const told: Array<{ key: string; subject: string; body: string }> = [];
  paymentDeletedAccountDeps.alert = async (a) => (told.push(a), true);
  // "refused": the confirmed amount is not the order's: it is closed as failed.
  for (const kind of ["plan", "products", "refused"] as const) {
    // "between": the deletion has the account, not yet its orders.
    for (const first of ["payment", "deletion", "between"] as const) {
      const name = `${kind} order, the ${first} first`;
      const uid = await account(++k);
      const order = id(0x4000 + k);
      const lines = kind === "products" ? JSON.stringify([{ kind: "base", product: "reception", period: "monthly", amount: 89 }]) : null;
      await db.execute(sql`INSERT INTO payment_orders (id, user_id, plan_key, period, currency, coin, expected_amount, status, expires_at, products)
        VALUES (${order}, ${uid}, 'global', 'monthly', 'EUR', '3', 89, 'pending', now() + interval '1 day', ${lines}::jsonb)`);
      mock.verifyAnswers[order] = { CCode: "0", Id: `mock-txn-${k}`, Order: order, Amount: kind === "refused" ? "88" : "89", Coin: "3", ...PERSONAL };
      const pay = () => callback.GET(new NextRequest(`http://localhost/api/dashboard/hyp/callback?locale=fr&${mock.hypReturn(order)}`));
      const before = await deadlocks();
      const [p, d] =
        first === "payment"
          ? await withTrigger("AFTER UPDATE", kind === "refused" ? "payment_orders" : "users", "mock_wait()", async () => {
              const a = settle(pay());
              await waiting();
              return Promise.all([a, settle(del(uid))]);
            })
          : await withTrigger(first === "between" ? "BEFORE UPDATE" : "BEFORE DELETE", first === "between" ? "payment_orders" : "users", "mock_wait()", async () => {
              const b = settle(del(uid));
              await waiting();
              const a = settle(pay());
              return Promise.all([a, b]);
            }, first === "between" ? "STATEMENT" : "ROW");
      assert.equal(d.e, undefined, `${name}: the deletion: ${d.e}`);
      assert.equal(d.v!.status, 200, name);
      assert.equal(p.e, undefined, `${name}: the payment: ${p.e}`);
      assert.equal(await userThere(uid), 0, name);
      const [o] = await rows<{ status: string; user_id: string | null; hyp_transaction_id: string | null; raw_response: unknown }>(
        sql`SELECT status, user_id, hyp_transaction_id, raw_response FROM payment_orders WHERE id = ${order}`,
      );
      assert.deepEqual([o!.status, o!.user_id, o!.hyp_transaction_id], kind === "refused" || first !== "payment" ? ["failed", null, null] : ["paid", null, `mock-txn-${k}`], name);
      assert.deepEqual(
        o!.raw_response,
        first === "payment" ? null : { CCode: "0", Id: `mock-txn-${k}`, Amount: kind === "refused" ? "88" : "89", Coin: "3" },
        `${name}: the accounting fields at most`,
      );
      const alerts = told.filter((a) => a.body.includes(order));
      if (kind !== "refused") {
        const page = await p.v!.text();
        assert.ok(page.includes(first === "payment" ? "billing?paid=1" : "login?payment=account_gone"), `${name}: ${page}`);
        assert.equal(alerts.length, first === "payment" ? 0 : 1, `${name}: alerts`);
      }
      for (const a of alerts) {
        assert.equal(a.key, `payment_for_deleted_account:${order}`);
        for (const v of [uid, `mock-txn-${k}`, ...Object.values(PERSONAL)]) assert.ok(!`${a.subject} ${a.body}`.includes(v), `${name}: the alert carries ${v}`);
      }
      if (kind !== "refused" && first === "payment") {
        // The same payment again, its order paid and its account gone since.
        await closeWithoutAccount({ id: order, expectedAmount: 89, currency: "EUR" }, mock.verifyAnswers[order]!);
        assert.equal((await rows<{ status: string }>(sql`SELECT status FROM payment_orders WHERE id = ${order}`))[0]!.status, "paid", name);
        assert.equal(told.filter((a) => a.body.includes(order)).length, 0, `${name}: nothing is told`);
      }
      assert.equal((await deadlocks()) - before, 0, `${name}: no lock conflict`);
      console.log(`ok: 5. ${name}: both finish, no lock conflict, the order kept`);
    }
  }

  // ── 7. A number deleted elsewhere, beside its release or the deletion ──
  const { releaseClaim } = await import("../../lib/connectors/number-claims");
  for (const [k, what] of [
    [71, "its release"],
    [72, "the account's deletion"],
  ] as const) {
    const uid = await account(k);
    const [num, claim] = [id(0x4000 + k), id(0x5000 + k)];
    const e164 = `+155501000${k}`;
    const SID = `PNmocklockorder${k}`;
    await db.execute(sql`INSERT INTO phone_numbers (id, user_id, phone_number, label, twilio_sid) VALUES (${num}, ${uid}, ${e164}, 'Mock', ${SID})`);
    await db.execute(sql`INSERT INTO connector_number_claims (id, user_id, site, idempotency_key, e164, country_code, provider, twilio_sid, phone_number_id, status)
      VALUES (${claim}, ${uid}, 'reception', ${`mock-${k}`}, ${e164}, 'US', 'twilio', ${SID}, ${num}, 'releasing')`);
    (fake.owned ??= []).push({ sid: SID, phoneNumber: e164, friendlyName: "mock" });
    const before = await deadlocks();
    const other = postgres(url!, { max: 1, prepare: false });
    const { started } = await other.begin(async (tx) => {
      await tx`SET LOCAL deadlock_timeout = '30s'`; // so ours is the one stopped
      await tx`SELECT id FROM phone_numbers WHERE id = ${num} FOR UPDATE`;
      const started = settle<unknown>(k === 71 ? releaseClaim(claim) : del(uid).then((r) => r.status));
      let held = 0;
      for (let i = 0; i < 300 && !held; i++) {
        held = await n(sql`SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock'`);
        if (!held) await new Promise((r) => setTimeout(r, 10));
      }
      assert.ok(held, `presence: ${what} waits for the number`);
      await tx`DELETE FROM phone_numbers WHERE id = ${num}`;
      return { started };
    });
    const r = await started;
    await other.end();
    assert.deepEqual([r.e, r.v], [undefined, k === 71 ? "released" : 200], what);
    assert.equal((await deadlocks()) - before, 0, `${what}: no lock conflict`);
    assert.deepEqual((await rows<{ status: string }>(sql`SELECT status FROM connector_number_claims WHERE id = ${claim}`)).map((x) => x.status), ["released"]);
  }
  console.log("ok: 7. a number deleted elsewhere beside its release or its account's deletion: no lock conflict");

  // ── 6. An ordinary edit doesn't hold a result back ────────────────────
  {
    const uid = await account(8);
    const x = await campaign(8, uid);
    // Another contact still waits: the result doesn't complete the campaign (that write does wait for the edit).
    await db.execute(sql`INSERT INTO campaign_contacts (campaign_id, user_id, phone_number) VALUES (${x.c}, ${uid}, '+15550100008')`);
    const other = postgres(url!, { max: 1, prepare: false });
    const seen = await other.begin(async (tx) => {
      await tx`UPDATE users SET display_name = 'Edited' WHERE id = ${uid}`;
      await tx`UPDATE campaigns SET name = 'Edited' WHERE id = ${x.c}`;
      const r = settle(result(x));
      const late = new Promise<"waits">((ok) => setTimeout(() => ok("waits"), 5000));
      return { r, first: await Promise.race([r.then(() => "answered" as const), late]) };
    });
    await other.end();
    const r = await seen.r;
    assert.equal(seen.first, "answered", "the result waited for the edit");
    assert.equal(r.e, undefined, `the result: ${r.e}`);
    assert.equal(r.v!.status, 200);
    console.log("ok: 6. a campaign result doesn't wait for an ordinary edit of the account or of the campaign");
  }
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
