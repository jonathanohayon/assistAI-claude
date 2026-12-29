// POST /api/orders/record (worker-only, internal secret): a failed Google
// Sheets write answers a FIXED code, never Google's text. The worker never
// reads that body (its record_order tool cancels it unread on any non-2xx:
// worker tools/orders.ts:67-71), so the fixed code changes nothing for a
// call. The events and the server log keep closed codes.
//
//   0. PROBE: Google's planted text IS seen by the sensor when it is on the
//      wire (the sensor run over a body carrying it);
//   1. the real handler, the sheet write throwing a googleapis-shaped error
//      with planted text → 500 { "error": "internal" }: no planted word;
//   2. order_failed, the admin-only safe_error_detail event and the server log
//      keep the closed codes, none of the text;
//   3. the success path is unchanged: 200 { success: true };
//   4. the date and time written are the account's, Israel's when it has none.
//
// No database, no network: the test re-runs itself under a test tsconfig
// mapping the route's I/O modules to scripts/tests/helpers/orders-record-stubs.ts,
// "@/lib/db" to the fake DB and "@/auth" to the session stub.
//
// Run with:  npx tsx scripts/tests/orders-record-wire.test.ts

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

if (process.env.ORDERS_WIRE_CHILD !== "1") {
  mkdirSync(path.join(ROOT, ".tmp"), { recursive: true });
  const tsconfig = path.join(ROOT, ".tmp", `tsconfig.orders-record-wire-${process.pid}.json`);
  const tmp = `${tsconfig}.tmp`;
  const stub = ["../scripts/tests/helpers/orders-record-stubs.ts"];
  writeFileSync(
    tmp,
    JSON.stringify({
      extends: "../tsconfig.json",
      compilerOptions: {
        paths: {
          "@/auth": ["../scripts/tests/helpers/auth-session-stub.ts"],
          "@/lib/db": ["../scripts/tests/helpers/fake-db.ts"],
          "@/lib/tenant": stub,
          "@/lib/tile-toggles": stub,
          "@/lib/google": stub,
          "@/lib/tenant-sheets": stub,
          "@/lib/sheets-helpers": stub,
          "@/lib/logger": stub,
          "@/*": ["../*"],
        },
      },
    }),
  );
  renameSync(tmp, tsconfig);
  const cleanup = () => rmSync(tsconfig, { force: true });
  process.on("exit", cleanup);
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => (cleanup(), process.exit(130)));
  const r = spawnSync(process.execPath, [path.join(ROOT, "node_modules/tsx/dist/cli.mjs"), fileURLToPath(import.meta.url)], {
    cwd: ROOT,
    stdio: "inherit",
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", TZ: "UTC", ORDERS_WIRE_CHILD: "1", TSX_TSCONFIG_PATH: tsconfig, NODE_ENV: "test" },
  });
  cleanup();
  process.exit(r.status ?? 1);
}

async function child() {
  const { wireWords } = await import("../wire-words.mjs");
  const { ordersStub } = await import("./helpers/orders-record-stubs");
  const { NextRequest } = await import("next/server");
  assert.equal(process.env.DATABASE_URL, undefined, "no DATABASE_URL");
  globalThis.fetch = (async () => {
    throw new Error("test: no network");
  }) as typeof fetch;

  const SECRET = "mock-internal-secret";
  process.env.INTERNAL_SECRET = SECRET;
  const TOKEN = "ya29.a0AfB_mockPlantedAccessToken1234567890abcdef";
  const GOOGLE_TEXT = `Google Sheets API has not been used in project 123456789 before or it is disabled; token ${TOKEN}`;
  const googleError = () =>
    Object.assign(new Error(GOOGLE_TEXT), {
      response: { status: 403, data: { error: { code: 403, status: "PERMISSION_DENIED", errors: [{ reason: "accessNotConfigured" }] } } },
    });

  const { POST } = await import("../../app/api/orders/record/route");
  const call = (order: Record<string, unknown> = { item: "Mock item", quantity: 2 }) =>
    POST(
      new NextRequest("http://localhost/api/orders/record", {
        method: "POST",
        headers: { "x-internal-secret": SECRET, "x-tenant-phone": "+15550001001", "content-type": "application/json" },
        body: JSON.stringify({ ...order, name: "Mock Client", phone: "+15550002002" }),
      }),
    );

  // ── 0. Probe ─────────────────────────────────────────────────────────
  const probe = wireWords(JSON.stringify({ error: GOOGLE_TEXT })) as string[];
  assert.ok(probe.length > 0, `probe: the sensor sees Google's text on a body carrying it (got ${probe.join(", ")})`);
  assert.ok(JSON.stringify({ error: GOOGLE_TEXT }).includes("123456789"), "probe: the planted project id is a visible marker");
  console.log(`ok: 0. probe: the sensor catches Google's text when on the wire (${probe.join(", ")})`);

  // ── 1. The wire ──────────────────────────────────────────────────────
  ordersStub.sheetFailure = googleError;
  ordersStub.events.length = 0;
  const err = console.error;
  const logs: string[] = [];
  console.error = (...a: unknown[]) => void logs.push(a.join(" "));
  let res: Response;
  try {
    res = await call();
  } finally {
    console.error = err;
  }
  const bytes = await res.text();
  assert.equal(res.status, 500);
  assert.equal(bytes, '{"error":"internal"}', "a fixed code only");
  assert.deepEqual(wireWords(bytes), [], "no listed word on the wire");
  for (const w of ["Google", "123456789", TOKEN, "disabled"]) assert.ok(!bytes.includes(w), `no "${w}" on the wire`);
  console.log("ok: 1. a failed sheet write → 500 {\"error\":\"internal\"}: none of Google's text on the wire");

  // ── 2. The admin-only detail ─────────────────────────────────────────
  const detail = ordersStub.events.find((e) => e.event === "safe_error_detail");
  assert.ok(detail, "the safe_error_detail event is written");
  assert.equal(detail.metadata?.route, "orders/record");
  assert.equal(detail.metadata?.code, "internal");
  assert.equal(detail.metadata?.detail, "unknown (403 accessNotConfigured)", "the closed codes (the API is off in our project)");
  const failed = ordersStub.events.find((e) => e.event === "order_failed");
  assert.deepEqual([failed?.message, failed?.metadata], ["Enregistrement commande échoué : unknown (403 accessNotConfigured)", { outcome: "unknown", googleStatus: 403, googleReason: "accessNotConfigured" }]);
  const kept = JSON.stringify(ordersStub.events) + logs.join("\n");
  for (const w of ["Google Sheets API", "123456789", TOKEN, "Mock Client", "+15550002002"]) assert.ok(!kept.includes(w), `no "${w}" in the events or the server log`);
  const { EVENT_CLASSES } = await import("../../lib/event-classes");
  assert.equal((EVENT_CLASSES as Record<string, string>)["safe_error_detail"], "admin", "the detail event is admin-only");
  console.log("ok: 2. order_failed, safe_error_detail and the server log: the closed codes only");

  // ── 3. Success unchanged ─────────────────────────────────────────────
  ordersStub.sheetFailure = null;
  const ok = await call();
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), '{"success":true}');
  console.log("ok: 3. success path unchanged: 200 {\"success\":true}");

  // ── 4. The date and time written are the account's ───────────────────
  const RealDate = Date;
  const at = RealDate.parse("2026-11-11T22:30:00Z");
  globalThis.Date = class extends RealDate {
    constructor(...a: unknown[]) {
      super(...((a.length ? a : [at]) as [number]));
    }
    static now = () => at;
  } as DateConstructor;
  try {
    for (const [zone, day, time] of [
      [null, "12/11/2026", "00:30"],
      ["Asia/Jerusalem", "12/11/2026", "00:30"],
      ["America/New_York", "11/11/2026", "17:30"],
      ["Asia/Tokyo", "12/11/2026", "07:30"],
    ] as const) {
      ordersStub.timeZone = zone;
      ordersStub.rows.length = 0;
      assert.equal((await call()).status, 200);
      assert.deepEqual(ordersStub.rows[0].slice(0, 2), [day, time], String(zone));
    }
  } finally {
    globalThis.Date = RealDate;
    ordersStub.timeZone = null;
  }
  console.log("ok: 4. the order's date and time in the account's zone, Israel when none");
  // ── 5. The text cell: quantity and product always, then the details ──
  for (const [order, cell] of [
    [{ item: "Mock item", quantity: 2, description: "without onions" }, "2× Mock item · without onions"],
    [{ item: "Mock item", description: "without onions" }, "Mock item · without onions"],
    [{ item: "Mock item", quantity: 2 }, "2× Mock item"],
    [{ item: "Mock item", quantity: 2, description: "  " }, "2× Mock item"],
    [{ item: "Mock item", quantity: 2, description: "Mock item" }, "2× Mock item"],
    [{ item: "Mock item", quantity: 2, description: "2× Mock item" }, "2× Mock item"],
    [{ description: "without onions" }, "without onions"],
    [{}, "Commande"],
  ] as const) {
    ordersStub.rows.length = 0;
    ordersStub.events.length = 0;
    assert.equal((await call(order)).status, 200);
    assert.equal(ordersStub.rows[0][4], cell, JSON.stringify(order));
    assert.equal(ordersStub.events.at(-1)?.metadata?.description, cell, "the event carries the same text");
  }
  console.log("ok: 5. the text cell: quantity and product always, then the details");
  console.log("orders-record-wire: all passed");
}

child().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
