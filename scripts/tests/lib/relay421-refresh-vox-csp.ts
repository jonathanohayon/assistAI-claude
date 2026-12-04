// One-off, kept for review: refresh fixtures/relay421-proxy-main.json after a
// VOX CSP change (J3: media-src 'self'). It first proves the branch's proxy
// with the OLD vox CSP reproduces the fixture exactly (so nothing else
// changed), then re-records it with the new CSP and checks that the moved
// responses are exactly those carrying the vox CSP (the ones a sentinel vox
// CSP moves too). Mock hosts only.
// Run with:  npx tsx scripts/tests/lib/relay421-refresh-vox-csp.ts [--write]
import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync, writeFileSync } from "node:fs";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;
delete process.env.DATABASE_URL;

import type { Fingerprint } from "./relay421-proxy-probe";

const FIXTURE = new URL("../fixtures/relay421-proxy-main.json", import.meta.url);

async function main() {
  const proxy = (await import("../../../proxy")).default;
  const { probe } = await import("./relay421-proxy-probe");
  const { VOX_PAGE_HEADERS, VOX_PAGE_CSP } = await import("../../../lib/vox-headers");
  const { strictCsp } = await import("../../../lib/csp");
  const { setRelayRefusedAlertForTests } = await import("../../../lib/relay-refusal");
  setRelayRefusedAlertForTests(async () => undefined);
  const main = JSON.parse(readFileSync(FIXTURE, "utf8")) as Fingerprint[];
  const headers = VOX_PAGE_HEADERS as Record<string, string>;

  headers["Content-Security-Policy"] = strictCsp();
  const old = await probe(proxy);
  const mismatch = old.filter((f, i) => JSON.stringify(f) !== JSON.stringify(main[i]));
  if (old.length !== main.length || mismatch.length) throw new Error(`the old vox CSP does not reproduce the fixture (${mismatch.length} differ)`);

  headers["Content-Security-Policy"] = VOX_PAGE_CSP;
  const now = await probe(proxy);
  const moved = now.filter((f, i) => f.headers !== main[i].headers);
  if (now.some((f, i) => f.key !== main[i].key || f.status !== main[i].status)) throw new Error("a key or status moved");
  headers["Content-Security-Policy"] = "sentinel-vox-csp";
  const sentinel = await probe(proxy);
  headers["Content-Security-Policy"] = VOX_PAGE_CSP;
  const carriers = new Set(sentinel.filter((f, i) => f.headers !== main[i].headers).map((f) => f.key));
  const stray = moved.filter((f) => !carriers.has(f.key));
  const unmoved = [...carriers].filter((k) => !moved.some((f) => f.key === k));
  console.log(`old CSP reproduces all ${main.length}; ${moved.length} moved = ${carriers.size} carry the vox CSP; stray ${stray.length}, unmoved ${unmoved.length}`);
  if (stray.length || unmoved.length) throw new Error("a response moved that does not carry the vox CSP (or the reverse)");
  if (process.argv.includes("--write")) {
    writeFileSync(FIXTURE, JSON.stringify(now, null, 1) + "\n");
    console.log("written");
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
