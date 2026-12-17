// The voice field-id boundary (#808's tenant-bundle leak): the CLIENT-SAFE module
// lib/voice/field-ids.ts names no supplier, and the server-side map lib/voice/field-ids-internal.ts
// (which does) is imported only by allow-listed server modules, none of them reachable from a client
// file. CI's tenant bundle check is the backstop; this guard names the culprit before a build.
//
// Network blocked before anything is imported; the test FAILS on any attempt.

import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const networkAttempts: string[] = [];
globalThis.fetch = (async (input: unknown) => {
  networkAttempts.push(`fetch ${String(input)}`);
  throw new Error("test: no network");
}) as typeof fetch;
net.Socket.prototype.connect = function (...args: unknown[]) {
  networkAttempts.push(`socket ${JSON.stringify(args[0])}`);
  throw new Error("test: no network");
} as typeof net.Socket.prototype.connect;

async function main() {
  const ROOT = path.resolve(__dirname, "../..");
  const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

  const SUPPLIER = /openai|grok|gemini|xai|elevenlabs/i;
  const supplierHits = (src: string) => src.split("\n").filter((l) => SUPPLIER.test(l));

  // 1. The client-safe module names no supplier (presence control: the sensor sees a planted line).
  assert.deepEqual(supplierHits(read("lib/voice/field-ids.ts")), [], "lib/voice/field-ids.ts names no supplier");
  assert.equal(supplierHits('const X = { "advanced.openaiTurnMode": 1 };').length, 1, "presence: the sensor sees a supplier key");
  // The server-side map does (it must: that's why it is server-side).
  assert.ok(supplierHits(read("lib/voice/field-ids-internal.ts")).length > 0, "presence: the internal map names suppliers");
  console.log("ok: 1. the client-safe module names no supplier; the sensor and the internal map are live");

  // 2. Every importer of the internal map is allow-listed, server-side, and not reachable from a client file.
  const walk = (dir: string): string[] =>
    fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
      const rel = path.join(dir, e.name);
      if (e.isDirectory()) return e.name === "node_modules" || e.name.startsWith(".") ? [] : walk(rel);
      return /\.(ts|tsx|mjs|js)$/.test(e.name) ? [rel] : [];
    });
  const files = ["lib", "app", "components"].flatMap(walk);
  const importers = (target: string) =>
    files.filter((f) => new RegExp(`from ["'](?:@/|(?:\\.\\./)+)${target.replace(/\./g, "\\.")}["']`).test(read(f))).sort();
  const isClient = (f: string) => f.startsWith("components/") || /^\s*["']use client["']/m.test(read(f));

  const ALLOWED = ["lib/api/refusal.ts"];
  assert.deepEqual(importers("lib/voice/field-ids-internal"), ALLOWED, "only the allow-listed server modules import the internal map");
  for (const f of ALLOWED) {
    assert.ok(!isClient(f), `${f} is not a client file`);
    const second = importers(f.replace(/\.ts$/, ""));
    const clientSecond = second.filter(isClient);
    assert.deepEqual(clientSecond, [], `no client file imports ${f}`);
  }
  // Presence control: the walker sees today's client importers of the CLIENT-SAFE module.
  assert.ok(importers("lib/voice/field-ids").some(isClient), "presence: client files import the client-safe module (and are seen)");
  console.log(`ok: 2. the internal map is imported by ${ALLOWED.join(", ")} only; none reachable from a client file`);

  // 3. The client-safe fieldIdOf reads the NEUTRAL wire only; an internal (supplier) path → null.
  const { fieldIdOf, VOICE_FIELD_IDS } = await import("../../lib/voice/field-ids");
  const { internalFieldIdOf, INTERNAL_VOICE_PATHS } = await import("../../lib/voice/field-ids-internal");
  for (const id of VOICE_FIELD_IDS) {
    assert.equal(fieldIdOf(`voice.${id}`), id, `wire voice.${id}`);
    assert.equal(fieldIdOf(`voice.${id}: some text`), id, `wire with text: ${id}`);
  }
  assert.equal(fieldIdOf("voice.keyTerms.3"), "keyTerms", "indexes collapse");
  assert.equal(fieldIdOf("voice.unknown"), null);
  // An internal (supplier-named) path: the client has no map, so at most the generic listed prefix
  // (« advanced ») or nothing; never the precise id only the server's map knows.
  for (const p of INTERNAL_VOICE_PATHS.filter((x) => SUPPLIER.test(x))) {
    const client = fieldIdOf(`voice.${p}`);
    assert.ok(client === null || client === "advanced", `the client reads ${p} as ${client} (generic at most)`);
    const server = internalFieldIdOf(`voice.${p}`);
    assert.ok(server !== null && server !== client, `the server maps ${p} precisely (${server})`);
  }
  // Every server mapping lands on a client-known id (the client reads what the server sends).
  for (const p of INTERNAL_VOICE_PATHS) {
    const id = internalFieldIdOf(p);
    assert.ok(id !== null && fieldIdOf(`voice.${id}`) === id, `the server's id for ${p} is readable by the client`);
  }
  console.log("ok: 3. the client reads the neutral wire; internal paths are server-only; every server id reads back");

  assert.deepEqual(networkAttempts, [], "no network attempt");
  console.log("ALL VOICE-FIELD-IDS BOUNDARY TESTS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
