// The GLOBAL daily cap on connector-number purchases + the admin alerts
// (lib/connectors/number-cap.ts), against a THROWAWAY Postgres, through the
// real claim route, CONNECTOR_NUMBERS=dry (+1555 mock numbers, never a real
// purchase), CONNECTOR_NUMBER_DAILY_CAP=3:
//   1. the window: a claim 25 h old, a failed claim with no SID (nothing
//      bought) → not counted; a released claim and a failed one WITH a SID (a
//      rolled-back real purchase) → counted; at cap-1 → 201 + exactly ONE
//      purchase alert (number_purchased:<claimId>, the number masked, the
//      count "3 / 3", trial, the site, the country; never the full number,
//      never an e-mail);
//   2. at the cap → 409 daily_purchase_cap, NO purchase call, no claim row,
//      the connector numberless; two refusals → ONE cap-hit alert delivered
//      (number_cap_hit:<hour>, the real alertAdmins ledger dedups the second),
//      delivered at 03:00 Israel (critical: any hour);
//   3. an ADMIN account at the cap → 201 (counted, never blocked), its alert
//      says "4 / 3", admin; raised at 03:00 it waits (info: not delivered);
//   4. the race: two claims from two accounts at cap-1, at once → exactly one
//      201, one 409 daily_purchase_cap, ONE purchase (the advisory lock);
//   5. a failing alert never fails the claim (fail-open) → 201.
// Provoked DB states (declared): filler claims inserted directly for the FILL
// account (active / released / failed with and without a SID), one with
// created_at 25 h back; between parts, every claim's created_at moved 25 h
// back (the window frees up) and two fresh active filler claims inserted
// (cap-1 again).
// Plain `npm test` skips it. Run it with:  bash scripts/connector-number-cap-db.sh
// Only a 127.0.0.1/localhost URL; DATABASE_URL never read from the shell.
// Mock data only (example.test, +1555).

import assert from "node:assert/strict";
import dns from "node:dns";

import { fakeState } from "./fixtures/connector-numbers/fake-state";

const url = process.env.CONNECTOR_NUMBERS_DB_TEST_URL;
if (!url) {
  console.log("skip: connector number cap DB part (no CONNECTOR_NUMBERS_DB_TEST_URL — see scripts/connector-number-cap-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|PRODUCT_ORDERS|^CONNECTORS_WRITE$|^CONNECTOR_NUMBERS$|SECRETS_KEY|TAMARAVOX|ADMIN_ALERT/i.test(k))) {
  throw new Error("refusing to run with provider env or product flags set");
}
if (!(globalThis as { __connectorNumbersHooks?: boolean }).__connectorNumbersHooks) throw new Error("module hooks missing: run through scripts/connector-number-cap-db.sh");
process.env.DATABASE_URL = url;
process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.SECRETS_KEY_ID = "mocktest";
process.env.CLIENT_AGENT = "all";
process.env.CONNECTORS_WRITE = "on";
process.env.CONNECTOR_NUMBERS = "dry";
process.env.CONNECTOR_NUMBER_DAILY_CAP = "3";

const network: string[] = [];
globalThis.fetch = (async (input: string | URL | Request) => {
  const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  network.push(u);
  throw new Error(`test: no network (${u})`);
}) as typeof fetch;
(dns.promises as { lookup: unknown }).lookup = async (hostname: string) => {
  if (hostname.endsWith(".example.com")) return [{ address: "8.8.4.4", family: 4 }];
  throw new Error("test: no DNS");
};

const fake = fakeState();
const g = globalThis as { __campgateSession?: { user: { id: string; email?: string } } | null };
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const key = (n: number) => `00000000-0000-4000-a000-${n.toString(16).padStart(12, "0")}`;
const MOCK = (i: number) => `+1555972${String(i).padStart(4, "0")}`;

const ADMIN = id(0xad);
const FILL = id(0x60); // owns the filler claims (provoked)
const A = [id(0x61), id(0x62), id(0x63), id(0x64), id(0x65), id(0x66)]; // trialing vox accounts

type Json = Record<string, unknown> & { error?: string };
type Sent = { key: string; subject: string; body: string; severity?: string };

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { alertAdmins } = await import("../../lib/alerts");
  const claimRoute = await import("../../app/api/dashboard/connectors/numbers/claim/route");
  // The claim needs propose's offer token: these suites claim without proposing (fixtures/connector-numbers/offer.ts).
  const { offerFor, withOffer } = await import("./fixtures/connector-numbers/offer");
  const collection = await import("../../app/api/dashboard/connectors/route");
  const { numberClaimDeps } = await import("../../lib/connectors/number-claims");
  const { claimNumber } = await import("../../lib/connectors/numbers");
  const { setCapAfterCountForTests } = await import("../../lib/connectors/number-cap");
  const { dryProvider } = await import("../../lib/phone/dry-provider");

  // Purchases, recorded on top of the dry provider (never a real one).
  const bought: string[] = [];
  numberClaimDeps.provider = async (kind) => {
    assert.equal(kind, "dry", "only the dry provider is ever asked");
    return { ...dryProvider, purchase: async (a) => (bought.push(a.phoneNumber), dryProvider.purchase(a)) };
  };
  // Every alert the claim raises (attempted) + what the REAL alertAdmins
  // delivers (its ledger dedups; a fixed daytime clock: never quiet hours).
  const attempted: Sent[] = [];
  const delivered: Sent[] = [];
  let alertThrows = false;
  const DAYTIME = Date.parse("2026-12-03T10:00:00Z"); // 12:00 in Israel
  const NIGHT = Date.parse("2026-12-04T01:00:00Z"); // 03:00 in Israel: quiet hours
  let clock = DAYTIME;
  // The cap-hit key's hour at a FIXED instant (never the wall clock: two refusals never straddle an hour).
  numberClaimDeps.now = () => new Date(DAYTIME);
  numberClaimDeps.alert = async (a) => {
    attempted.push({ key: a.key, subject: a.subject, body: a.body, severity: a.severity });
    if (alertThrows) throw new Error("test: the alert channel is down");
    return alertAdmins(a, {
      emailRecipients: async () => ["ops@example.test"],
      whatsappRecipients: async () => [],
      sendEmail: async (_to, msg) => (delivered.push({ key: a.key, subject: msg.subject, body: msg.body }), { ok: true }),
      sendWhatsApp: async () => true,
      now: () => clock,
    });
  };

  const rows = async <T>(q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown;
    return (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as T[];
  };
  const n = async (q: ReturnType<typeof sql>) => Number((await rows<{ n: number }>(q))[0].n);
  const as = (uid: string) => {
    g.__campgateSession = { user: { id: uid, email: `${uid.slice(-4)}@example.test` } };
  };
  const res = async (r: Response) => {
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : null) as Json };
  };
  const claim = async (body: unknown) =>
    res(
      await claimRoute.POST(
        new NextRequest("http://localhost/api/dashboard/connectors/numbers/claim", {
          method: "POST",
          body: JSON.stringify(withOffer(g.__campgateSession!.user.id, body)),
          headers: { "content-type": "application/json" },
        }),
      ),
    );
  /** A numberless connector of the session's account. */
  const draft = async (k: number) => {
    const r = await res(
      await collection.POST(
        new NextRequest("http://localhost/api/dashboard/connectors", {
          method: "POST",
          body: JSON.stringify({ name: `Bot ${k}`, url: `https://bot${k}.example.com/hook`, mode: "lead" }),
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    assert.equal(r.status, 201, `numberless create → 201 (${JSON.stringify(r.body)})`);
    return (r.body.connector as Json).id as string;
  };
  const claimFor = (connectorId: string, e164: string, k: number) => claim({ e164, country: "IL", idempotencyKey: key(k), connectorId });
  const phoneOf = async (cid: string) => (await rows<{ p: string | null }>(sql`SELECT phone_number_id AS p FROM connectors WHERE id = ${cid}`))[0].p;
  const claimsOf = (uid: string) => n(sql`SELECT count(*) AS n FROM connector_number_claims WHERE user_id = ${uid}`);
  const filler = (k: number, status: string, sid = "", hoursAgo = 0) =>
    db.execute(sql`INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, twilio_sid, status, created_at)
      VALUES (${FILL}, 'vox', ${key(0x900 + k)}, ${MOCK(900 + k)}, 'IL', 'twilio', ${sid}, ${status}, now() - make_interval(hours => ${hoursAgo}::int))`);
  /** The window frees up: every claim 25 h back (provoked). */
  const ageAll = () => db.execute(sql`UPDATE connector_number_claims SET created_at = now() - make_interval(hours => 25)`);
  const purchaseAlerts = () => attempted.filter((a) => a.key.startsWith("number_purchased:"));
  const capAlerts = (list: Sent[]) => list.filter((a) => a.key.startsWith("number_cap_hit:"));

  // ── Seed (mock only) ───────────────────────────────────────────────────
  const paidUntil = new Date(Date.now() + 10 * 86400_000).toISOString();
  for (const [uid, role, status] of [[ADMIN, "admin", "active"], [FILL, "user", "active"], ...A.map((u) => [u, "user", "trialing"] as const)] as const) {
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, subscription_period, paid_until, email_verified, locale, site)
      VALUES (${uid}, ${`${uid.slice(-4)}@connector-number-cap.example.test`}, 'x', ${role}, 'premium', ${status}, 'monthly', ${paidUntil}, true, 'fr', 'vox')`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, primary_language) VALUES (${uid}, 'mock', '', 'fr')`);
  }
  await db.execute(sql`UPDATE users SET products = '{"base":"reception_multi","addons":["connect"]}'::jsonb WHERE products IS NULL AND role <> 'admin'`);

  // ── 1. The window + cap-1 → 201 + one masked purchase alert ────────────
  await filler(1, "active", "", 25); // 25 h old: outside the window
  await filler(2, "failed", ""); // the purchase itself failed: nothing bought
  await filler(3, "failed", "PNmockrolledback"); // bought, then rolled back: counted
  await filler(4, "released", "PNmockreleased"); // bought then released: counted
  as(A[0]);
  const c0 = await draft(1);
  const ok0 = await claimFor(c0, MOCK(1), 1);
  assert.equal(ok0.status, 201, `cap-1 (2 counted: the 25 h one and the failed-without-SID one are not) → 201 (${JSON.stringify(ok0.body)})`);
  assert.deepEqual(bought, [MOCK(1)], "one purchase");
  const [claim0] = await rows<{ id: string }>(sql`SELECT id FROM connector_number_claims WHERE user_id = ${A[0]}`);
  assert.equal(purchaseAlerts().length, 1, "exactly one purchase alert");
  const pa = purchaseAlerts()[0];
  assert.deepEqual([pa.key, pa.subject, pa.severity], [`number_purchased:${claim0.id}`, "Connector number purchased", "info"]);
  for (const line of [`Account: ${A[0]}`, "Site: vox", "Plan: trial", "Country: IL", "Number: +*********01", "Purchases in the last 24 h: 3 / 3"]) {
    assert.ok(pa.body.split("\n").includes(line), `the alert says "${line}" (${pa.body})`);
  }
  assert.ok(!pa.body.replace(/\D/g, "").includes(MOCK(1).replace(/\D/g, "").slice(0, 9)), "never the full number (no run of its digits)");
  assert.ok(!/@/.test(pa.body), "no e-mail address in the alert");
  assert.deepEqual(delivered.map((d) => d.key), [pa.key], "…and delivered once (info, daytime)");
  console.log("ok: the 24 h window and the counted statuses; cap-1 → 201 + one alert with the number masked");

  // ── 2. At the cap → 409, no purchase; two refusals → one cap-hit alert ─
  as(A[1]);
  const c1 = await draft(2);
  as(A[2]);
  const c2 = await draft(3);
  clock = NIGHT; // the cap is hit inside quiet hours
  as(A[1]);
  assert.deepEqual(await claimFor(c1, MOCK(2), 2), { status: 409, body: { error: "daily_purchase_cap" } }, "at the cap → 409 daily_purchase_cap");
  as(A[2]);
  assert.deepEqual(await claimFor(c2, MOCK(3), 3), { status: 409, body: { error: "daily_purchase_cap" } }, "still at the cap → 409");
  assert.deepEqual(bought, [MOCK(1)], "no purchase call on a refusal");
  assert.deepEqual([await claimsOf(A[1]), await claimsOf(A[2]), await phoneOf(c1), await phoneOf(c2)], [0, 0, null, null], "no claim row, the connectors numberless");
  assert.equal(capAlerts(attempted).length, 2, "each refusal raises the cap-hit alert…");
  assert.equal(capAlerts(delivered).length, 1, "…delivered ONCE an hour (number_cap_hit:<hour>, deduped by the ledger), INSIDE quiet hours (critical)");
  const ch = capAlerts(delivered)[0];
  assert.match(ch.key, /^number_cap_hit:\d{4}-\d{2}-\d{2}T\d{2}$/);
  assert.equal(capAlerts(attempted)[0].severity, "critical");
  assert.ok(ch.body.includes("3 / 3") && !/@/.test(ch.body), "the count / cap, no e-mail");
  console.log("ok: at the cap → 409 daily_purchase_cap, nothing bought, one cap-hit alert for two refusals");

  // ── 3. An admin at the cap → 201 (counted, never blocked) ──────────────
  as(ADMIN);
  const ca = await draft(4);
  const okA = await claimFor(ca, MOCK(4), 4);
  assert.equal(okA.status, 201, `admin at the cap → 201 (${JSON.stringify(okA.body)})`);
  assert.deepEqual(bought, [MOCK(1), MOCK(4)]);
  const paA = purchaseAlerts().at(-1)!;
  assert.ok(paA.body.includes("Plan: admin") && paA.body.includes("Purchases in the last 24 h: 4 / 3"), `the admin purchase is counted (${paA.body})`);
  assert.ok(!delivered.some((d) => d.key === paA.key), "a purchase alert inside quiet hours waits (info): not delivered");
  clock = DAYTIME;
  as(A[1]);
  assert.equal((await claimFor(c1, MOCK(5), 5)).body.error, "daily_purchase_cap", "the admin's purchase counts against the others");
  console.log("ok: an admin at the cap buys (counted), the others stay refused");

  // ── 4. The race: two claims at cap-1 → exactly one 201 ─────────────────
  await ageAll();
  await filler(5, "active");
  await filler(6, "active");
  as(A[3]);
  const c3 = await draft(6);
  as(A[4]);
  const c4 = await draft(7);
  const before = bought.length;
  // Force the overlap: whoever counts first waits (up to 1.5 s) for the other
  // to count too. Without the lock both count 2 and both buy; with it, the
  // second can't count before the first commits its pending row.
  let arrived = 0;
  let wake: () => void = () => undefined;
  const bothCounted = new Promise<void>((r) => (wake = r));
  setCapAfterCountForTests(async () => {
    if (++arrived >= 2) return wake();
    await Promise.race([bothCounted, new Promise((r) => setTimeout(r, 1500))]);
  });
  // claimNumber itself (the route's gate reads ONE global mock session): two actors at once.
  const race = await Promise.all([
    claimNumber({ userId: A[3] } as never, "dry", { e164: MOCK(6), country: "IL", idempotencyKey: key(6), connectorId: c3, offerToken: offerFor(A[3], c3, MOCK(6)) }),
    claimNumber({ userId: A[4] } as never, "dry", { e164: MOCK(7), country: "IL", idempotencyKey: key(7), connectorId: c4, offerToken: offerFor(A[4], c4, MOCK(7)) }),
  ]);
  const statuses = race.map((r) => r.status).sort();
  assert.deepEqual(statuses, [201, 409], `two at cap-1 → one 201, one 409 (${JSON.stringify(race.map((r) => r.body))})`);
  assert.equal(race.find((r) => r.status === 409)!.body.error, "daily_purchase_cap");
  assert.equal(bought.length - before, 1, "exactly one purchase");
  assert.equal(arrived, 2, "both counted (the second AFTER the first committed)");
  setCapAfterCountForTests(null);
  console.log("ok: the race (two claims at cap-1 at once → one 201, one 409, one purchase)");

  // ── 5. A failing alert never fails the claim ───────────────────────────
  await ageAll();
  as(A[5]);
  const c5 = await draft(8);
  alertThrows = true;
  const ok5 = await claimFor(c5, MOCK(8), 8);
  alertThrows = false;
  assert.equal(ok5.status, 201, "the alert throws → the claim still 201");
  assert.notEqual(await phoneOf(c5), null, "…and its number attached");
  console.log("ok: fail-open (a throwing alert never fails the claim)");

  // No alert ever holds a full number of this suite.
  const all = [...attempted, ...delivered].map((a) => a.body).join("\n");
  for (let i = 1; i <= 8; i++) assert.ok(!all.includes(MOCK(i)), `no alert holds ${MOCK(i)}`);
  assert.deepEqual([fake.loaded, fake.calls, network], [[], [], []], "dry: no Twilio / LiveKit module loaded, no call, no network");
  console.log("connector-number-cap-db: ok");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
