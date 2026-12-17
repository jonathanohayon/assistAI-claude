// The web server's console is masked like the `events` rows (lib/console-mask.ts,
// installed by instrumentation.ts register() on the Node.js runtime).
//
// The REAL instrumentation.ts register() runs against the REAL global console,
// whose underlying methods are replaced FIRST by recorders (what would have
// reached stdout / stderr). Outbound HTTP / fetch are blocked before anything
// is imported: a network attempt fails the test.
//   1. Control: before register(), a raw number / address reaches the output.
//      register() on the Edge runtime installs nothing.
//   2. After register() (nodejs): console.error("x +15550001234 y", new
//      Error("to me@example.com")) and console.log({ a: { phone } }) write
//      neither raw value; the masked forms ("…1234", "[email]") and the rest
//      of the line (x, y, the Error, the key) are there.
//   3. A second install changes nothing: same functions, one write per call,
//      the masked form appears once (not re-masked into something else).
//   4. A throwing formatter (inspect.custom, a getter, toString) never breaks
//      logging and never drops the line; a cyclic object is fine; a "%" in
//      the masked line is not read as a format directive.
//   5. Every wrapped method (log / info / warn / error / debug / trace).
// Mock data only (+1555, example.com). No DB, no network.
// Run with:  npx tsx scripts/tests/console-mask.test.ts

import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";
import { format, inspect } from "node:util";

// ── Network blocked before any module is imported ───────────────────────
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

// ── The real console's methods → recorders (what would have been written) ──
const METHODS = ["log", "info", "warn", "error", "debug", "trace"] as const;
type M = (typeof METHODS)[number];
const written: { method: M; line: string }[] = [];
const realStdout = process.stdout.write.bind(process.stdout);
const realStderr = process.stderr.write.bind(process.stderr);
const c = console as unknown as Record<M, (...a: unknown[]) => void>;
for (const m of METHODS) {
  c[m] = (...args: unknown[]) => {
    written.push({ method: m, line: format(...args) });
  };
}
const recorders = Object.fromEntries(METHODS.map((m) => [m, c[m]])) as Record<M, unknown>;
const last = () => written.at(-1)?.line ?? "";

const PHONE = "+15550001234";
const EMAIL = "me@example.com";

async function main() {
  const { register } = await import("../../instrumentation");
  const { consoleMaskInstalled, installConsoleMask } = await import("../../lib/console-mask");
  let checks = 0;

  // ── 1. Controls: unmasked before; Edge installs nothing ──
  console.error("x", PHONE, EMAIL);
  assert.ok(last().includes(PHONE) && last().includes(EMAIL), "presence control: the recorder sees a raw line before register()");
  const env = process.env as Record<string, string | undefined>;
  env.NEXT_RUNTIME = "edge";
  await register();
  assert.equal(consoleMaskInstalled(), false, "Edge runtime: nothing installed");
  assert.equal(c.error, recorders.error, "Edge runtime: console.error untouched");
  checks++;

  // ── 2. register() on Node.js masks every line ──
  env.NEXT_RUNTIME = "nodejs";
  await register();
  assert.equal(consoleMaskInstalled(), true, "nodejs: installed");
  written.length = 0;
  const err = new Error(`to ${EMAIL}`);
  console.error(`x ${PHONE} y`, err);
  assert.equal(written.length, 1, "one line written");
  let line = last();
  assert.ok(err.message.includes(EMAIL) && (err.stack ?? "").includes(EMAIL), "presence control: the Error carries the address");
  assert.ok(!line.includes(PHONE), `no raw number: ${line}`);
  assert.ok(!line.includes(EMAIL), `no raw address: ${line}`);
  assert.ok(!line.includes("5550001234"), "not even the digits");
  assert.ok(line.includes("…1234"), "masked number present");
  assert.ok(line.includes("[email]"), "masked address present");
  assert.ok(line.startsWith("x ") && line.includes(" y") && line.includes("Error: to [email]"), `the rest of the line kept: ${line}`);
  assert.ok(/\n\s+at /.test(line), "the stack is still written");

  console.log({ a: { phone: PHONE } });
  line = last();
  assert.ok(!line.includes(PHONE) && line.includes("…1234") && line.includes("phone"), `nested object masked: ${line}`);
  console.warn("%s called %s", "mock.client@example.com", { nested: [{ to: "whatsapp:+15550001234" }] });
  line = last();
  assert.ok(!line.includes("mock.client@example.com") && !line.includes("+15550001234") && line.includes("[email] called"), `format directives + array: ${line}`);
  // Israeli local form (the worker's toIsraeliLocal) is masked too.
  console.info("caller 050-123-4567");
  assert.equal(last(), "caller …4567");
  checks++;

  // ── 3. Idempotent ──
  const before = Object.fromEntries(METHODS.map((m) => [m, c[m]]));
  assert.equal(installConsoleMask(), false, "a second install reports nothing done");
  await register();
  for (const m of METHODS) assert.equal(c[m], before[m], `${m}: not wrapped twice`);
  written.length = 0;
  console.log(`one ${PHONE}`);
  assert.equal(written.length, 1, "one write per call after a second install");
  assert.equal(last(), "one …1234", "masked once, exactly");
  checks++;

  // ── 4. Throwing formatters, cycles, "%" ──
  const evil = {
    [inspect.custom]() {
      throw new Error(`inspect blew up ${PHONE}`);
    },
    phone: PHONE,
  };
  const getterBomb = Object.defineProperty({ ok: EMAIL }, "boom", {
    enumerable: true,
    get() {
      throw new Error("getter blew up");
    },
  });
  const toStringBomb = {
    toString() {
      throw new Error("toString blew up");
    },
  };
  written.length = 0;
  assert.doesNotThrow(() => console.error("before", evil, "after", PHONE));
  assert.equal(written.length, 1, "the line is not dropped (throwing inspect.custom)");
  line = last();
  assert.ok(line.startsWith("before") && line.includes("after") && line.includes("…1234") && !line.includes(PHONE), `throwing inspect.custom: ${line}`);
  assert.doesNotThrow(() => console.log("g", getterBomb));
  assert.ok(last().startsWith("g") && !last().includes(EMAIL), `throwing getter: ${last()}`);
  assert.doesNotThrow(() => console.log("%s!", toStringBomb, PHONE));
  assert.ok(last().length > 0 && !last().includes(PHONE), `throwing toString with %s: ${last()}`);
  const cyclic: Record<string, unknown> = { phone: PHONE };
  cyclic.self = cyclic;
  assert.doesNotThrow(() => console.log(cyclic));
  assert.ok(last().includes("Circular") && last().includes("…1234") && !last().includes(PHONE), `cyclic: ${last()}`);
  console.log("100% of %s", "x");
  assert.equal(last(), "100% of x", "format applied once; the masked line's % is written as is");
  console.log("50%s");
  assert.equal(last(), "50%s", "a lone directive is kept, not consumed");
  checks++;

  // ── 5. Every wrapped method ──
  for (const m of METHODS) {
    written.length = 0;
    c[m](`${m} ${PHONE} ${EMAIL}`);
    assert.equal(written.length, 1, `${m}: one write`);
    assert.ok(!last().includes(PHONE) && !last().includes(EMAIL) && last().includes("…1234"), `${m} masked: ${last()}`);
  }
  checks++;

  assert.deepEqual(outbound, [], `no network attempt: ${outbound.join(", ")}`);
  realStdout(`ok: ${checks} console-mask checks (register() masks every console line; idempotent; never throws)\n`);
}

main().catch((e) => {
  realStderr(`${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`);
  process.exit(1);
});
