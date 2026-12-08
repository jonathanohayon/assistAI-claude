// One-off, kept for review: refresh the proxy fixtures that hash response
// headers (and so the vox CSP) after a VOX CSP change (J3: media-src 'self').
// The fixtures that record proxy header hashes:
//   fixtures/relay421-proxy-main.json  (relay-refusal.test.ts,   lib/relay421-proxy-probe.ts)
//   fixtures/site10-proxy-main.json    (site10-leads-inert.test.ts, lib/site10-proxy-probe.ts)
// The baseline is each fixture AS AT the commit given by the REQUIRED
// `--ref <40-char sha>` argument (git show): no default, never a moving ref,
// so the run is repeatable after a write. For each one it
//   1. proves the branch's proxy with the OLD vox CSP (strictCsp()) reproduces
//      EVERY entry (site10: every entry but the vox /login ones its test
//      already tolerates, VOX_LOGIN below, kept untouched);
//   2. re-records with the new CSP and checks that the moved entries are
//      EXACTLY those carrying the vox CSP (the set a sentinel vox CSP moves):
//      stray 0, unmoved 0; keys and statuses never move;
//   3. with --write, writes only those moved entries, in the file's format.
// Mock hosts only. Run with:
//   npx tsx scripts/tests/lib/refresh-vox-csp-fixtures.ts --ref <40-char sha> [--write]
import { AsyncLocalStorage } from "node:async_hooks";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;
delete process.env.DATABASE_URL;

type Fingerprint = { key: string; status: number; headers: string };
type Proxy = (req: import("next/server").NextRequest) => Response | Promise<Response>;

/** site10-leads-inert.test.ts's tolerated vox /login entries (stale on purpose, not touched here). */
const VOX_LOGIN = /(?:^|} )(?:vox\.aitamara\.example\.com|\S+ \(relay\)) (?:\/(?:fr|he|en))?\/login$/;

/** The baseline commit: `--ref <sha>`, required, a full 40-char SHA (no default). */
function baselineRef(argv: string[]): string {
  const i = argv.indexOf("--ref");
  const sha = i >= 0 ? argv[i + 1] ?? "" : "";
  if (!/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error("refresh-vox-csp-fixtures: pass --ref <40-char sha> (the commit whose fixtures are the baseline); there is no default");
  }
  return sha;
}

async function main() {
  const baseSha = baselineRef(process.argv.slice(2));
  const proxy = (await import("../../../proxy")).default as Proxy;
  const relay421 = await import("./relay421-proxy-probe");
  const site10 = await import("./site10-proxy-probe");
  const { VOX_PAGE_HEADERS, VOX_PAGE_CSP } = await import("../../../lib/vox-headers");
  const { strictCsp } = await import("../../../lib/csp");
  const { setRelayRefusedAlertForTests } = await import("../../../lib/relay-refusal");
  setRelayRefusedAlertForTests(async () => undefined);
  const headers = VOX_PAGE_HEADERS as Record<string, string>;

  const FIXTURES = [
    {
      name: "relay421-proxy-main.json",
      probe: () => relay421.probe(proxy),
      tolerated: null as RegExp | null,
      format: (all: Fingerprint[]) => JSON.stringify(all, null, 1) + "\n",
    },
    {
      name: "site10-proxy-main.json",
      probe: () => site10.probe(proxy),
      tolerated: VOX_LOGIN,
      format: (all: Fingerprint[]) => `[\n${all.map((f) => JSON.stringify(f)).join(",\n")}\n]\n`,
    },
  ];

  for (const fx of FIXTURES) {
    const file = new URL(`../fixtures/${fx.name}`, import.meta.url);
    const text = execFileSync("git", ["show", `${baseSha}:scripts/tests/fixtures/${fx.name}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    const main = JSON.parse(text) as Fingerprint[];
    if (fx.format(main) !== text) throw new Error(`${fx.name}: the writer does not reproduce the file's format`);
    const kept = (i: number) => !(fx.tolerated && fx.tolerated.test(main[i].key));
    const same = (a: Fingerprint, b: Fingerprint) => JSON.stringify(a) === JSON.stringify(b);

    headers["Content-Security-Policy"] = strictCsp();
    const old = await fx.probe();
    if (old.length !== main.length) throw new Error(`${fx.name}: the probe matrix changed`);
    const oldDiff = old.filter((f, i) => kept(i) && !same(f, main[i]));
    if (oldDiff.length) throw new Error(`${fx.name}: the OLD vox CSP does not reproduce ${oldDiff.length} entries`);

    headers["Content-Security-Policy"] = "sentinel-vox-csp";
    const sentinel = await fx.probe();
    headers["Content-Security-Policy"] = VOX_PAGE_CSP;
    const now = await fx.probe();
    if (now.some((f, i) => f.key !== main[i].key || (kept(i) && f.status !== main[i].status))) throw new Error(`${fx.name}: a key or status moved`);

    const carriers = new Set(sentinel.flatMap((f, i) => (kept(i) && f.headers !== old[i].headers ? [i] : [])));
    const moved = new Set(now.flatMap((f, i) => (kept(i) && f.headers !== main[i].headers ? [i] : [])));
    const stray = [...moved].filter((i) => !carriers.has(i));
    const unmoved = [...carriers].filter((i) => !moved.has(i));
    const tolerated = main.length - main.filter((_, i) => kept(i)).length;
    console.log(`${fx.name}: total ${main.length}; old CSP reproduces ${main.length - tolerated} (tolerated, untouched: ${tolerated}); moved ${moved.size} = vox-CSP carriers ${carriers.size}; stray ${stray.length}; unmoved ${unmoved.length}`);
    if (stray.length || unmoved.length) throw new Error(`${fx.name}: the moved set is not the vox-CSP set`);

    if (process.argv.includes("--write")) {
      const next = main.map((f, i) => (moved.has(i) ? now[i] : f));
      writeFileSync(file, fx.format(next));
      console.log(`  written (${moved.size} entries)`);
    }
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
