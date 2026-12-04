// The campaign import route is CSV only, through the REAL route handler
// against a THROWAWAY Postgres. Only the session is a test double (the
// campaigns-plan-gate module hooks). An .xlsx (real ZIP magic bytes, mock
// file), an .xls (OLE bytes) and an .xlsx renamed to .csv → 400 csv_only with
// the message in the account's language (fr / en / he); nothing written.
// A CSV upload → 200 { headers, rows } as before.
// Run with:  bash scripts/campaign-import-csv-only-db.sh
// Skipped in a plain `npm test`. Mock data only (example.test, +1555 numbers).

import assert from "node:assert/strict";

const url = process.env.CSVONLY_DB_URL;
if (!url) {
  console.log("SKIPPED campaign-import-csv-only-db (run bash scripts/campaign-import-csv-only-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO)/.test(k))) throw new Error("refusing to run with LiveKit/Twilio env set");
if (!(globalThis as { __campgateHooks?: boolean }).__campgateHooks) throw new Error("module hooks missing: run through scripts/campaign-import-csv-only-db.sh");
process.env.DATABASE_URL = url;

const g = globalThis as { __campgateSession?: { user: { id: string; email?: string } } | null };
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ACCOUNTS = { fr: id(0xa1), en: id(0xa2), he: id(0xa3) } as const;
const TENANT_HE = id(0xb1); // a non-admin tenant in Hebrew, imported for by the French admin
const MESSAGES = { fr: "Importez un fichier CSV.", en: "Upload a CSV file.", he: "העלו קובץ CSV." } as const;

const ZIP = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00, 0x08, 0x00, 0x00, 0x00]);
const OLE = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00, 0x00, 0x00]);
const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const imp = await import("../../app/api/dashboard/campaigns/[id]/import/route");
  const exec = (q: ReturnType<typeof sql>) => db.execute(q);
  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await exec(q)) as unknown as unknown[] | { rows: unknown[] };
    return (Array.isArray(r) ? r : r.rows) as Record<string, unknown>[];
  };

  await exec(sql`DELETE FROM users`);
  for (const [locale, uid] of Object.entries(ACCOUNTS)) {
    await exec(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, locale, email_verified)
      VALUES (${uid}, ${`admin-${locale}@example.test`}, 'x', 'admin', 'essential', ${locale}, true)`);
    await exec(sql`INSERT INTO campaigns (id, user_id, name, status, from_number)
      VALUES (${uid}, ${uid}, 'Mock campaign', 'draft', '+15550100001')`);
  }
  await exec(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, locale, email_verified)
    VALUES (${TENANT_HE}, 'tenant-he@example.test', 'x', 'user', 'global', 'he', true)`);
  await exec(sql`INSERT INTO campaigns (id, user_id, name, status, from_number)
    VALUES (${TENANT_HE}, ${TENANT_HE}, 'Mock campaign', 'draft', '+15550100002')`);

  const snapshot = async () =>
    JSON.stringify([
      await rows(sql`SELECT count(*)::int AS n FROM campaign_contacts`),
      await rows(sql`SELECT id, name, status, updated_at FROM campaigns ORDER BY id`),
    ]);

  const upload = async (session: string, cid: string, file: File, qs = "") => {
    g.__campgateSession = { user: { id: session, email: `${session}@example.test` } };
    const fd = new FormData();
    fd.append("file", file);
    const req = new NextRequest(`http://localhost/api/dashboard/campaigns/${cid}/import${qs}`, { method: "POST", body: fd });
    const res = await imp.POST(req, { params: Promise.resolve({ id: cid }) });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  const before = await snapshot();
  let n = 0;
  for (const [locale, uid] of Object.entries(ACCOUNTS) as [keyof typeof MESSAGES, string][]) {
    const refused = [
      new File([ZIP], "mock.xlsx", { type: XLSX_TYPE }),
      new File([OLE], "mock.xls", { type: "application/vnd.ms-excel" }),
      new File([ZIP], "mock.csv", { type: "text/csv" }), // a renamed workbook: the content sniff
    ];
    for (const f of refused) {
      const r = await upload(uid, uid, f);
      assert.equal(r.status, 400, `${locale} ${f.name}`);
      assert.deepEqual(r.body, { error: "csv_only", message: MESSAGES[locale] }, `${locale} ${f.name}`);
      n++;
    }
    const ok = await upload(uid, uid, new File(["phone,name\n+15550109002,Mock B\n"], "mock.csv", { type: "text/csv" }));
    assert.equal(ok.status, 200, `${locale} csv`);
    assert.deepEqual(ok.body, { headers: ["phone", "name"], rows: [["+15550109002", "Mock B"]] });
    n++;
  }
  // An admin importing for a tenant: the TARGET account's language.
  const asTenant = await upload(ACCOUNTS.fr, TENANT_HE, new File([ZIP], "mock.xlsx", { type: XLSX_TYPE }), `?asUserId=${TENANT_HE}`);
  assert.deepEqual([asTenant.status, asTenant.body], [400, { error: "csv_only", message: MESSAGES.he }]);
  n++;

  // The import route never writes (CSV included); a refusal writes nothing either.
  assert.equal(await snapshot(), before, "nothing written");
  console.log(`campaign-import-csv-only-db: ${n} uploads checked, nothing written`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
