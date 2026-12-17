// The support-contact app (scripts/lib/support-contact-app.mjs, VP 18/12): a SECOND `next start` of
// the run's own build with prod's switches + a MOCK SUPPORT_WHATSAPP, scoped to suite 94's step (g).
//   1. the runner parses the flags; a misspelt flag, the standalone flag with --base-url, the
//      --base-url flag standalone, WebKit and a port clash are refused with a sentence;
//   2. the env: the second app's env = prod's block + SUPPORT_WHATSAPP (the mock) and nothing else;
//      the main server's env has no SUPPORT_WHATSAPP (absence, and the same sensor sees the mock:
//      presence); the mock is in the +33 1 99 00 fiction range and the app's own builder turns it
//      into the wa.me link suite 94 expects;
//   3. scoped: only suite 94 (modal-trap) gets the origin and only its run starts the app; the runner
//      builds the mock env in ONE place (the second app's start), never in the main server's start;
//      CI's browser-group.sh passes the flag.
// No browser, no server, no DB. Run with:  npx tsx scripts/tests/browser-support-contact-app.test.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

import { groupOf } from "../lib/browser-groups.mjs";
import { withProdSwitches } from "../lib/prod-switches.mjs";
import {
  SUPPORT_CONTACT_BASE_URL_FLAG,
  SUPPORT_CONTACT_ENV,
  SUPPORT_CONTACT_LINK_PREFIX,
  SUPPORT_CONTACT_MOCK,
  SUPPORT_CONTACT_MOCK_DIGITS,
  SUPPORT_CONTACT_PORT_FLAG,
  SUPPORT_CONTACT_SUITES,
  startsSupportContactApp,
  supportContactOptionProblem,
  supportContactSuiteEnv,
  withSupportContact,
} from "../lib/support-contact-app.mjs";
import { discoverBrowserSuites } from "../lib/test-discovery.mjs";
import { supportWhatsappUrl } from "../../lib/support-contact";

const ROOT = path.resolve(__dirname, "..", "..");
const RUNNER = path.join(ROOT, "scripts", "run-browser-suites.mjs");
const runner = readFileSync(RUNNER, "utf8");
const groupSh = readFileSync(path.join(ROOT, "scripts", "ci", "browser-group.sh"), "utf8");
const run = (...args: string[]) => spawnSync(process.execPath, [RUNNER, ...args], { cwd: ROOT, encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME } as unknown as NodeJS.ProcessEnv });
const BASE_MODE = ["--base-url", "http://localhost:1", "--database-url", "postgres://postgres@127.0.0.1:1/x"];

// ── 1. parsed and refused ────────────────────────────────────────────────────
{
  assert.equal(run(SUPPORT_CONTACT_PORT_FLAG, "3999", "--list").status, 0, "the standalone flag is parsed (--list exits 0)");
  assert.equal(run(SUPPORT_CONTACT_BASE_URL_FLAG, "http://localhost:3999", "--list").status, 0, "the --base-url flag is parsed (--list exits 0)");
  const misspelt = run(`${SUPPORT_CONTACT_PORT_FLAG}x`, "3999", "--list");
  assert.equal(misspelt.status, 1, "presence: a misspelt flag is refused");
  assert.match(misspelt.stderr, /unknown argument: --support-contact-portx/);
  const withBase = run(...BASE_MODE, SUPPORT_CONTACT_PORT_FLAG, "3999");
  assert.equal(withBase.status, 1, "the standalone flag with --base-url is refused");
  assert.match(withBase.stderr, /--support-contact-port is for standalone mode .* pass --support-contact-base-url/);
  const remote = run(...BASE_MODE, SUPPORT_CONTACT_BASE_URL_FLAG, "http://example.com:3999");
  assert.equal(remote.status, 1, "a non-local support-contact app is refused");
  assert.match(remote.stderr, /refusing: --support-contact-base-url must be local/);

  type Opts = { standalone: boolean; supportContactPort: number; supportContactBaseUrl: string; engine: string; otherPorts: number[] };
  const p = (o: Partial<Opts>) =>
    supportContactOptionProblem({ standalone: true, supportContactPort: 0, supportContactBaseUrl: "", engine: "chromium", otherPorts: [3998, 45998, 0, 0], ...o });
  assert.equal(p({}), null, "no flag: no problem");
  assert.equal(p({ supportContactPort: 3999 }), null, "standalone, Chromium, a free port of the range: ok");
  assert.equal(p({ standalone: false, supportContactBaseUrl: "http://localhost:3999" }), null, "--base-url mode with an app's URL: ok");
  assert.match(p({ supportContactBaseUrl: "http://localhost:3999" }) ?? "", /goes with --base-url/);
  assert.match(p({ supportContactPort: 3999, supportContactBaseUrl: "http://localhost:3999" }) ?? "", /are exclusive/);
  assert.match(p({ supportContactPort: 3999, engine: "webkit" }) ?? "", /Chromium only/);
  assert.match(p({ supportContactPort: 3998 }) ?? "", /must differ from the run's other ports/);
  assert.match(p({ supportContactPort: 80 }) ?? "", /needs a <port> from your range/);
  console.log("ok: the flags are parsed; misspelt, wrong mode, non-local, WebKit, a clash and a bad port are refused");
}

// ── 2. the env: the mock number on the second app alone ──────────────────────
{
  const app = { NODE_ENV: "production", DATABASE_URL: "postgres://postgres@127.0.0.1:1/x" };
  const main = withProdSwitches(app);
  const second = withSupportContact(withProdSwitches(app));
  const hasNumber = (env: Record<string, string>) => typeof env.SUPPORT_WHATSAPP === "string" && env.SUPPORT_WHATSAPP !== "";
  assert.ok(!hasNumber(main), "absence: the main server's env has no SUPPORT_WHATSAPP");
  assert.ok(hasNumber(second), "presence: the same sensor sees the second app's number");
  assert.deepEqual(Object.keys(second).filter((k) => !(k in main)), ["SUPPORT_WHATSAPP"], "the second app adds SUPPORT_WHATSAPP and nothing else");
  for (const [k, v] of Object.entries(main)) assert.equal(second[k], v, `the second app keeps the main env's ${k}`);
  assert.match(SUPPORT_CONTACT_MOCK, /^\+3319900\d{4}$/, "the mock is in the +33 1 99 00 xx xx fiction range");
  assert.equal(SUPPORT_CONTACT_MOCK_DIGITS, SUPPORT_CONTACT_MOCK.slice(1));
  for (const l of ["fr", "he"]) {
    const url = supportWhatsappUrl("reception", l, second);
    assert.ok(url?.startsWith(`https://wa.me/${SUPPORT_CONTACT_MOCK_DIGITS}?text=`), `${l}: the app's own builder makes the wa.me link to the mock (${url})`);
    assert.ok(url?.startsWith(SUPPORT_CONTACT_LINK_PREFIX), `${l}: the prefix suite 94 expects is that link's start`);
    assert.equal(supportWhatsappUrl("reception", l, main), null, `${l}: the main env makes no link`);
  }
  console.log("ok: the second app = prod's switches + the mock SUPPORT_WHATSAPP only; the main env has none; the builder makes wa.me/<mock>");
}

// ── 3. scoped to suite 94 ────────────────────────────────────────────────────
{
  const flows = discoverBrowserSuites(ROOT).filter((s) => !s.control);
  assert.deepEqual([...SUPPORT_CONTACT_SUITES], ["modal-trap"]);
  for (const n of SUPPORT_CONTACT_SUITES) {
    assert.ok(flows.some((s) => s.name === n), `${n} is a flow suite`);
    assert.ok(groupOf(n), `${n} is in a CI group (its job passes the flag)`);
  }
  assert.deepEqual(supportContactSuiteEnv("modal-trap", "http://localhost:3999/"), { [SUPPORT_CONTACT_ENV]: "http://localhost:3999" });
  for (const s of flows.filter((x) => x.name !== "modal-trap")) assert.deepEqual(supportContactSuiteEnv(s.name, "http://localhost:3999"), {}, `${s.name} never gets the origin`);
  assert.deepEqual(supportContactSuiteEnv("modal-trap", ""), {}, "no app: no env");
  assert.equal(startsSupportContactApp("modal-trap", 3999), true);
  assert.equal(startsSupportContactApp("public-landing", 3999), false, "another suite never starts it");
  assert.equal(startsSupportContactApp("modal-trap", 0), false, "without the flag: never started");

  // The runner: the mock env is built once, in the second app's start; the main start is prod's block alone.
  assert.equal((runner.match(/withSupportContact\(/g) ?? []).length, 1, "withSupportContact is called once in the runner");
  const startFn = runner.slice(runner.indexOf("async function startSupportContactServer("), runner.indexOf("async function stopSupportContactServer("));
  assert.ok(startFn.includes("withSupportContact("), "that one call is inside startSupportContactServer");
  assert.match(runner, /await startServer\(base, \{ env: cleanEnv\(withProdSwitches\(appEnv\(base, databaseUrl\)\)\) \}\);/, "the main start: prod's switches, no support number");
  assert.match(runner, /\.\.\.supportContactSuiteEnv\(s\.name, /, "the suite env goes through the per-suite scope");
  assert.ok(!/BROWSER_SUPPORT_CONTACT_BASE_URL\s*:/.test(runner), "the runner never sets the env as a key by hand (only through supportContactSuiteEnv)");
  assert.match(runner, /if \(supportOrigin\) await stopSupportContactServer\(\);/, "stopped right after its suite");
  assert.match(groupSh, /run-browser-suites\.mjs --only "\$s" --skip-build --port 3988 --pg-port 21995 --support-contact-port 3989 /, "CI's group job passes the flag");
  console.log("ok: only modal-trap gets the origin and starts the app; the mock env is built once, in the second app's start; CI passes the flag");
}
