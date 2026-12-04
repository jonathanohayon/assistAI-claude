// G2: the account time zone's write and read paths against a THROWAWAY
// Postgres, through the real routes:
//   PATCH /api/admin/users/[userId] { timeZone } (admin only), the four gate
//   cases:
//     1. other fields pass: a save of `plan` alone → 200, the zone kept;
//     2. an unchanged re-send passes: the same zone again → 200, unchanged;
//     3. a change by a non-admin → 403, nothing written; an invalid name →
//        400 naming `timeZone`, nothing written (not even the plan sent with it);
//     4. a save that OMITS the field keeps the stored zone: an admin
//        (freeUnlimited only) AND a tenant (PUT /api/dashboard/account with
//        developerMode, even when the body carries a `timeZone`: tenants
//        cannot edit it yet);
//   plus: the canonical spelling is stored, "" and null clear it (NULL), and
//   the admin config GET (lib/admin/tenant-config-view.ts, the route's own
//   handler + production loaders) returns user.timeZone.
// The session (@/auth) is a module double. Plain `npm test` skips it. Run it
// with:  bash scripts/account-timezone-db.sh
// Only a 127.0.0.1/localhost URL is accepted; DATABASE_URL is never read from
// the shell. Mock data only (example.com).

import assert from "node:assert/strict";

const url = process.env.ACCOUNT_TZ_DB_TEST_URL;
if (!url) {
  console.log("skip: account time zone DB part (no ACCOUNT_TZ_DB_TEST_URL — see scripts/account-timezone-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (!(globalThis as { __accountTzHooks?: boolean }).__accountTzHooks) throw new Error("module hooks missing: run through scripts/account-timezone-db.sh");
process.env.DATABASE_URL = url;
globalThis.fetch = (async (input: unknown) => {
  throw new Error(`network disabled in account-timezone-db: ${String(input)}`);
}) as typeof fetch;

const g = globalThis as { __campgateSession?: { user: { id: string } } | null };
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ADMIN = id(0x7a0);
const TENANT = id(0x7a1);
const HOST = "app.example.test";

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const adminUser = await import("../../app/api/admin/users/[userId]/route");
  const account = await import("../../app/api/dashboard/account/route");
  const { handleAdminConfigGet } = await import("../../lib/admin/tenant-config-view");
  const { adminConfigGetDeps } = await import("../../lib/admin/tenant-config-deps");

  const exec = (q: ReturnType<typeof sql>) => db.execute(q);
  await exec(sql`DELETE FROM users WHERE id IN (${ADMIN}, ${TENANT})`);
  await exec(sql`INSERT INTO users (id, email, password_hash, role, site, display_name, subscription_status, subscription_plan, email_verified) VALUES
    (${ADMIN}, 'tz-admin@example.com', 'x', 'admin', 'reception', 'Admin', 'active', 'premium', true),
    (${TENANT}, 'tz-tenant@example.com', 'x', 'user', 'reception', 'Owner', 'active', 'premium', true)`);
  await exec(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions) VALUES (${TENANT}, 'x', 'x')`);

  const as = (userId: string | null) => {
    g.__campgateSession = userId ? { user: { id: userId } } : null;
  };
  const patch = async (body: unknown) => {
    const res = await adminUser.PATCH(
      new NextRequest(`http://${HOST}/api/admin/users/${TENANT}`, {
        method: "PATCH",
        headers: { host: HOST, "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ userId: TENANT }) },
    );
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const stored = async () => {
    const rows = (await exec(sql`SELECT time_zone, subscription_plan, subscription_status, developer_mode FROM users WHERE id = ${TENANT}`)) as unknown as Array<{
      time_zone: string | null;
      subscription_plan: string;
      subscription_status: string;
      developer_mode: boolean;
    }>;
    return rows[0];
  };
  const rowMd5 = async () =>
    ((await exec(sql`SELECT md5(u::text) AS h FROM users u WHERE id = ${TENANT}`)) as unknown as [{ h: string }])[0].h;
  let n = 0;
  const ok = (label: string) => {
    n++;
    console.log(`ok: ${label}`);
  };

  // Set (canonical spelling stored).
  as(ADMIN);
  let r = await patch({ timeZone: "europe/paris" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((r.body.user as { timeZone: string }).timeZone, "Europe/Paris");
  assert.equal((await stored()).time_zone, "Europe/Paris");
  ok("admin sets timeZone (stored canonical: Europe/Paris)");

  // 1. Other fields pass, the zone kept.
  r = await patch({ plan: "global" });
  assert.equal(r.status, 200);
  assert.deepEqual([(await stored()).subscription_plan, (await stored()).time_zone], ["global", "Europe/Paris"]);
  ok("case 1: an admin save of `plan` alone → 200, the zone kept");

  // 2. Unchanged re-send.
  r = await patch({ timeZone: "Europe/Paris" });
  assert.equal(r.status, 200);
  assert.equal((await stored()).time_zone, "Europe/Paris");
  ok("case 2: an unchanged re-send → 200, unchanged");

  // 3. A non-admin → 403, nothing written; an invalid name → 400 naming the field, nothing written.
  const before = await rowMd5();
  as(TENANT);
  r = await patch({ timeZone: "Asia/Tokyo" });
  assert.deepEqual([r.status, r.body], [403, { error: "forbidden" }]);
  assert.equal(await rowMd5(), before);
  as(null);
  r = await patch({ timeZone: "Asia/Tokyo" });
  assert.equal(r.status, 401);
  assert.equal(await rowMd5(), before);
  as(ADMIN);
  for (const bad of ["Mars/Olympus", "+01:00", 7]) {
    r = await patch({ plan: "premium", timeZone: bad });
    assert.equal(r.status, 400, String(bad));
    assert.match(String(r.body.error), /^timeZone:/);
    assert.equal(await rowMd5(), before, `${bad}: nothing written (not even the plan)`);
  }
  ok("case 3: a tenant → 403 / signed out → 401 / an invalid name → 400 naming timeZone; nothing written");

  // 4. A save that omits the field keeps it: admin and tenant.
  r = await patch({ freeUnlimited: true });
  assert.equal(r.status, 200);
  assert.equal((await stored()).time_zone, "Europe/Paris");
  as(TENANT);
  const put = async (body: unknown): Promise<Response> => {
    const res = await account.PUT(
      new NextRequest(`http://${HOST}/api/dashboard/account`, {
        method: "PUT",
        headers: { host: HOST, "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
    assert.ok(res, "the account route answered");
    return res;
  };
  let res = await put({ developerMode: true });
  assert.equal(res.status, 200);
  res = await put({ developerMode: false, timeZone: "Asia/Tokyo" });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { developerMode: false, door: "reception" }, "the tenant response is unchanged (no timeZone)");
  const s = await stored();
  assert.deepEqual([s.developer_mode, s.time_zone], [false, "Europe/Paris"]);
  ok("case 4: an admin save without timeZone and a tenant account save (even carrying timeZone) keep Europe/Paris");

  // The admin GET returns it.
  let view = await handleAdminConfigGet(TENANT, adminConfigGetDeps);
  assert.equal(view.status, 200);
  assert.equal((view.body as { user: { timeZone: string | null } }).user.timeZone, "Europe/Paris");
  ok("admin config GET returns user.timeZone");

  // "" and null clear it (back to NULL = Asia/Jerusalem).
  as(ADMIN);
  for (const clear of ["", null]) {
    await patch({ timeZone: "Asia/Tokyo" });
    assert.equal((await stored()).time_zone, "Asia/Tokyo");
    r = await patch({ timeZone: clear });
    assert.equal(r.status, 200);
    assert.equal((r.body.user as { timeZone: string | null }).timeZone, null);
    assert.equal((await stored()).time_zone, null);
  }
  view = await handleAdminConfigGet(TENANT, adminConfigGetDeps);
  assert.equal((view.body as { user: { timeZone: string | null } }).user.timeZone, null);
  ok('"" and null clear it (NULL); the admin GET then returns null');

  await exec(sql`DELETE FROM users WHERE id IN (${ADMIN}, ${TENANT})`);
  console.log(`\n${n} account time zone DB checks passed`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
