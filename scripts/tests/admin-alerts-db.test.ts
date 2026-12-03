// GET /api/admin/alerts through the REAL handler, against a real Postgres.
// Alerts are produced by the REAL alertAdmins (lib/alerts.ts) with injected
// senders and DISTINCTIVE mock recipients (emails + WhatsApp numbers): none of
// them may appear in the JSON. Also: signed out 401, tenant 403, admin 200,
// newest first, since / key / limit filters and bounds, and the internal
// INTERNAL_SECRET route still answers its own shape. Mock data only.
// Runs only when ADMIN_ALERTS_DB_URL points at a THROWAWAY, migrated database
// (scripts/admin-alerts-db.sh starts one and maps "@/auth" to a test session
// stub); otherwise skipped, so plain `npm test` never touches a DB.

import assert from "node:assert/strict";

const url = process.env.ADMIN_ALERTS_DB_URL;
if (!url) {
  console.log("SKIPPED admin-alerts-db (set ADMIN_ALERTS_DB_URL to a throwaway Postgres)");
  process.exit(0);
}
process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "test-internal-secret-alerts";

const MAIL_A = "zelda.alertee@example.com";
const MAIL_B = "omar.alertee@example.org";
const WA_A = "+15550177441";
const WA_B = "whatsapp:+15550177442";
const BODY = "Body detail that must never be listed: zz-body-marker";

type Alert = {
  at: string;
  key: string;
  subject: string;
  severity: string;
  accountId?: string;
  delivered: { email: boolean; whatsapp: boolean };
};

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { setTestSession } = await import("./helpers/auth-session-stub");
  const { GET } = await import("../../app/api/admin/alerts/route");
  const { GET: internalGET } = await import("../../app/api/admin/internal-recent-events/route");
  const { alertAdmins } = await import("../../lib/alerts");

  const exec = (q: ReturnType<typeof sql>) => db.execute(q);
  await exec(sql`DELETE FROM events`);
  await exec(sql`DELETE FROM app_settings WHERE key = 'admin_alert_ledger'`);
  await exec(sql`DELETE FROM users`);

  const TENANT = "00000000-0000-4000-8000-00000000000a";
  const ADMIN = "00000000-0000-4000-8000-0000000000ad";
  await exec(sql`INSERT INTO users (id, email, password_hash, role) VALUES (${TENANT}, 'tenant@example.com', 'x', 'user')`);
  await exec(sql`INSERT INTO users (id, email, password_hash, role) VALUES (${ADMIN}, 'admin@example.com', 'x', 'admin')`);

  // Real alertAdmins, mock senders: A email ok + WA fails; B email fails + WA ok.
  const sent: string[] = [];
  const deps = (emailOk: boolean, waOk: boolean) => ({
    emailRecipients: async () => [MAIL_A, MAIL_B],
    whatsappRecipients: async () => [WA_A, WA_B],
    sendEmail: async (to: string) => { sent.push(to); return { ok: emailOk }; },
    sendWhatsApp: async (to: string) => { sent.push(to); return waOk; },
  });
  assert.equal(
    await alertAdmins({ key: "openai_key_invalid", subject: "OpenAI API key rejected", body: BODY, dedupMs: 60_000 }, deps(true, false)),
    true,
  );
  await exec(sql`UPDATE events SET created_at = now() - interval '3 hours'`);
  assert.equal(
    await alertAdmins(
      { key: "trial_signup:mock-1", subject: "New trial signup", body: `${BODY} ${MAIL_A} ${WA_A}`, dedupMs: 60_000, severity: "warning" },
      { ...deps(false, true), now: () => new Date("2026-12-01T12:00:00+02:00").getTime() },
    ),
    true,
  );
  await exec(sql`UPDATE events SET created_at = now() - interval '2 hours' WHERE metadata->>'key' = 'trial_signup:mock-1'`);
  assert.equal(
    await alertAdmins({ key: "trial_signup:mock-2", subject: "New trial signup", body: BODY, dedupMs: 60_000 }, deps(true, true)),
    true,
  );
  assert.ok(sent.includes(MAIL_A) && sent.includes(WA_B), "the mock recipients were really used");
  // Noise that must not be listed: another event, older alert row from the dedup path.
  await exec(sql`INSERT INTO events (level, source, event, message, metadata)
                 VALUES ('warn', 'web', 'something_else', 'Not an alert', '{"key":"openai_key_invalid"}'::jsonb)`);

  const call = async (as: string | null, qs = "") => {
    setTestSession(as);
    return GET(new NextRequest(`http://localhost/api/admin/alerts${qs}`));
  };
  const alertsOf = async (qs = "") => {
    const res = await call(ADMIN, qs);
    assert.equal(res.status, 200, `admin ${qs}: status`);
    const text = await res.text();
    return { text, alerts: (JSON.parse(text) as { alerts: Alert[] }).alerts };
  };

  // Auth.
  assert.equal((await call(null)).status, 401, "signed out → 401");
  assert.equal((await call(TENANT)).status, 403, "tenant → 403");

  // Shape + order (newest first).
  const all = await alertsOf();
  assert.deepEqual(all.alerts.map((a) => a.key), ["trial_signup:mock-2", "trial_signup:mock-1", "openai_key_invalid"]);
  const [newest, middle, oldest] = all.alerts;
  assert.deepEqual(Object.keys(oldest).sort(), ["at", "delivered", "key", "severity", "subject"]);
  assert.equal(oldest.subject, "OpenAI API key rejected");
  assert.equal(oldest.severity, "critical");
  assert.deepEqual(oldest.delivered, { email: true, whatsapp: false });
  assert.equal(middle.severity, "warning");
  assert.deepEqual(middle.delivered, { email: false, whatsapp: true });
  assert.deepEqual(newest.delivered, { email: true, whatsapp: true });
  assert.ok(Date.parse(newest.at) > Date.parse(middle.at) && Date.parse(middle.at) > Date.parse(oldest.at));

  // No recipient, no phone, no email, no body in the JSON.
  for (const secret of [MAIL_A, MAIL_B, WA_A, WA_B, "0177441", "0177442", "alertee", "zz-body-marker", "admin@example.com"]) {
    assert.ok(!all.text.includes(secret), `no ${secret} in the JSON: ${all.text}`);
  }
  assert.ok(!/@/.test(all.text), `no address at all: ${all.text}`);
  assert.ok(!/recipients|failed/i.test(all.text), "no counts / metadata");

  // Filters.
  const since = new Date(Date.now() - 150 * 60 * 1000).toISOString();
  assert.deepEqual((await alertsOf(`?since=${encodeURIComponent(since)}`)).alerts.map((a) => a.key), [
    "trial_signup:mock-2",
    "trial_signup:mock-1",
  ]);
  assert.deepEqual((await alertsOf("?key=trial_signup")).alerts.map((a) => a.key), ["trial_signup:mock-2", "trial_signup:mock-1"]);
  assert.deepEqual((await alertsOf("?key=openai")).alerts.map((a) => a.key), ["openai_key_invalid"]);
  assert.equal((await alertsOf("?key=%25")).alerts.length, 0, "the key prefix is literal (no LIKE wildcard)");
  assert.deepEqual((await alertsOf("?limit=1")).alerts.map((a) => a.key), ["trial_signup:mock-2"]);
  assert.equal((await alertsOf("?limit=0")).alerts.length, 1, "limit floor 1");
  assert.equal((await call(ADMIN, "?since=not-a-date")).status, 400, "bad since → 400");
  assert.equal((await call(ADMIN, `?key=${"k".repeat(201)}`)).status, 400, "key prefix too long → 400");

  // Limit bounds: default 50, max 200.
  await exec(sql`INSERT INTO events (level, source, event, message, metadata, created_at)
                 SELECT 'warn', 'web', 'admin_alert_sent', 'Alerte admin « Bulk ' || g || ' » → 1 destinataire(s)',
                        jsonb_build_object('key', 'bulk:' || g, 'severity', 'critical', 'recipients', 1, 'failed', 0),
                        now() - interval '5 hours' - g * interval '1 second'
                   FROM generate_series(1, 205) g`);
  assert.equal((await alertsOf("?key=bulk")).alerts.length, 50, "default limit 50");
  assert.equal((await alertsOf("?key=bulk&limit=999")).alerts.length, 200, "limit capped at 200");
  assert.equal((await alertsOf("?key=bulk&limit=999")).alerts[0].subject, "Bulk 1", "bulk: newest first");

  // The internal route: same gate, same shape as before.
  const ireq = (h: Record<string, string>, qs = "") =>
    new NextRequest(`http://localhost/api/admin/internal-recent-events${qs}`, { headers: h });
  assert.equal((await internalGET(ireq({}))).status, 401, "internal: no secret → 401");
  const ires = await internalGET(ireq({ "x-internal-secret": "test-internal-secret-alerts" }, "?source=web&level=warn&limit=3"));
  assert.equal(ires.status, 200);
  const ijson = (await ires.json()) as { events: Array<Record<string, unknown>>; count: number; serverTime: string };
  assert.deepEqual(Object.keys(ijson).sort(), ["count", "events", "serverTime"]);
  assert.equal(ijson.count, 3);
  assert.equal(ijson.events[0]["event"], "something_else", "internal: newest first, all events");
  for (const k of ["id", "userId", "level", "source", "event", "message", "metadata", "createdAt"])
    assert.ok(k in ijson.events[0], `internal: row has ${k}`);
  const isince = await internalGET(
    ireq({ "x-internal-secret": "test-internal-secret-alerts" }, `?since=${encodeURIComponent(since)}&limit=500`),
  );
  assert.equal(((await isince.json()) as { count: number }).count, 3, "internal: since filter");
  const ibadsince = await internalGET(ireq({ "x-internal-secret": "test-internal-secret-alerts" }, "?since=junk&level=error"));
  assert.equal(((await ibadsince.json()) as { count: number }).count, 0, "internal: bad since ignored, level filter applied");

  console.log("admin-alerts-db: OK");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
