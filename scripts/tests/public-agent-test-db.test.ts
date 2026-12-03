// J3 DB suite: POST /api/public/agent-test's limits on the REAL storage. The
// real handler with the REAL production deps (lib/public-agent-test/deps.ts:
// consumeRateLimit on app_settings); only the DNS resolver and the HTTPS
// transport are injected (no network), and the admin alert is a spy (no send).
// Needs PUBLIC_AGENT_TEST_DB_URL: a THROWAWAY local Postgres, see
// scripts/public-agent-test-db.sh. Mock hosts only (example.com).
//
// The windows (10 min, 1 hour) are rolled by AGEING the stored counters (every
// timestamp in the bucket moved back by the window), never by a real wait:
// the decision reads the database clock, so an aged ledger is exactly what the
// database sees after that much time.
// Run with:  bash scripts/public-agent-test-db.sh

import assert from "node:assert/strict";
import { createHmac, hkdfSync } from "node:crypto";
import { Readable } from "node:stream";

import type { ResolvedAddress, Resolver, Transport } from "../../lib/net/safe-url";

const url = process.env.PUBLIC_AGENT_TEST_DB_URL;
if (!url) {
  console.log("SKIPPED public-agent-test DB suite (set PUBLIC_AGENT_TEST_DB_URL — see scripts/public-agent-test-db.sh)");
  process.exit(0);
}
const dbHost = new URL(url).hostname;
if (dbHost !== "127.0.0.1" && dbHost !== "localhost") throw new Error(`refusing non-local database host ${dbHost}`);
process.env.DATABASE_URL = url;

const HOSTS = "reception=aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com";
const PROXY_SECRET = "j3-db-mock-proxy-secret";
const AUTH_SECRET = "j3-db-mock-auth-secret";
const ENV = { SITE_HOSTS: HOSTS, SITE_PROXY_SECRET: PROXY_SECRET, AUTH_SECRET, PUBLIC_AGENT_TEST: "on" };
const VOX_ORIGIN = "https://vox.aitamara.example.com";
const PUBLIC4 = "93.184.215.14";
const MIN = 60_000;
const HOUR = 60 * MIN;

const resolver: Resolver = async (host) => {
  if (!host.endsWith(".example.com")) throw new Error("ENOTFOUND");
  return [{ address: PUBLIC4, family: 4 } satisfies ResolvedAddress];
};

let sentCount = 0;
const transport: Transport = async ({ url: u, lookup }) => {
  await new Promise<void>((resolve, reject) => lookup(u.hostname, { all: true }, (err) => (err ? reject(err) : resolve())));
  sentCount++;
  return { status: 200, headers: {}, body: Readable.from([Buffer.from('{"answer":"We open at 9."}')]) };
};

const usedIps = new Set<string>();
const usedHosts = new Set<string>();
function relayed(agentUrl: string, clientIp: string): Request {
  usedIps.add(clientIp);
  usedHosts.add(new URL(agentUrl).hostname);
  return new Request("https://aitamara.example.com/api/public/agent-test", {
    method: "POST",
    headers: {
      host: "aitamara.example.com",
      "content-type": "application/json",
      origin: VOX_ORIGIN,
      "x-tamara-site-host": "vox.aitamara.example.com",
      "x-tamara-site-proxy-secret": PROXY_SECRET,
      "x-tamara-client-ip": clientIp,
    },
    body: JSON.stringify({ url: agentUrl }),
  });
}

let failed = 0;
async function run(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    console.log(`  ok  ${name}`);
  } catch (e) {
    failed++;
    console.error(`  FAIL ${name}\n`, e);
  }
}

async function main() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { handlePublicAgentTest, PUBLIC_AGENT_TEST_LIMITS } = await import("../../lib/public-agent-test/handler");
  const { publicAgentTestDeps } = await import("../../lib/public-agent-test/deps");

  const alerts: number[] = [];
  const real = publicAgentTestDeps();
  // The REAL consume (consumeRateLimit); injected resolver + transport; spy alert.
  const deps = { ...real, env: ENV, resolver, transport, alertGlobalCeiling: async () => void alerts.push(1) };
  assert.equal(deps.consume, real.consume, "the production consume is used");

  const call = async (agentUrl: string, ip: string) => {
    const res = await handlePublicAgentTest(relayed(agentUrl, ip), deps);
    const text = await res.text();
    return { status: res.status, json: text ? (JSON.parse(text) as Record<string, unknown>) : null };
  };
  type Rows = unknown[] | { rows: unknown[] };
  const rowsOf = (r: Rows) => (Array.isArray(r) ? r : r.rows) as Record<string, unknown>[];
  const reset = () => db.execute(sql`DELETE FROM app_settings WHERE key LIKE 'rate_limit:public_agent_test_%'`);
  const ledger = async (bucket: string) => {
    const [row] = rowsOf((await db.execute(sql`SELECT value FROM app_settings WHERE key = ${`rate_limit:${bucket}`}`)) as Rows);
    return row ? (JSON.parse(String(row.value)) as Record<string, number[]>) : {};
  };
  /** Moves every timestamp of `bucket` back by `ms`: the window rolls with no real wait. */
  const age = async (bucket: string, ms: number) => {
    const l = await ledger(bucket);
    const aged = Object.fromEntries(Object.entries(l).map(([k, ts]) => [k, ts.map((t) => t - ms)]));
    await db.execute(sql`UPDATE app_settings SET value = ${JSON.stringify(aged)} WHERE key = ${`rate_limit:${bucket}`}`);
  };
  const key = Buffer.from(hkdfSync("sha256", AUTH_SECRET, Buffer.alloc(0), "tamara-public-agent-test-v1", 32));
  const hmac = (s: string) => createHmac("sha256", key).update(s).digest("base64url");

  await run("limits one hashed IP to 5 tests per 10 minutes (real storage)", async () => {
    await reset();
    const ip = "198.51.100.7";
    for (let i = 0; i < 5; i++) assert.equal((await call(`https://agent.example.com/ask?n=${i}`, ip)).status, 200, `test ${i + 1}`);
    const before = sentCount;
    const r = await call("https://agent.example.com/ask", ip);
    assert.equal(r.status, 429);
    assert.deepEqual(r.json, { error: "rate_limited" });
    assert.equal(sentCount, before, "nothing sent once limited");
    assert.equal((await call("https://agent.example.com/ask", "198.51.100.8")).status, 200, "another IP is free");
    const l = await ledger(PUBLIC_AGENT_TEST_LIMITS.ip.bucket);
    assert.equal(l[hmac(`ip:${ip}`)].length, 5, "stored under the IP's HMAC");
    await age(PUBLIC_AGENT_TEST_LIMITS.ip.bucket, 10 * MIN);
    assert.equal((await call("https://agent.example.com/ask", ip)).status, 200, "free again after 10 minutes");
  });

  await run("limits one hashed host to 10 tests per hour (real storage)", async () => {
    await reset();
    for (let i = 0; i < 10; i++) {
      assert.equal((await call(`https://agent.example.com/ask?n=${i}`, `198.51.100.${20 + i}`)).status, 200, `test ${i + 1}`);
    }
    const r = await call("https://AGENT.example.com:8443/other", "198.51.100.40");
    assert.equal(r.status, 429, "same host, other port / path / case");
    assert.equal((await call("https://other.example.com/ask", "198.51.100.41")).status, 200, "another host is free");
    const l = await ledger(PUBLIC_AGENT_TEST_LIMITS.host.bucket);
    assert.equal(l[hmac("host:agent.example.com")].length, 10, "stored under the host's HMAC");
    await age(PUBLIC_AGENT_TEST_LIMITS.host.bucket, HOUR);
    assert.equal((await call("https://agent.example.com/ask", "198.51.100.42")).status, 200, "free again after an hour");
  });

  await run("limits everyone together to 200 tests per hour, with one admin alert (real storage)", async () => {
    await reset();
    alerts.length = 0;
    for (let i = 0; i < 200; i++) {
      const r = await call(`https://a${i}.example.com/ask`, `198.51.100.${i}`);
      assert.equal(r.status, 200, `test ${i + 1}`);
    }
    const before = sentCount;
    const r = await call("https://late.example.com/ask", "198.51.100.201");
    assert.equal(r.status, 429);
    assert.deepEqual(r.json, { error: "rate_limited" });
    assert.equal(sentCount, before, "nothing sent at the ceiling");
    await new Promise((res) => setImmediate(res));
    assert.equal(alerts.length, 1, "the ceiling raised the alert");
    assert.equal((await ledger(PUBLIC_AGENT_TEST_LIMITS.global.bucket)).all.length, 200);
    await age(PUBLIC_AGENT_TEST_LIMITS.global.bucket, HOUR);
    assert.equal((await call("https://later.example.com/ask", "198.51.100.202")).status, 200, "free again after an hour");
  });

  await run("the database holds only hashed keys: no mock IP, no mock host, in any column", async () => {
    assert.ok(usedIps.size > 200 && usedHosts.size > 200, "the suite used many IPs and hosts");
    const rows = rowsOf((await db.execute(sql`SELECT row_to_json(t)::text AS j FROM app_settings t`)) as Rows).map((r) => String(r.j));
    const ours = rows.filter((j) => j.includes("rate_limit:public_agent_test_"));
    assert.equal(ours.length, 3, "the three counters exist");
    const all = rows.join("\n");
    for (const ip of usedIps) assert.ok(!all.includes(ip), `IP ${ip} found`);
    for (const h of usedHosts) assert.ok(!all.toLowerCase().includes(h.toLowerCase()), `host ${h} found`);
    assert.ok(!all.includes("198.51.") && !all.includes("example.com") && !all.includes("/ask"), "no fragment either");
    // Every other table too: nothing about the visitor or the URL anywhere.
    const tables = rowsOf((await db.execute(sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`)) as Rows).map((r) => String(r.tablename));
    for (const t of tables) {
      const dump = rowsOf((await db.execute(sql.raw(`SELECT coalesce(string_agg(row_to_json(x)::text, E'\\n'), '') AS j FROM "${t}" x`))) as Rows)[0];
      const text = String(dump?.j ?? "");
      assert.ok(!text.includes("198.51.100.") && !text.includes("agent.example.com"), `table ${t}`);
    }
  });

  await run("answers 503 and sends nothing when the limiter's table is unavailable", async () => {
    await db.execute(sql`ALTER TABLE app_settings RENAME TO app_settings_offline`);
    try {
      const before = sentCount;
      const res = await handlePublicAgentTest(relayed("https://agent.example.com/ask", "198.51.100.250"), deps);
      assert.equal(res.status, 503);
      assert.deepEqual(await res.json(), { error: "unavailable" });
      assert.equal(sentCount, before, "nothing sent");
    } finally {
      await db.execute(sql`ALTER TABLE app_settings_offline RENAME TO app_settings`);
    }
    await reset();
    assert.equal((await call("https://agent.example.com/ask", "198.51.100.251")).status, 200, "works again once the table is back");
  });

  if (failed) {
    console.error(`${failed} public-agent-test DB check(s) FAILED`);
    process.exit(1);
  }
  console.log("ALL PUBLIC-AGENT-TEST-DB TESTS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
