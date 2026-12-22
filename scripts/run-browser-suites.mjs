#!/usr/bin/env node
// `npm run test:browser`: the browser suites (scripts/tests/browser/
// NN-<name>.browser.test.ts), one Chromium, one suite at a time, in the VP's
// flow order, against a production build (`next build` + `next start`)
// backed by a throwaway database with MOCK accounts. NOT part of `npm test`.
// README: scripts/tests/browser/README.md.
//
//   npm run test:browser -- --base-url http://localhost:<port> --database-url postgres://...@127.0.0.1:<pg>/<db>
//       Against an ALREADY-STARTED app (a full run's / a gate's bundle-check
//       server): no build, no extra Postgres. The database URL is that app's
//       throwaway database, where the mock accounts are seeded. Both must be
//       local (localhost / 127.0.0.1), else the run refuses.
//       --auth-secret-file <path>: that app's AUTH_SECRET (a mode-600 file the
//       caller wrote), for the session-renewal flow; without it that flow
//       FAILS with a sentence naming this option (never a silent skip).
//   npm run test:browser -- --port <web> --pg-port <pg> [--skip-build]
//       STANDALONE: its own throwaway Postgres on 127.0.0.1:<pg>, migrate,
//       `next build` from a fresh tree (this worktree's .next is deleted first,
//       only that path; --skip-build reuses it instead), then
//       `next start` on <web>. ONE HEAVY JOB: needs slot approval. Both ports
//       come from the caller's range; the run refuses a busy one. Needs at
//       least 5 GiB free on the disk.
//       --main-base-url <url>: a SECOND already-started app built from
//       origin/main, on the SAME --database-url (the seed's mock accounts sign
//       in there too); suites read it as BROWSER_MAIN_BASE_URL to measure
//       main's behaviour before the fix in the same run (suite 91 section 0).
//       Local only; with --base-url only.
//       --mic-off-base-url <url>: a SECOND already-started app of the SAME
//       build started with prod's switches but VOX_MIC_TEST UNSET (the only
//       difference), on the same --database-url; suites read it as
//       BROWSER_MIC_OFF_BASE_URL. Used by suite 93's --captures only (the vox
//       home with the mic card off); the default run never reads it. Local
//       only; with --base-url only.
//       --voice-try-base-url <url>: a SECOND already-started app of the SAME
//       build started with prod's switches + VOICE_TRY=on (the only
//       difference; prod leaves it unset), on the same --database-url; suites
//       read it as BROWSER_VOICE_TRY_BASE_URL. Used by suite 93's --captures
//       only (the home try card's voice row, #669: its POST and the session
//       are faked in-page, nothing reaches the route's room); the default run
//       never reads it. Local only; with --base-url only.
//       --plan-checkout-base-url <url>: a SECOND already-started app of the
//       SAME build started with prod's switches + PLAN_CHECKOUT=on (the only
//       difference; prod leaves it unset, so the billing page's payment dialog
//       cannot open there), on the same --database-url; suites read it as
//       BROWSER_PLAN_CHECKOUT_BASE_URL. Used by suite 94 (modal-trap) only:
//       the billing payment dialog's keyboard / inert checks (its
//       create-payment POST is routed in-page: nothing reaches HYP). Without
//       it suite 94 prints "billing payment dialog: not measured". Local
//       only; with --base-url only.
//       --app-shell-base-url <url>: a SECOND already-started app with the vox
//       app shell ON (built from a copy of this tree with the shell's code
//       constant flipped: scripts/lib/app-shell-app.mjs SWITCH_FILE), started
//       with prod's switches on the same --database-url and with
//       SITE_HOSTS=vox=vox.localhost; suites read
//       it as BROWSER_APP_SHELL_BASE_URL. Used by suite 95 (app-shell) only;
//       without it suite 95 prints "app shell: not run" and runs nothing
//       else. Local only; with --base-url only.
//       --support-contact-base-url <url>: a SECOND already-started app of the
//       SAME build started with prod's switches + SUPPORT_WHATSAPP set to the
//       mock number of scripts/lib/support-contact-app.mjs (the only
//       difference), on the same --database-url; suite 94 alone reads it as
//       BROWSER_SUPPORT_CONTACT_BASE_URL (step (g): the deferred trial gate
//       WITH its support button). Local only; with --base-url only.
//   --support-contact-port <port>  (standalone, Chromium only; with --base-url
//                      use --support-contact-base-url): the same SECOND app,
//                      started by the run itself: `next start` of the run's
//                      own build on <port>, the same throwaway database,
//                      prod's switches + SUPPORT_WHATSAPP=<the mock number>
//                      (the main server's env is untouched). Started right
//                      before suite 94 and stopped (exact PID) right after,
//                      only that suite gets its origin; a run without suite
//                      94 never starts it. Its start is outside the suite's
//                      time. CI's browser-group.sh passes it on every suite.
//   --app-shell --app-shell-port <port>  (standalone only; with --base-url
//                      use --app-shell-base-url): a SECOND app with the vox
//                      app shell ON, built from a THROWAWAY COPY of this
//                      checkout in the run dir with the shell's code constant
//                      flipped to true (the literal found exactly once, else
//                      a refusal; the main checkout is never written): its own
//                      `next build`, then `next start` on the same throwaway
//                      database with prod's switches, on <port> (under
//                      --engine webkit behind its OWN TLS front, the run's
//                      cert, next start on an internal loopback port); the
//                      suites read its origin as BROWSER_APP_SHELL_BASE_URL
//                      (suite 95). Stopped by its exact PID, the copy removed
//                      (only its own path), its logs in the secret scan
//                      (scripts/lib/app-shell-app.mjs).
//   --voice-fake --voice-fake-port <port>  (standalone, Chromium only; with --base-url use
//                      --voice-fake-base-url <url>): THE FAKE-TRANSPORT PASS. A SECOND app built from a
//                      throwaway copy of this checkout with the mic test's fake door flipped on
//                      (components/voice-module-adapters/test-fake-gate.ts, scripts/lib/voice-fake-app.mjs):
//                      its own `next build` (its .next must carry the fake's marker), then `next start` on
//                      the run's database with prod's switches; the suites read it as
//                      BROWSER_VOICE_FAKE_BASE_URL. The run then starts ONLY suites 91 and 96, each running
//                      ONLY its live-states section (asserted always, viewport shots with --captures). The
//                      run's own build stays the real one. Never part of the default run.
//                      EVERY standalone run scans its own build: no trace of the fake
//                      (scripts/check-voice-fake-absent.mjs, canary first); a hit fails the run.
//   --only <name>      one flow suite (the presence controls always run first)
//   --group <name>     THE LOCAL WAY TO RUN THE BROWSER SUITES (VP 17/12): only
//                      the suites of these CI groups (repeatable or a comma list:
//                      focus, tile, switches, landing, flows), the SAME map as
//                      CI's jobs (scripts/lib/browser-groups.mjs, read by
//                      scripts/ci/browser-group.sh too). Prints each group's
//                      « flows » time and FAILS a group over 120 s. Not with
//                      --only (a group is several suites) nor the fake-transport
//                      pass. Without --group (the full run, mainly for
//                      --captures): no summed ceiling; each group's time and the
//                      rule are printed, and a WARNING when the 1-min load is high
//                      at the start (the full run must not run beside other
//                      heavy jobs). The proof is CI's per-group jobs (each 300 s,
//                      an ALERT line over 150 s).
//   --pass <list>      the NAMED PASSES (scripts/lib/browser-passes.mjs): a
//                      comma list of `default`, `save-dock`, `rtl-desktop`, or
//                      `all` (every named pass). Without it: the default run
//                      alone, which SKIPS the moved sections with one line each
//                      naming their pass. `--pass save-dock` runs only the
//                      suites holding that pass, and in them only its
//                      sections. `node scripts/browser-passes.mjs <base-sha>`
//                      prints the passes a change requires before merge.
//   --engine webkit    run on WebKit instead of Chromium (the default), from
//                      the cache only (never downloaded); a suite reads
//                      BROWSER_ENGINE and may run a subset there.
//                      Standalone WebKit runs over a LOCAL HTTPS origin
//                      (https://localhost:<web>): the app's CSP sends
//                      upgrade-insecure-requests and WebKit upgrades
//                      localhost (Chromium does not). A TLS front on <web>
//                      with a per-run self-signed cert (in the run dir,
//                      removed with it) forwards to `next start` on an
//                      internal loopback port (scripts/lib/browser-tls.mjs).
//   --captures <dir>   save captures there (outside the repo, or git-ignored);
//                      never committed. Default: no captures.
//   --numbers-dry      OPT-IN, standalone only, outside the flows' time (like
//                      --captures): after the run, ONE more server start with
//                      CONNECTOR_NUMBERS=dry (not prod's value) runs suite 93's
//                      number-list section alone, as a customer
//                      (scripts/lib/numbers-dry.mjs). Default: not run (the
//                      default run, prod's CONNECTOR_NUMBERS=on since 14/12,
//                      already runs the routed list; this adds the empty /
//                      error / refused states and their captures).
//   --list             print the suites
//
// The app's AUTH_SECRET reaches the suites only inside the mode-600 accounts
// file (key authSecret), never in an argument, an env var or a log: the
// session-renewal suite uses it to move its OWN mock session's token back in
// time (scripts/tests/browser/80-session-renewal.browser.test.ts).
//
// Rules (VP decision 09/12, §6 of the design note):
//   - the browser is NEVER downloaded during a run: missing, the run fails
//     with a plain sentence naming the README's one-time install step;
//   - one browser run per machine: the lock in scripts/lib/browser-lock.mjs
//     (a second run waits, a stale lock is taken over, nobody is killed);
//   - no fixed sleeps, no automatic retry: every wait is on a condition with a
//     timeout naming what it waited for; a red under load is re-run alone;
//   - every request to a non-local host is blocked (helpers.ts), and the run
//     prints the blocked requests by host;
//   - the processes it started are stopped by their exact PID, its Postgres
//     is removed, its lock released, on every exit path.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statfsSync, writeFileSync, openSync } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { removeBuildDir } from "./lib/browser-build-dir.mjs";
import { appOrigin, nextStartArgs, usesLocalHttps, INTERNAL_HOST } from "./lib/browser-origin.mjs";
import { freePort, generateLocalCert, httpsStatus, startTlsFront } from "./lib/browser-tls.mjs";
import { acquireBrowserLock, pidAlive, releaseBrowserLock } from "./lib/browser-lock.mjs";
import { headlessShellStatus, missingBrowserSentence, webkitStatus } from "./lib/browser-presence.mjs";
import { secretLeaks } from "./lib/browser-secret-scan.mjs";
import { FLOWS, flowListProblems, suiteVerdict } from "./lib/browser-verdict.mjs";
import { discoverBrowserSuites } from "./lib/test-discovery.mjs";
import { GROUP_FLAG, LOCAL_RULE_LINE, groupNames, groupOf, groupSuites, groupTimeLine, highLoadWarning, localGroupFailure, parseGroupList, BROWSER_GROUPS } from "./lib/browser-groups.mjs";
import { DEFAULT_PASS, PASS_FLAG, PASSES, parsePassList, passFlowSuites, passSuiteEnv } from "./lib/browser-passes.mjs";
import { NUMBERS_DRY_BANNER, NUMBERS_DRY_FLAG, numbersDrySuiteEnv, numbersDrySuites, withNumbersDry } from "./lib/numbers-dry.mjs";
import { withProdSwitches } from "./lib/prod-switches.mjs";
import { SUPPORT_CONTACT_BASE_URL_FLAG, SUPPORT_CONTACT_PORT_FLAG, startsSupportContactApp, supportContactOptionProblem, supportContactSuiteEnv, withSupportContact } from "./lib/support-contact-app.mjs";
import { VOICE_FAKE_BASE_URL_FLAG, VOICE_FAKE_ENV, VOICE_FAKE_FLAG, VOICE_FAKE_PORT_FLAG, VOICE_FAKE_SUITES, GATE_FILE, makeVoiceFakeCopy, removeVoiceFakeCopy, voiceFakeOptionProblem } from "./lib/voice-fake-app.mjs";
import { canaryLine as fakeCanaryLine, runCanary as runFakeCanary, verdict as fakeVerdict } from "./check-voice-fake-absent.mjs";
import { APP_SHELL_ENV, APP_SHELL_FLAG, APP_SHELL_PORT_FLAG, SWITCH_FILE, appShellOptionProblem, appShellPlan, loadShellSwitch, makeAppShellCopy, removeAppShellCopy } from "./lib/app-shell-app.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const MIN_FREE_BYTES = 5 * 1024 ** 3;
const t0 = Date.now();
// Everything this run prints (its own lines and, piped through below, every
// suite's stdout / stderr) is kept to be scanned for the AUTH_SECRET at the
// end (scripts/lib/browser-secret-scan.mjs): a hit fails the run.
const runOutput = [];
for (const stream of [process.stdout, process.stderr]) {
  const write = stream.write.bind(stream);
  stream.write = (chunk, ...rest) => {
    runOutput.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
    return write(chunk, ...rest);
  };
}
// The app's AUTH_SECRET: generated in standalone mode; read from
// --auth-secret-file in --base-url mode (absent: "", and the session-renewal
// suite fails naming the option). Never printed.
let authSecret = "";
/** A mock key per run: without SECRETS_KEY no number offer can be signed (every agent reads « numbers_closed »). */
const secretsKey = randomBytes(32).toString("base64");
const secs = (ms) => `${(ms / 1000).toFixed(1)}s`;

// ── Arguments ────────────────────────────────────────────────────────────
function usage(msg) {
  if (msg) console.error(msg);
  console.error(
    "usage: run-browser-suites.mjs [--list] [--group <name>[,…] | --only <name>] [--pass default|save-dock|rtl-desktop|all[,…]] [--captures <dir>] [--numbers-dry]\n" +
      "         (--base-url <url> --database-url <url> [--auth-secret-file <path>] [--main-base-url <url>] [--mic-off-base-url <url>] [--voice-try-base-url <url>] [--plan-checkout-base-url <url>] [--support-contact-base-url <url>] [--app-shell-base-url <url>] [--voice-fake-base-url <url>]) | (--port <web> --pg-port <pg> [--skip-build] [--support-contact-port <port>] [--app-shell --app-shell-port <port>] [--voice-fake --voice-fake-port <port>])",
  );
  process.exit(1);
}
const opts = { list: false, only: "", groupArgs: [], groups: [], baseUrl: "", mainBaseUrl: "", micOffBaseUrl: "", voiceTryBaseUrl: "", planCheckoutBaseUrl: "", supportContactBaseUrl: "", supportContactPort: 0, appShellBaseUrl: "", appShell: false, appShellPort: 0, voiceFake: false, voiceFakePort: 0, voiceFakeBaseUrl: "", databaseUrl: "", authSecretFile: "", port: 0, pgPort: 0, skipBuild: false, captures: "", engine: "chromium", passes: [DEFAULT_PASS], numbersDry: false };
{
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    const v = () => a[++i] ?? usage(`${a[i - 1]} needs a value`);
    switch (a[i]) {
      case "--list": opts.list = true; break;
      case "--only": opts.only = v(); break;
      case GROUP_FLAG: opts.groupArgs.push(v()); break;
      case PASS_FLAG:
        try {
          opts.passes = parsePassList(v());
        } catch (e) {
          usage(e.message);
        }
        break;
      case "--base-url": opts.baseUrl = v(); break;
      case "--main-base-url": opts.mainBaseUrl = v(); break;
      case "--mic-off-base-url": opts.micOffBaseUrl = v(); break;
      case "--voice-try-base-url": opts.voiceTryBaseUrl = v(); break;
      case "--plan-checkout-base-url": opts.planCheckoutBaseUrl = v(); break;
      case SUPPORT_CONTACT_BASE_URL_FLAG: opts.supportContactBaseUrl = v(); break;
      case SUPPORT_CONTACT_PORT_FLAG: opts.supportContactPort = Number(v()); break;
      case "--app-shell-base-url": opts.appShellBaseUrl = v(); break;
      case APP_SHELL_FLAG: opts.appShell = true; break;
      case VOICE_FAKE_FLAG: opts.voiceFake = true; break;
      case VOICE_FAKE_PORT_FLAG: opts.voiceFakePort = Number(v()); break;
      case VOICE_FAKE_BASE_URL_FLAG: opts.voiceFakeBaseUrl = v(); break;
      case APP_SHELL_PORT_FLAG: opts.appShellPort = Number(v()); break;
      case "--database-url": opts.databaseUrl = v(); break;
      case "--auth-secret-file": opts.authSecretFile = path.resolve(v()); break;
      case "--port": opts.port = Number(v()); break;
      case "--pg-port": opts.pgPort = Number(v()); break;
      case "--skip-build": opts.skipBuild = true; break;
      case "--engine": opts.engine = v(); break;
      case "--captures": opts.captures = path.resolve(v()); break;
      case NUMBERS_DRY_FLAG: opts.numbersDry = true; break;
      default: usage(`unknown argument: ${a[i]}`);
    }
  }
}

// --group: the CI groups' suites (scripts/lib/browser-groups.mjs, the one map); not with --only.
if (opts.groupArgs.length) {
  try {
    opts.groups = parseGroupList(opts.groupArgs);
  } catch (e) {
    usage(e.message);
  }
  if (opts.only) usage(`${GROUP_FLAG} and --only are exclusive: ${GROUP_FLAG} runs whole CI groups (groups: ${groupNames().join(", ")}), --only one suite`);
}
const inGroups = opts.groups.length ? groupSuites(opts.groups) : null;
const suites = discoverBrowserSuites(ROOT);
if (opts.list) {
  for (const s of suites) if (s.control || !inGroups || inGroups.has(s.name)) console.log(`${s.name}${s.control ? " (presence control, always run)" : ""}`);
  process.exit(0);
}
const flows = suites.filter((s) => !s.control);
// Every VP flow has a suite or an explicit deferral with a reason: else no run.
{
  const problems = flowListProblems(suites);
  if (problems.length) {
    console.error(`the browser flow list is inconsistent (scripts/lib/browser-verdict.mjs):\n${problems.map((p) => `  ${p}`).join("\n")}`);
    process.exit(1);
  }
}
// The flows this run's passes start (all of them with the default pass).
for (const [n, p] of Object.entries(PASSES)) {
  for (const suite of p.suites) {
    if (!flows.some((s) => s.name === suite)) {
      console.error(`the browser pass ${n} names the suite ${suite}, which is not a flow suite (scripts/lib/browser-passes.mjs)`);
      process.exit(1);
    }
  }
}
const passOnly = !opts.passes.includes(DEFAULT_PASS);
// The fake-transport pass: only the suites holding a live-states section (each runs only that section).
const fakePass = opts.voiceFake || !!opts.voiceFakeBaseUrl;
if (fakePass && opts.groups.length) usage(`${GROUP_FLAG} is not for the fake-transport pass (it starts suites ${VOICE_FAKE_SUITES.join(", ")} only)`);
const passFlows = (fakePass ? flows.filter((s) => VOICE_FAKE_SUITES.includes(s.name)) : passFlowSuites(flows, opts.passes)).filter((s) => !inGroups || inGroups.has(s.name));
if (inGroups) {
  if (!passFlows.length) {
    console.error(`${GROUP_FLAG} ${opts.groups.join(",")}: no suite of that group holds the passes ${opts.passes.join(", ")}`);
    process.exit(1);
  }
  for (const g of opts.groups) console.log(`group ${g}: suites ${BROWSER_GROUPS[g].join(", ")} (scripts/lib/browser-groups.mjs, the same map as CI's job)`);
}
if (fakePass) console.log(`fake-transport pass: suites ${VOICE_FAKE_SUITES.join(", ")}, their live-states section only (NOT the default run)`);
if (passOnly) {
  for (const n of opts.passes) console.log(`pass ${n}: suites ${PASSES[n].suites.join(", ")}, their moved sections only (${PASSES[n].sections.join("; ")}; measured ${PASSES[n].measured})`);
} else {
  for (const n of Object.keys(PASSES).filter((x) => !opts.passes.includes(x))) console.log(`pass ${n}: not in this run (${PASS_FLAG} ${n}); suites ${PASSES[n].suites.join(", ")} skip its sections with one line each`);
}
if (opts.only && !passFlows.some((s) => s.name === opts.only)) {
  if (flows.some((s) => s.name === opts.only)) {
    console.error(`--only ${opts.only}: that suite holds none of the passes ${opts.passes.join(", ")}`);
    process.exit(1);
  }
  console.error(`unknown browser suite: ${opts.only}\nvalid names:\n${flows.map((s) => `  ${s.name}`).join("\n")}`);
  process.exit(1);
}
const standalone = !opts.baseUrl;
{
  const p = appShellOptionProblem({ standalone, appShell: opts.appShell, appShellPort: opts.appShellPort, appShellBaseUrl: opts.appShellBaseUrl, port: opts.port, pgPort: opts.pgPort });
  if (p) usage(p);
  const f = voiceFakeOptionProblem({ standalone, voiceFake: opts.voiceFake, voiceFakePort: opts.voiceFakePort, voiceFakeBaseUrl: opts.voiceFakeBaseUrl, port: opts.port, pgPort: opts.pgPort, engine: opts.engine, appShell: opts.appShell || !!opts.appShellBaseUrl, numbersDry: opts.numbersDry, passOnly });
  if (f) usage(f);
  const sc = supportContactOptionProblem({ standalone, supportContactPort: opts.supportContactPort, supportContactBaseUrl: opts.supportContactBaseUrl, engine: opts.engine, otherPorts: [opts.port, opts.pgPort, opts.appShellPort, opts.voiceFakePort] });
  if (sc) usage(sc);
}
const isLocalHost = (h) => h === "localhost" || h === "127.0.0.1" || h === "[::1]";
if (standalone) {
  if (opts.databaseUrl) usage("--database-url goes with --base-url (standalone mode makes its own database)");
  if (opts.authSecretFile) usage("--auth-secret-file goes with --base-url (standalone mode generates its own AUTH_SECRET)");
  if (opts.mainBaseUrl) usage("--main-base-url goes with --base-url (main's app must share the run's database)");
  if (opts.micOffBaseUrl) usage("--mic-off-base-url goes with --base-url (the mic-off app must share the run's database)");
  if (opts.voiceTryBaseUrl) usage("--voice-try-base-url goes with --base-url (the voice-try app must share the run's database)");
  if (opts.planCheckoutBaseUrl) usage("--plan-checkout-base-url goes with --base-url (the plan-checkout app must share the run's database)");
  if (opts.appShellBaseUrl) usage("--app-shell-base-url goes with --base-url (the app-shell app must share the run's database)");
  for (const [k, p] of [["--port", opts.port], ["--pg-port", opts.pgPort]]) {
    if (!Number.isInteger(p) || p < 1024 || p > 65535) usage(`standalone mode needs ${k} <port> from your range`);
  }
} else {
  if (opts.port || opts.pgPort || opts.skipBuild) usage("--port / --pg-port / --skip-build are for standalone mode, not with --base-url");
  if (opts.numbersDry) usage(`${NUMBERS_DRY_FLAG} is for standalone mode: the run restarts ITS server with CONNECTOR_NUMBERS=dry (a --base-url app's env is not the runner's)`);
  if (!opts.databaseUrl) usage("--base-url needs --database-url (the started app's throwaway database, for the mock accounts)");
  let u, d;
  try {
    u = new URL(opts.baseUrl);
    d = new URL(opts.databaseUrl);
  } catch {
    usage("--base-url / --database-url must be URLs");
  }
  if (!isLocalHost(u.hostname)) usage(`refusing: --base-url must be local (localhost / 127.0.0.1), got ${u.hostname}`);
  if (!isLocalHost(d.hostname)) usage(`refusing: --database-url must be local (127.0.0.1 / localhost), got ${d.hostname}`);
  if (opts.mainBaseUrl) {
    let m;
    try {
      m = new URL(opts.mainBaseUrl);
    } catch {
      usage("--main-base-url must be a URL");
    }
    if (!isLocalHost(m.hostname)) usage(`refusing: --main-base-url must be local (localhost / 127.0.0.1), got ${m.hostname}`);
  }
  if (opts.micOffBaseUrl) {
    let m;
    try {
      m = new URL(opts.micOffBaseUrl);
    } catch {
      usage("--mic-off-base-url must be a URL");
    }
    if (!isLocalHost(m.hostname)) usage(`refusing: --mic-off-base-url must be local (localhost / 127.0.0.1), got ${m.hostname}`);
  }
  if (opts.voiceTryBaseUrl) {
    let m;
    try {
      m = new URL(opts.voiceTryBaseUrl);
    } catch {
      usage("--voice-try-base-url must be a URL");
    }
    if (!isLocalHost(m.hostname)) usage(`refusing: --voice-try-base-url must be local (localhost / 127.0.0.1), got ${m.hostname}`);
  }
  if (opts.planCheckoutBaseUrl) {
    let m;
    try {
      m = new URL(opts.planCheckoutBaseUrl);
    } catch {
      usage("--plan-checkout-base-url must be a URL");
    }
    if (!isLocalHost(m.hostname)) usage(`refusing: --plan-checkout-base-url must be local (localhost / 127.0.0.1), got ${m.hostname}`);
  }
  if (opts.supportContactBaseUrl) {
    let m;
    try {
      m = new URL(opts.supportContactBaseUrl);
    } catch {
      usage(`${SUPPORT_CONTACT_BASE_URL_FLAG} must be a URL`);
    }
    if (!isLocalHost(m.hostname)) usage(`refusing: ${SUPPORT_CONTACT_BASE_URL_FLAG} must be local (localhost / 127.0.0.1), got ${m.hostname}`);
  }
  if (opts.voiceFakeBaseUrl) {
    let m;
    try {
      m = new URL(opts.voiceFakeBaseUrl);
    } catch {
      usage(`${VOICE_FAKE_BASE_URL_FLAG} must be a URL`);
    }
    if (!isLocalHost(m.hostname)) usage(`refusing: ${VOICE_FAKE_BASE_URL_FLAG} must be local (localhost / 127.0.0.1), got ${m.hostname}`);
  }
  if (opts.appShellBaseUrl) {
    let m;
    try {
      m = new URL(opts.appShellBaseUrl);
    } catch {
      usage("--app-shell-base-url must be a URL");
    }
    if (!isLocalHost(m.hostname)) usage(`refusing: --app-shell-base-url must be local (localhost / 127.0.0.1), got ${m.hostname}`);
  }
}
if (opts.captures && opts.captures.startsWith(ROOT + path.sep)) {
  const ignored = spawnSync("git", ["check-ignore", "-q", opts.captures], { cwd: ROOT }).status === 0;
  if (!ignored) usage(`refusing: --captures ${opts.captures} is inside the repo and not git-ignored (captures are never committed)`);
}

// ── 1. The browser: present, or a plain sentence. Never downloaded. ───────
if (opts.engine !== "chromium" && opts.engine !== "webkit") usage(`--engine must be chromium or webkit, got ${opts.engine}`);
if (opts.engine === "webkit") {
  const wk = webkitStatus();
  if (!wk.complete) {
    console.error(`WebKit is not installed: playwright-core ${wk.version} needs webkit revision ${wk.revision} in ${wk.dir}. Nothing was downloaded.`);
    process.exit(1);
  }
  console.log(`browser: playwright-core ${wk.version}, WebKit r${wk.revision} (${wk.dir})`);
} else {
  const shell = headlessShellStatus();
  if (!shell.complete) {
    console.error(missingBrowserSentence(shell));
    process.exit(1);
  }
  console.log(`browser: playwright-core ${shell.version}, Chromium headless shell r${shell.revision} (${shell.dir})`);
}

// ── Cleanup: every exit path ──────────────────────────────────────────────
const RUN_DIR = path.join(ROOT, ".tmp", `browser-run-${process.pid}`);
const state = { lock: null, server: null, pgDir: "", browser: null, browserPid: 0, front: null, shellServer: null, shellFront: null, shellCopy: "", fakeServer: null, fakeCopy: "", supportServer: null };
// Standalone WebKit only: the local HTTPS origin (scripts/lib/browser-tls.mjs).
// tls = the per-run cert (in RUN_DIR/tls); internalPort = next start's port
// behind the TLS front. Chromium: both stay null / 0 and nothing changes.
const httpsRun = { tls: null, internalPort: 0 };

function stopPidGroup(pid, what) {
  if (!pid || !pidAlive(pid)) return;
  // The process was spawned detached: its group id is its own PID, so this
  // signals exactly the group this run created, nothing else.
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      process.kill(pid, "SIGTERM");
    } catch {}
  }
  console.log(`stopped ${what} (PID ${pid})`);
}
function stopPostgres() {
  if (!state.pgDir) return;
  if (existsSync(path.join(state.pgDir, "postmaster.pid"))) {
    spawnSync("pg_ctl", ["-D", state.pgDir, "-m", "fast", "-w", "stop"], { stdio: "ignore" });
    console.log("stopped the throwaway Postgres");
  }
  state.pgDir = "";
}
let cleaned = false;
function cleanupSync() {
  if (cleaned) return;
  cleaned = true;
  if (state.browserPid) stopPidGroup(state.browserPid, "Chromium");
  if (state.server) stopPidGroup(state.server.pid, "next start");
  if (state.shellServer) stopPidGroup(state.shellServer.pid, "next start (app shell)");
  if (state.fakeServer) stopPidGroup(state.fakeServer.pid, "next start (fake transport)");
  if (state.supportServer) stopPidGroup(state.supportServer.pid, "next start (support contact)");
  for (const k of ["front", "shellFront"]) {
    if (state[k]) {
      state[k].close();
      state[k] = null;
    }
  }
  stopPostgres();
  if (existsSync(RUN_DIR)) {
    rmSync(RUN_DIR, { recursive: true, force: true });
    console.log(`removed ${path.relative(ROOT, RUN_DIR)} (database, accounts file${httpsRun.tls ? ", local HTTPS cert" : ""})`);
  }
  if (state.lock) releaseBrowserLock(state.lock.lock);
}
process.on("exit", cleanupSync);
process.on("SIGINT", () => process.exit(130));
process.on("SIGTERM", () => process.exit(143));

// ── Helpers ───────────────────────────────────────────────────────────────
const SUITE_TIMEOUT_MS = 10 * 60_000;
/** Runs one suite file; a suite past SUITE_TIMEOUT_MS is stopped (its exact PID) and fails, naming itself. */
function runSuite(s, tsx, options) {
  return new Promise((resolve) => {
    const child = spawn(tsx, [s.file], { ...options, stdio: ["ignore", "pipe", "pipe"] });
    // Through this process's (captured) streams: shown live AND scanned.
    child.stdout.on("data", (d) => process.stdout.write(d));
    child.stderr.on("data", (d) => process.stderr.write(d));
    const timer = setTimeout(() => {
      console.error(`timed out after ${secs(SUITE_TIMEOUT_MS)} waiting for the suite ${s.name} to finish; stopping its PID ${child.pid}`);
      child.kill("SIGTERM");
    }, SUITE_TIMEOUT_MS);
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({ status: code ?? 1 });
    });
  });
}
/** Waits until check() is truthy, re-checking every intervalMs; fails naming `what`. */
async function until(what, check, { timeoutMs, intervalMs = 500 }) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const r = await check();
    if (r) return r;
    if (Date.now() > deadline) throw new Error(`timed out after ${secs(timeoutMs)} waiting for ${what}`);
    await new Promise((res) => setTimeout(res, intervalMs));
  }
}
function portBusy(port) {
  return new Promise((resolve) => {
    const s = net.createConnection({ host: "127.0.0.1", port });
    s.once("connect", () => (s.destroy(), resolve(true)));
    s.once("error", () => resolve(false));
  });
}
function run(cmd, args, { env, log, what, cwd = ROOT }) {
  const fd = openSync(log, "a");
  const r = spawnSync(cmd, args, { cwd, env, stdio: ["ignore", fd, fd] });
  if (r.status !== 0) {
    console.error(`${what} failed (exit ${r.status}); last lines of ${path.relative(ROOT, log)}:`);
    console.error(readFileSync(log, "utf8").split("\n").slice(-30).join("\n"));
    throw new Error(`${what} failed`);
  }
}
/** Standalone server: the vox site answers on vox.localhost (loopback, never DNS). */
const VOX_LOCAL_SITE_HOSTS = "vox=vox.localhost";
const cleanEnv = (extra) => ({ PATH: process.env.PATH, HOME: process.env.HOME, LANG: "en_US.UTF-8", NEXT_TELEMETRY_DISABLED: "1", ...extra });
async function serverAnswers(base) {
  try {
    const r = await fetch(new URL("/fr/login", base), { redirect: "manual" });
    return r.status === 200;
  } catch {
    return false;
  }
}

/** The standalone app's own env (the switches are added by the caller: prod's block, or the dry pass's). */
function appEnv(base, databaseUrl) {
  return {
    NODE_ENV: "production",
    DATABASE_URL: databaseUrl,
    AUTH_SECRET: authSecret,
    AUTH_TRUST_HOST: "true",
    AUTH_URL: base,
    // The vox site on its local host, so suite 92 reaches the vox public
    // pages (http://vox.localhost:<port>/fr…; https:// on the WebKit run). localhost itself is not
    // listed: it stays reception, as without SITE_HOSTS.
    SITE_HOSTS: VOX_LOCAL_SITE_HOSTS,
    SECRETS_KEY: secretsKey,
    SECRETS_KEY_ID: "browser-run",
  };
}
/** `next start` on opts.port with that env, waited for until it answers. */
async function startServer(base, { env }) {
  const next = require.resolve("next/dist/bin/next", { paths: [ROOT] });
  const out = openSync(path.join(RUN_DIR, "server.log"), "a");
  state.server = spawn("node", [next, ...nextStartArgs(opts.engine, opts.port, httpsRun.internalPort)], { cwd: ROOT, detached: true, stdio: ["ignore", out, out], env });
  // WebKit: next start answers on its internal port; the TLS front serves `base`.
  const direct = httpsRun.tls ? `http://${INTERNAL_HOST}:${httpsRun.internalPort}` : base;
  console.log(`server: next start on ${direct} (PID ${state.server.pid})`);
  let exited = null;
  state.server.once("exit", (code) => (exited = code ?? "signal"));
  await until(`next start (PID ${state.server.pid}) to answer 200 on ${direct}/fr/login`, async () => {
    if (exited !== null) throw new Error(`next start exited (${exited}) before answering; see the server log`);
    return serverAnswers(direct);
  }, { timeoutMs: 120_000 });
  if (httpsRun.tls) {
    state.front ??= await startTlsFront({ port: opts.port, key: httpsRun.tls.key, cert: httpsRun.tls.cert, targetPort: httpsRun.internalPort, targetHost: INTERNAL_HOST });
    // Through the front, TLS VERIFIED against the run's own cert (nothing switched off here).
    await until(`the TLS front to answer 200 on ${base}/fr/login`, async () => (await httpsStatus({ port: opts.port, path: "/fr/login", ca: httpsRun.tls.cert })) === 200, { timeoutMs: 30_000 });
    console.log(`server: TLS front on ${base} → next start on ${direct} (per-run self-signed cert, not printed)`);
  }
}
/**
 * --app-shell: the SECOND app, from a throwaway copy of this checkout with the shell's code constant
 * flipped on (scripts/lib/app-shell-app.mjs): its own build, then next start there on the same
 * database with prod's switches, on opts.appShellPort; under WebKit behind its own TLS front (the
 * run's cert). Returns its origin.
 */
async function startAppShellServer(databaseUrl) {
  const tc = Date.now();
  const sw = await loadShellSwitch(ROOT);
  state.shellCopy = makeAppShellCopy(ROOT, RUN_DIR, sw.flip);
  console.log(`app shell: copy in ${path.relative(ROOT, state.shellCopy)}, ${SWITCH_FILE} flipped on (${secs(Date.now() - tc)})`);
  const next = path.join(state.shellCopy, "node_modules", "next", "dist", "bin", "next");
  const tb = Date.now();
  console.log("app shell: next build (the copy) …");
  run("node", [next, "build"], { env: cleanEnv(), log: path.join(RUN_DIR, "build-app-shell.log"), what: "next build (app shell copy)", cwd: state.shellCopy });
  console.log(`app shell: build ok (${secs(Date.now() - tb)})`);
  const internalPort = httpsRun.tls ? await freePort() : 0;
  const plan = appShellPlan(opts.engine, opts.appShellPort, internalPort);
  const out = openSync(path.join(RUN_DIR, "server-app-shell.log"), "a");
  const env = cleanEnv(withProdSwitches(appEnv(plan.origin, databaseUrl)));
  state.shellServer = spawn("node", [next, ...plan.args], { cwd: state.shellCopy, detached: true, stdio: ["ignore", out, out], env });
  const pid = state.shellServer.pid;
  console.log(`server (app shell ON): next start on ${plan.direct} (PID ${pid})`);
  let exited = null;
  state.shellServer.once("exit", (code) => (exited = code ?? "signal"));
  await until(`next start (app shell, PID ${pid}) to answer 200 on ${plan.direct}/fr/login`, async () => {
    if (exited !== null) throw new Error(`next start (app shell) exited (${exited}) before answering; see server-app-shell.log`);
    return serverAnswers(plan.direct);
  }, { timeoutMs: 120_000 });
  if (plan.front) {
    state.shellFront = await startTlsFront({ port: plan.front.port, key: httpsRun.tls.key, cert: httpsRun.tls.cert, targetPort: plan.front.targetPort, targetHost: plan.front.targetHost });
    await until(`the app shell's TLS front to answer 200 on ${plan.origin}/fr/login`, async () => (await httpsStatus({ port: plan.front.port, path: "/fr/login", ca: httpsRun.tls.cert })) === 200, { timeoutMs: 30_000 });
    console.log(`server (app shell): TLS front on ${plan.origin} → next start on ${plan.direct} (the run's cert)`);
  }
  return plan.origin;
}

/** Stops the server this run started (its exact PID group) and waits for it to exit. */
async function stopServer() {
  if (!state.server || !pidAlive(state.server.pid)) return (state.server = null);
  const pid = state.server.pid;
  stopPidGroup(pid, "next start");
  try {
    await until(`next start (PID ${pid}) to exit after SIGTERM`, () => !pidAlive(pid), { timeoutMs: 20_000, intervalMs: 200 });
  } catch (e) {
    console.error(`${e.message}; sending SIGKILL to PID ${pid}`);
    try {
      process.kill(-pid, "SIGKILL");
    } catch {}
  }
  state.server = null;
}

/** Stops the app-shell server (its exact PID group), waited for, then its TLS front. */
async function stopAppShellServer() {
  if (state.shellServer && pidAlive(state.shellServer.pid)) {
    const pid = state.shellServer.pid;
    stopPidGroup(pid, "next start (app shell)");
    try {
      await until(`next start (app shell, PID ${pid}) to exit after SIGTERM`, () => !pidAlive(pid), { timeoutMs: 20_000, intervalMs: 200 });
    } catch (e) {
      console.error(`${e.message}; sending SIGKILL to PID ${pid}`);
      try {
        process.kill(-pid, "SIGKILL");
      } catch {}
    }
  }
  state.shellServer = null;
  if (state.shellFront) {
    state.shellFront.close();
    state.shellFront = null;
  }
  if (state.shellCopy) {
    const r = removeAppShellCopy(RUN_DIR, state.shellCopy);
    console.log(`app shell: copy ${r} (${path.relative(ROOT, state.shellCopy)})`);
    state.shellCopy = "";
  }
}

/** Stops the fake-transport server (its exact PID group), waited for, then removes its copy. */
async function stopVoiceFakeServer() {
  if (state.fakeServer && pidAlive(state.fakeServer.pid)) {
    const pid = state.fakeServer.pid;
    stopPidGroup(pid, "next start (fake transport)");
    try {
      await until(`next start (fake transport, PID ${pid}) to exit after SIGTERM`, () => !pidAlive(pid), { timeoutMs: 20_000, intervalMs: 200 });
    } catch (e) {
      console.error(`${e.message}; sending SIGKILL to PID ${pid}`);
      try {
        process.kill(-pid, "SIGKILL");
      } catch {}
    }
  }
  state.fakeServer = null;
  if (state.fakeCopy) {
    const r = removeVoiceFakeCopy(RUN_DIR, state.fakeCopy);
    console.log(`fake transport: copy ${r} (${path.relative(ROOT, state.fakeCopy)})`);
    state.fakeCopy = "";
  }
}

/**
 * --support-contact-port: the SECOND app (scripts/lib/support-contact-app.mjs): `next start` of the run's
 * OWN build (no copy, no build) on that port, the same database, prod's switches + the mock
 * SUPPORT_WHATSAPP. Chromium only (http). Returns its origin.
 */
async function startSupportContactServer(databaseUrl) {
  const port = opts.supportContactPort;
  if (await portBusy(port)) throw new Error(`port ${port} is busy: pick another from your range (${SUPPORT_CONTACT_PORT_FLAG})`);
  const next = require.resolve("next/dist/bin/next", { paths: [ROOT] });
  const origin = `http://localhost:${port}`;
  const out = openSync(path.join(RUN_DIR, "server-support-contact.log"), "a");
  const env = cleanEnv(withSupportContact(withProdSwitches(appEnv(origin, databaseUrl))));
  const ts = Date.now();
  state.supportServer = spawn("node", [next, "start", "-p", String(port)], { cwd: ROOT, detached: true, stdio: ["ignore", out, out], env });
  const pid = state.supportServer.pid;
  console.log(`server (support contact, SUPPORT_WHATSAPP = mock number): next start on ${origin} (PID ${pid}), for this suite only`);
  let exited = null;
  state.supportServer.once("exit", (code) => (exited = code ?? "signal"));
  await until(`next start (support contact, PID ${pid}) to answer 200 on ${origin}/fr/login`, async () => {
    if (exited !== null) throw new Error(`next start (support contact) exited (${exited}) before answering; see server-support-contact.log`);
    return serverAnswers(origin);
  }, { timeoutMs: 120_000 });
  console.log(`server (support contact): answering (${secs(Date.now() - ts)}, outside the suite's time)`);
  return origin;
}

/** Stops the support-contact server (its exact PID group), waited for. */
async function stopSupportContactServer() {
  if (state.supportServer && pidAlive(state.supportServer.pid)) {
    const pid = state.supportServer.pid;
    stopPidGroup(pid, "next start (support contact)");
    try {
      await until(`next start (support contact, PID ${pid}) to exit after SIGTERM`, () => !pidAlive(pid), { timeoutMs: 20_000, intervalMs: 200 });
    } catch (e) {
      console.error(`${e.message}; sending SIGKILL to PID ${pid}`);
      try {
        process.kill(-pid, "SIGKILL");
      } catch {}
    }
  }
  state.supportServer = null;
}

/** The build scan (scripts/check-voice-fake-absent.mjs): canary first, then `dir` must be fake-free / carry the fake. */
function fakeScan(dir, mode, what) {
  const c = runFakeCanary();
  console.log(`fake-transport scan (${what}): ${fakeCanaryLine(c)}`);
  if (!c.seen) throw new Error(`fake-transport scan (${what}): the canary was not seen: the scan is blind`);
  const v = fakeVerdict(dir, mode);
  console.log(`fake-transport scan (${what}): ${v.line}`);
  if (!v.pass) throw new Error(`fake-transport scan (${what}) failed`);
}

/**
 * --voice-fake: the fake-transport app, from a throwaway copy with the gate flipped on: its own build (scanned:
 * the marker MUST be there), then next start there on the same database with prod's switches. Returns its origin.
 */
async function startVoiceFakeServer(databaseUrl) {
  const tc = Date.now();
  state.fakeCopy = makeVoiceFakeCopy(ROOT, RUN_DIR);
  console.log(`fake transport: copy in ${path.relative(ROOT, state.fakeCopy)}, ${GATE_FILE} flipped on (${secs(Date.now() - tc)})`);
  const next = path.join(state.fakeCopy, "node_modules", "next", "dist", "bin", "next");
  const tb = Date.now();
  console.log("fake transport: next build (the copy) …");
  run("node", [next, "build"], { env: cleanEnv(), log: path.join(RUN_DIR, "build-voice-fake.log"), what: "next build (fake-transport copy)", cwd: state.fakeCopy });
  console.log(`fake transport: build ok (${secs(Date.now() - tb)})`);
  fakeScan(path.join(state.fakeCopy, ".next"), "present", "the fake copy's build");
  const origin = `http://localhost:${opts.voiceFakePort}`;
  const out = openSync(path.join(RUN_DIR, "server-voice-fake.log"), "a");
  const env = cleanEnv(withProdSwitches(appEnv(origin, databaseUrl)));
  state.fakeServer = spawn("node", [next, "start", "-p", String(opts.voiceFakePort)], { cwd: state.fakeCopy, detached: true, stdio: ["ignore", out, out], env });
  const pid = state.fakeServer.pid;
  console.log(`server (fake transport): next start on ${origin} (PID ${pid})`);
  let exited = null;
  state.fakeServer.once("exit", (code) => (exited = code ?? "signal"));
  await until(`next start (fake transport, PID ${pid}) to answer 200 on ${origin}/fr/login`, async () => {
    if (exited !== null) throw new Error(`next start (fake transport) exited (${exited}) before answering; see server-voice-fake.log`);
    return serverAnswers(origin);
  }, { timeoutMs: 120_000 });
  return origin;
}

let failed = 0;
const verdicts = [];
let appShellOrigin = "";
let voiceFakeOrigin = "";
const blockedByHost = new Map();
let flowsMs = 0;
let numbersDryMs = 0;
/** Each flow suite's time (ms), for the per-group lines. */
const suiteMs = new Map();
/** The full run: no --group, no --only (mainly for --captures). */
const fullRun = !opts.groups.length && !opts.only;

try {
  // ── 2. The lock: one browser run per machine ───────────────────────────
  state.lock = await acquireBrowserLock({ worktree: ROOT });
  // The machine's load at the start (the full run must not run beside other heavy jobs).
  {
    const load1 = os.loadavg()[0];
    const cores = os.availableParallelism();
    console.log(`load: 1-min ${load1.toFixed(2)} on ${cores} cores`);
    const w = fullRun ? highLoadWarning(load1, cores) : "";
    if (w) console.log(w);
  }
  mkdirSync(RUN_DIR, { recursive: true });
  chmodSync(RUN_DIR, 0o700);

  // ── 3. The app ─────────────────────────────────────────────────────────
  let base = opts.baseUrl.replace(/\/$/, "");
  let databaseUrl = opts.databaseUrl;
  if (opts.authSecretFile) {
    authSecret = readFileSync(opts.authSecretFile, "utf8").trim();
    if (!authSecret) throw new Error(`--auth-secret-file ${opts.authSecretFile} is empty`);
  }
  if (standalone) {
    authSecret = randomBytes(32).toString("hex");
    const free = statfsSync(ROOT);
    const freeBytes = free.bavail * free.bsize;
    if (freeBytes < MIN_FREE_BYTES) throw new Error(`STOP: ${(freeBytes / 1024 ** 3).toFixed(1)} GiB free on this disk, the standalone run needs 5 GiB; nothing started`);
    console.log(`disk: ${(freeBytes / 1024 ** 3).toFixed(0)} GiB free (≥ 5 GiB)`);
    for (const p of [opts.port, opts.pgPort, ...(opts.appShell ? [opts.appShellPort] : []), ...(opts.voiceFake ? [opts.voiceFakePort] : [])]) if (await portBusy(p)) throw new Error(`port ${p} is busy: pick another from your range`);
    state.pgDir = path.join(RUN_DIR, "pg");
    const pglog = path.join(RUN_DIR, "pg.log");
    run("initdb", ["-D", state.pgDir, "-A", "trust", "-U", "postgres"], { env: cleanEnv(), log: pglog, what: "initdb" });
    run("pg_ctl", ["-D", state.pgDir, "-o", `-p ${opts.pgPort} -k '' -c listen_addresses=127.0.0.1`, "-l", pglog, "-w", "-t", "60", "start"], {
      env: cleanEnv(),
      log: pglog,
      what: "the throwaway Postgres start",
    });
    run("createdb", ["-h", "127.0.0.1", "-p", String(opts.pgPort), "-U", "postgres", "browser"], { env: cleanEnv(), log: pglog, what: "createdb" });
    databaseUrl = `postgres://postgres@127.0.0.1:${opts.pgPort}/browser`;
    console.log(`postgres: throwaway on 127.0.0.1:${opts.pgPort} (${path.relative(ROOT, state.pgDir)})`);
    run("node", ["scripts/migrate.mjs"], { env: cleanEnv({ DATABASE_URL: databaseUrl }), log: path.join(RUN_DIR, "migrate.log"), what: "migrate" });
    const next = require.resolve("next/dist/bin/next", { paths: [ROOT] });
    if (opts.skipBuild) {
      if (!existsSync(path.join(ROOT, ".next", "BUILD_ID"))) throw new Error("--skip-build: this worktree has no production build (.next/BUILD_ID); run without it");
      console.log(`build: reused (.next/BUILD_ID ${readFileSync(path.join(ROOT, ".next", "BUILD_ID"), "utf8").trim()})`);
    } else {
      // A fresh build: this worktree's .next only (removeBuildDir refuses any other path).
      if (removeBuildDir(ROOT) === "removed") console.log("build: removed .next (fresh build)");
      else console.log("build: no .next to remove (fresh build)");
      const tb = Date.now();
      console.log("build: next build …");
      run("node", [next, "build"], { env: cleanEnv(), log: path.join(RUN_DIR, "build.log"), what: "next build" });
      console.log(`build: ok (${secs(Date.now() - tb)})`);
    }
    // The run's own build is the REAL one: no trace of the test-only fake transport (every standalone run).
    fakeScan(path.join(ROOT, ".next"), "absent", "the run's own build");
    // Chromium: http://localhost:<port>, as before. WebKit: https (scripts/lib/browser-origin.mjs).
    base = appOrigin(opts.engine, opts.port);
    if (usesLocalHttps(opts.engine)) {
      httpsRun.tls = generateLocalCert(RUN_DIR);
      httpsRun.internalPort = await freePort();
      console.log(`https: local origin ${base} for WebKit (cert in ${path.relative(ROOT, httpsRun.tls.dir)}, removed with the run dir)`);
    }
    // Prod's switches (scripts/lib/prod-switches.mjs, the ONE block).
    await startServer(base, { env: cleanEnv(withProdSwitches(appEnv(base, databaseUrl))) });
    if (opts.appShell) appShellOrigin = await startAppShellServer(databaseUrl);
    if (opts.voiceFake) voiceFakeOrigin = await startVoiceFakeServer(databaseUrl);
  } else {
    await until(`the started app to answer 200 on ${base}/fr/login`, () => serverAnswers(base), { timeoutMs: 30_000 });
    console.log(`server: already started at ${base} (no build, no extra Postgres)`);
  }

  // ── 4. The mock accounts: a password generated now, never printed ──────
  const password = randomBytes(18).toString("base64url");
  const bcrypt = require("bcryptjs");
  const hash = bcrypt.hashSync(password, 10);
  run("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-v", `h=${hash}`, "-f", "scripts/tests/browser/fixtures/seed.sql", databaseUrl], {
    env: cleanEnv(),
    log: path.join(RUN_DIR, "seed.log"),
    what: "the seed",
  });
  const accountsFile = path.join(RUN_DIR, "accounts.json");
  writeFileSync(accountsFile, JSON.stringify({ password, ...(authSecret ? { authSecret } : {}) }), { mode: 0o600 });
  console.log("seed: 24 mock accounts browser-NN@example.com (password generated for this run, not printed)");

  // ── 5. One Chromium for the run ─────────────────────────────────────────
  const pw = await import("playwright-core");
  // Chromium: every non-local host fails to resolve inside the browser (belt
  // and braces under helpers.ts's request block: preconnects, anything
  // unrouted). WebKit has no such switch: the request block alone.
  const server =
    opts.engine === "webkit"
      ? await pw.webkit.launchServer({ headless: true, host: "127.0.0.1" })
      : await pw.chromium.launchServer({
          headless: true,
          host: "127.0.0.1",
          args: ["--disable-gpu", "--force-color-profile=srgb", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE *.localhost, EXCLUDE 127.0.0.1"],
        });
  console.log(`engine: ${opts.engine}`);
  state.browser = server;
  state.browserPid = server.process().pid ?? 0;

  // ── 6. The suites: the presence controls first, then the flows in order ─
  const tsx = path.join(ROOT, "node_modules", ".bin", "tsx");
  /** Runs these suites against `base`; dryPass = the --numbers-dry pass (its own reports, verdicts tagged, its time outside the flows'). */
  const runSuites = async (list, dryPass) => {
    for (const s of list) {
      const report = path.join(RUN_DIR, `${s.name}${dryPass ? ".numbers-dry" : ""}.report.json`);
      console.log(`\n› ${s.file}${dryPass ? ` [${NUMBERS_DRY_BANNER}]` : ""}`);
      // The support-contact app: started for its suite alone, outside that suite's time, stopped right after it.
      const supportOrigin = standalone && !dryPass && startsSupportContactApp(s.name, opts.supportContactPort) ? await startSupportContactServer(databaseUrl) : "";
      const ts = Date.now();
      // Async, never spawnSync: the browser server lives in THIS process and
      // must keep answering the suite's connection while the suite runs.
      const r = await runSuite(s, tsx, {
        cwd: ROOT,
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          LANG: "en_US.UTF-8",
          BROWSER_SUITE: s.name,
          BROWSER_ENGINE: opts.engine,
          BROWSER_BASE_URL: base,
          ...(opts.mainBaseUrl ? { BROWSER_MAIN_BASE_URL: opts.mainBaseUrl.replace(/\/$/, "") } : {}),
          ...(opts.micOffBaseUrl ? { BROWSER_MIC_OFF_BASE_URL: opts.micOffBaseUrl.replace(/\/$/, "") } : {}),
          ...(opts.voiceTryBaseUrl ? { BROWSER_VOICE_TRY_BASE_URL: opts.voiceTryBaseUrl.replace(/\/$/, "") } : {}),
          ...(opts.planCheckoutBaseUrl ? { BROWSER_PLAN_CHECKOUT_BASE_URL: opts.planCheckoutBaseUrl.replace(/\/$/, "") } : {}),
          // Its suite only (scripts/lib/support-contact-app.mjs SUPPORT_CONTACT_SUITES).
          ...supportContactSuiteEnv(s.name, supportOrigin || opts.supportContactBaseUrl),
          ...(opts.appShellBaseUrl ? { [APP_SHELL_ENV]: opts.appShellBaseUrl.replace(/\/$/, "") } : {}),
          ...(appShellOrigin ? { [APP_SHELL_ENV]: appShellOrigin } : {}),
          ...(opts.voiceFakeBaseUrl ? { [VOICE_FAKE_ENV]: opts.voiceFakeBaseUrl.replace(/\/$/, "") } : {}),
          ...(voiceFakeOrigin ? { [VOICE_FAKE_ENV]: voiceFakeOrigin } : {}),
          BROWSER_WS_ENDPOINT: server.wsEndpoint(),
          BROWSER_ACCOUNTS_FILE: accountsFile,
          // The throwaway database (local, checked above): the scan limiter
          // probe reads its ledger there (helpers.ts scanLimiterState).
          BROWSER_DATABASE_URL: databaseUrl,
          BROWSER_REPORT_FILE: report,
          // The run's passes (scripts/lib/browser-passes.mjs): the suite runs or skips its moved sections.
          ...passSuiteEnv(opts.passes),
          ...(opts.captures ? { BROWSER_CAPTURES_DIR: opts.captures } : {}),
          // The dry pass only: suite 93 runs its number-list section alone.
          ...numbersDrySuiteEnv(dryPass),
        },
      });
      const ms = Date.now() - ts;
      if (supportOrigin) await stopSupportContactServer();
      if (!s.control && !dryPass) flowsMs += ms;
      if (!s.control && !dryPass) suiteMs.set(s.name, ms);
      if (dryPass) numbersDryMs += ms;
      let rep = null;
      try {
        rep = JSON.parse(readFileSync(report, "utf8"));
      } catch {}
      for (const [h, n] of Object.entries(rep?.blocked ?? {})) blockedByHost.set(h, (blockedByHost.get(h) ?? 0) + n);
      const v = suiteVerdict(r.status, rep);
      const tag = dryPass ? ` [${NUMBERS_DRY_BANNER}]` : "";
      if (v.passed) {
        verdicts.push(`passed   ${s.name}${tag} (${secs(ms)}, ${v.why})`);
      } else {
        verdicts.push(`FAILED   ${s.name}${tag} (${secs(ms)}): ${v.why}`);
        failed++;
        // A failed control means every sensor after it is unproven: stop.
        if (s.control) {
          console.error(`the presence control ${s.name} failed: the flows are not run (their sensors are unproven)`);
          return false;
        }
      }
    }
    return true;
  };
  const chosen = suites.filter((s) => s.control || (passFlows.includes(s) && (!opts.only || s.name === opts.only)));
  const controlsHeld = await runSuites(chosen, false);

  // ── 7. --numbers-dry (opt-in, standalone only): ONE more server start with
  // CONNECTOR_NUMBERS=dry, suite 93's number-list section alone. Never in the
  // default run; its time is not the flows' (the ceiling is unaffected).
  if (opts.numbersDry && standalone && controlsHeld) {
    console.log(`\n${NUMBERS_DRY_BANNER}: restarting the server with CONNECTOR_NUMBERS=dry for suite 93's number list`);
    await stopServer();
    await startServer(base, { env: cleanEnv(withNumbersDry(withProdSwitches(appEnv(base, databaseUrl)))) });
    await runSuites(numbersDrySuites(suites), true);
  }
  await server.close();
  state.browserPid = 0;
} catch (e) {
  console.error(`\n${e instanceof Error ? e.message : e}`);
  const log = path.join(RUN_DIR, "server.log");
  if (state.server && existsSync(log)) {
    console.error(`last lines of the server log:\n${readFileSync(log, "utf8").split("\n").slice(-30).join("\n")}`);
  }
  const fakeLog = path.join(RUN_DIR, "server-voice-fake.log");
  if (state.fakeServer && existsSync(fakeLog)) {
    console.error(`last lines of the fake-transport server log:\n${readFileSync(fakeLog, "utf8").split("\n").slice(-30).join("\n")}`);
  }
  const supportLog = path.join(RUN_DIR, "server-support-contact.log");
  if (state.supportServer && existsSync(supportLog)) {
    console.error(`last lines of the support-contact server log:\n${readFileSync(supportLog, "utf8").split("\n").slice(-30).join("\n")}`);
  }
  const shellLog = path.join(RUN_DIR, "server-app-shell.log");
  if (state.shellServer && existsSync(shellLog)) {
    console.error(`last lines of the app-shell server log:\n${readFileSync(shellLog, "utf8").split("\n").slice(-30).join("\n")}`);
  }
  failed++;
}

// Orderly stop: the server we started, by its exact PID (its own process
// group), waited for; then Postgres. The exit handler is the backstop.
if (state.browserPid) {
  stopPidGroup(state.browserPid, "Chromium");
  state.browserPid = 0;
}
await stopServer();
await stopAppShellServer();
await stopVoiceFakeServer();
await stopSupportContactServer();
if (state.front) {
  state.front.close();
  state.front = null;
}
stopPostgres();

// The AUTH_SECRET never appears in the run's output: this process's own
// lines, every suite's stdout / stderr, and the run's logs (still on disk:
// the exit handler removes them).
if (authSecret) {
  const where = [["the run's output", runOutput.join("")]];
  for (const f of ["server.log", "build.log", "migrate.log", "seed.log", "pg.log", "server-app-shell.log", "build-app-shell.log", "server-voice-fake.log", "build-voice-fake.log", "server-support-contact.log"]) {
    const file = path.join(RUN_DIR, f);
    if (existsSync(file)) where.push([path.relative(ROOT, file), readFileSync(file, "utf8")]);
  }
  let leaked = 0;
  for (const [name, text] of where) {
    const forms = secretLeaks(text, authSecret);
    if (forms.length) {
      leaked++;
      console.error(`SECRET LEAK: the run's AUTH_SECRET (${forms.join(", ")}) appears in ${name}`);
    }
  }
  if (leaked) failed++;
  else console.log(`secret scan: the AUTH_SECRET appears nowhere (${where.map(([n]) => n).join(", ")})`);
}

console.log("\nBrowser suites:");
for (const v of verdicts) console.log(`  ${v}`);
for (const f of FLOWS.filter((x) => x.deferred)) console.log(`  DEFERRED ${f.name}: ${f.deferred}`);
if (fakePass) console.log(`  (fake-transport pass: suites ${VOICE_FAKE_SUITES.join(", ")}, their live-states section only, NOT the default run)`);
if (opts.only) console.log(`  (--only ${opts.only}: the other flows were not selected; this is not a full browser run)`);
if (passOnly) console.log(`  (${PASS_FLAG} ${opts.passes.join(",")}: the named pass(es) only, NOT the default run; a group's 120 s local limit is measured without ${PASS_FLAG})`);
else if (opts.passes.length > 1) console.log(`  (${PASS_FLAG} ${opts.passes.join(",")}: the default run PLUS named pass(es): these times are not the default run's, a group's 120 s local limit is measured without ${PASS_FLAG})`);
if (opts.numbersDry) console.log(`  (${NUMBERS_DRY_FLAG}: suite 93's number list ran on a second server, ${NUMBERS_DRY_BANNER}, ${secs(numbersDryMs)}, NOT in the flows' time)`);
// Each group's « flows » time (VP 17/12): every group whose suites all ran in
// this run's default pass. Under --group, a group over 120 s FAILS the run.
// A --captures run is NOT the default run: it adds the captures-only sections (VP 17/12: the full / captures run
// stays available and is not held to the 120 s local limit), so its group times are printed, never judged.
{
  const timed = !passOnly && opts.passes.length === 1 && !fakePass && !opts.captures;
  const lines = [];
  for (const g of groupNames()) {
    const ran = BROWSER_GROUPS[g].filter((n) => suiteMs.has(n));
    if (!ran.length) continue;
    const sec = ran.reduce((t, n) => t + suiteMs.get(n), 0) / 1000;
    const whole = ran.length === BROWSER_GROUPS[g].length;
    lines.push(`  ${groupTimeLine(g, sec)}${whole ? "" : ` (${ran.length} of its ${BROWSER_GROUPS[g].length} suites)`}${timed ? "" : " (not the default run)"}`);
    if (opts.groups.includes(g) && timed && whole) {
      const f = localGroupFailure(g, sec);
      if (f) {
        lines.push(`  ${f}`);
        failed++;
      }
    }
  }
  const unGrouped = [...suiteMs.keys()].filter((n) => !groupOf(n));
  if (unGrouped.length) lines.push(`  (not in a CI group: ${unGrouped.join(", ")})`);
  if (lines.length) {
    console.log("Browser groups (scripts/lib/browser-groups.mjs):");
    for (const l of lines) console.log(l);
    console.log(`  ${LOCAL_RULE_LINE}${opts.groups.length ? "; a group's flows over 120 s fail the local run" : fullRun ? "; this full run enforces no summed ceiling" : ""}`);
  }
}
const hosts = [...blockedByHost.entries()].sort((a, b) => b[1] - a[1]);
console.log(
  `Blocked requests to non-local hosts: ${hosts.reduce((n, [, c]) => n + c, 0)}` +
    (hosts.length ? ` (${hosts.map(([h, c]) => `${h} ${c}`).join(", ")})` : ""),
);
console.log(`Browser suites: ${failed} failed; flows ${secs(flowsMs)}, total ${secs(Date.now() - t0)} (${standalone ? (opts.skipBuild ? "standalone, build reused" : "standalone, with build") : "--base-url"})`);
process.exit(failed ? 1 : 0);
