// Guards the browser test harness (npm run test:browser) WITHOUT a browser:
//   1. discovery: the browser suites are never part of `npm test`; the
//      presence controls come first, then the flows in the VP's order;
//   2. the dependency: playwright-core pinned EXACT, dev only, no install
//      script, no dependency of its own (npm ci fetches its tarball only);
//   3. a missing browser: the runner fails with the plain sentence naming the
//      README step, downloads nothing, takes no lock (presence control: the
//      same check sees a planted installed browser);
//   4. the machine-wide lock: a live holder makes a run WAIT (and it takes the
//      lock once released); a stale one (dead PID) is taken over with a line
//      saying so; the live holder is never killed; release removes only ours.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { acquireBrowserLock, lockHolder, lockPath, pidAlive, releaseBrowserLock } from "../lib/browser-lock.mjs";
import { headlessShellStatus } from "../lib/browser-presence.mjs";
import { FLOWS, flowListProblems, suiteVerdict } from "../lib/browser-verdict.mjs";
import { discoverBrowserSuites, discoverUnitTests } from "../lib/test-discovery.mjs";
import { ACCOUNTS, accountProblems, portlessSiteOrigin } from "./browser/helpers";
import { APP_SHELL_COPY_NAME, SWITCH_FILE, appShellCopyDir, appShellOptionProblem, appShellPlan, loadShellSwitch, makeAppShellCopy, removeAppShellCopy } from "../lib/app-shell-app.mjs";
import { VOX_APP_SHELL_OFF_LINE as SWITCH_OFF, VOX_APP_SHELL_ON_LINE as SWITCH_ON, VOX_APP_SHELL_SOURCE, voxAppShellFlippedOn as flipShellSwitch } from "../../lib/vox-app-shell-switch";

/** The lock test's live holder: alive while its parent is, never longer than 60 s (no orphan). */
const HOLDER_SCRIPT = [
  "const parent = Number(process.argv[1]);",
  "setInterval(() => { try { process.kill(parent, 0); } catch { process.exit(0); } }, 200);",
  "setTimeout(() => process.exit(0), 60_000);",
].join(" ");

const root = path.resolve(__dirname, "..", "..");

async function main() {
  // ── 1. Discovery ──────────────────────────────────────────────────────
  const browser = discoverBrowserSuites();
  assert.ok(browser.length >= 12, `expected the 2 controls + 10 flows, found ${browser.length}`);
  const unit = discoverUnitTests();
  for (const s of browser) assert.ok(!unit.includes(s.file), `npm test would run the browser suite ${s.file}`);
  const firstFlow = browser.findIndex((s) => !s.control);
  assert.deepEqual(browser.slice(0, firstFlow).map((s) => s.name), ["request-block", "helpers"]);
  assert.ok(browser.slice(firstFlow).every((s) => !s.control), "a presence control after a flow");
  assert.deepEqual(
    browser.filter((s) => !s.control).map((s) => s.name).slice(0, 15),
    ["no-accidental-save", "silent-save-block", "scan-x", "save-bar-390", "glow-controls", "scan-dialog-a11y", "url-field-focus", "session-renewal", "focus-visible", "tile-open", "switches", "public-landing", "modal-trap", "app-shell", "vox-voice"],
    "the flows must run in the VP's order",
  );
  console.log(`ok: ${browser.length} browser suites, none in npm test; controls first, flows in the VP's order`);

  // ── 1b. No silent skip ────────────────────────────────────────────────
  // Presence: a suite that ran checks passes.
  assert.deepEqual(suiteVerdict(0, { checks: 3 }), { passed: true, why: "3 checks" });
  // Planted skips: exit 0 with no check, no report, a "pending" report → each FAILS.
  assert.equal(suiteVerdict(0, { checks: 0 }).passed, false, "a planted skip (exit 0, 0 checks) must be red");
  assert.equal(suiteVerdict(0, null).passed, false, "exit 0 without a report must be red");
  assert.equal(suiteVerdict(0, { pending: "waits for something" } as { checks?: number }).passed, false, "a PENDING report must be red");
  assert.equal(suiteVerdict(1, { checks: 9 }).passed, false);
  console.log(`ok: probe: a planted skip → «${suiteVerdict(0, { checks: 0 }).why}»; no report or a PENDING report → red; 3 checks → passed`);
  // The real flow list: every VP flow has a suite; no deferral remains (flow 5,
  // session renewal, shipped its suite).
  assert.deepEqual(flowListProblems(browser), [], flowListProblems(browser).join("; "));
  assert.deepEqual(FLOWS.filter((f) => f.deferred).map((f) => f.name), [], "no flow is deferred");
  // Planted: a flow with no suite, a dropped suite, a deferred flow that has a suite, a deferral without a reason → each a problem.
  const planted = [...FLOWS, { name: "planted-flow" }];
  assert.match(flowListProblems(browser, planted).join(), /planted-flow has no suite and no deferral: a silent skip/);
  assert.match(flowListProblems(browser.filter((s) => s.name !== "session-renewal")).join(), /session-renewal has no suite and no deferral/);
  const deferredWithSuite = FLOWS.map((f) => (f.name === "session-renewal" ? { ...f, deferred: "planted deferral reason" } : f));
  assert.match(flowListProblems(browser, deferredWithSuite).join(), /session-renewal is deferred but has a suite/);
  assert.match(flowListProblems(browser, [...FLOWS, { name: "planted-flow", deferred: " " }]).join(), /planted-flow is deferred without a reason/);
  console.log(`ok: FLOWS: ${FLOWS.length} flows with suites, none deferred; a planted suiteless / dropped / deferred-with-suite / reasonless flow → a problem`);
  // No suite source can mark itself pending or exit early on success.
  for (const s of browser) {
    const src = readFileSync(path.join(root, s.file), "utf8");
    assert.ok(!/\bpending\(|process\.exit\(0\)|GATE-\d+/.test(src), `${s.file} has a skip path (pending( / process.exit(0) / a GATE)`);
  }
  console.log("ok: no browser suite has a pending( / process.exit(0) / GATE skip path");

  // ── 1c. Accounts: each seeded account has one owner ───────────────────
  const seed = readFileSync(path.join(root, "scripts", "tests", "browser", "fixtures", "seed.sql"), "utf8");
  const seedCount = Number(/generate_series\(1, (\d+)\)/.exec(seed)?.[1]);
  assert.ok(seedCount > 0, "the seed's account count is readable");
  // Probe: a planted duplicate (the spare on a flow's account), a number
  // outside the seed, a number listed twice → each a problem.
  assert.match(accountProblems({ ...ACCOUNTS, spare: [16] }, seedCount).join(), /account 16 is used by both url-field-focus and spare/);
  assert.match(accountProblems({ ...ACCOUNTS, spare: [seedCount + 1] }, seedCount).join(), /is not seeded/);
  assert.match(accountProblems({ helpers: [1, 1] }, seedCount).join(), /lists account 1 twice/);
  assert.deepEqual(accountProblems(ACCOUNTS, seedCount), [], accountProblems(ACCOUNTS, seedCount).join("; "));
  const helpersSuite = readFileSync(path.join(root, "scripts", "tests", "browser", "01-helpers.browser.test.ts"), "utf8");
  assert.match(helpersSuite, /const SPARE = ACCOUNTS\.spare\[0\]/, "01-helpers takes its spare from ACCOUNTS");
  console.log(`ok: accounts: ${Object.values(ACCOUNTS).flat().length} owned accounts, one owner each, all seeded (1..${seedCount}); a planted duplicate / unseeded / repeated number → a problem`);

  // ── 2. The dependency ─────────────────────────────────────────────────
  const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  assert.equal(pkg.scripts["test:browser"], "node scripts/run-browser-suites.mjs");
  assert.ok(!pkg.dependencies["playwright-core"], "playwright-core is dev only");
  const pinned = pkg.devDependencies["playwright-core"];
  assert.match(pinned, /^\d+\.\d+\.\d+$/, `playwright-core must be pinned exact, got ${pinned}`);
  assert.ok(!pkg.devDependencies["@playwright/test"] && !pkg.devDependencies.playwright, "one package only: playwright-core");
  const lock = JSON.parse(readFileSync(path.join(root, "package-lock.json"), "utf8"));
  const entry = lock.packages["node_modules/playwright-core"];
  assert.equal(entry.version, pinned);
  assert.ok(!entry.hasInstallScript, "playwright-core must have no install script");
  assert.ok(!entry.dependencies, "playwright-core must pull no dependency");
  console.log(`ok: playwright-core ${pinned} exact, dev only, no install script, no dependency`);

  // ── 3. A missing browser ──────────────────────────────────────────────
  const tmp = mkdtempSync(path.join(os.tmpdir(), "browser-harness-"));
  try {
    const cache = path.join(tmp, "no-such-cache");
    const lockRoot = path.join(tmp, "locks");
    mkdirSync(lockRoot);
    const r = spawnSync("node", ["scripts/run-browser-suites.mjs", "--port", "45989", "--pg-port", "45988"], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: cache, BROWSER_LOCK_ROOT: lockRoot },
    });
    assert.equal(r.status, 1, `missing browser: exit ${r.status}`);
    assert.match(r.stderr, /^The browser is not installed: playwright-core \S+ needs its Chromium headless shell/);
    assert.match(r.stderr, /Nothing was downloaded/);
    assert.match(r.stderr, /scripts\/tests\/browser\/README\.md/);
    assert.ok(!existsSync(cache), "the run must not create (download into) the browser cache");
    assert.ok(!existsSync(lockPath(lockRoot)), "a run without a browser must not take the lock");
    console.log(`ok: missing browser → exit 1, «${r.stderr.trim().slice(0, 70)}…», nothing downloaded, no lock`);
    // The AUTH_SECRET file is for --base-url only: standalone generates its own.
    const s = spawnSync("node", ["scripts/run-browser-suites.mjs", "--port", "45989", "--pg-port", "45988", "--auth-secret-file", path.join(tmp, "none")], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: cache, BROWSER_LOCK_ROOT: lockRoot },
    });
    assert.equal(s.status, 1);
    assert.match(s.stderr, /--auth-secret-file goes with --base-url/);
    console.log("ok: --auth-secret-file in standalone mode → refused (standalone generates its own secret)");
    // Presence control: the same check sees a planted installed browser.
    const planted = headlessShellStatus({ PLAYWRIGHT_BROWSERS_PATH: cache });
    mkdirSync(planted.dir, { recursive: true });
    writeFileSync(path.join(planted.dir, "INSTALLATION_COMPLETE"), "");
    assert.equal(headlessShellStatus({ PLAYWRIGHT_BROWSERS_PATH: cache }).complete, true);
    console.log(`ok: presence: a planted chromium_headless_shell-${planted.revision} is seen as installed`);

    // ── 4. The lock ──────────────────────────────────────────────────────
    // a. A live holder (a child we start): the run waits, says who, and
    //    takes the lock once the holder releases it.
    // The holder can never outlive this test: it exits when its parent (this process) is gone, and
    // after 60 s at most, so a killed or crashed run leaves no orphan on the shared machine.
    const holder = spawn("node", ["-e", HOLDER_SCRIPT, String(process.pid)], { stdio: "ignore" });
    try {
      const lock = lockPath(lockRoot);
      mkdirSync(lock);
      writeFileSync(path.join(lock, "pid"), String(holder.pid));
      writeFileSync(path.join(lock, "worktree"), "/mock/holder-worktree");
      const logs: string[] = [];
      const got = await acquireBrowserLock({
        root: lockRoot,
        worktree: "/mock/me",
        pollMs: 20,
        timeoutMs: 10_000,
        log: (s: string) => {
          logs.push(s);
          // The holder's run ends: its exit trap removes its lock.
          if (s.includes("held by")) rmSync(lock, { recursive: true, force: true });
        },
      });
      assert.match(logs[0], new RegExp(`held by PID ${holder.pid} \\(worktree /mock/holder-worktree`));
      assert.match(logs[1], /taken/);
      assert.equal(lockHolder(got.lock).pid, String(process.pid));
      assert.ok(pidAlive(holder.pid!), "the holder must never be killed");
      console.log(`ok: a live holder → «${logs[0]}», then taken once released; the holder is alive`);
      got.release();
      assert.ok(!existsSync(lock));

      // b. Still held: the wait ends on its timeout, naming the holder; nobody killed.
      mkdirSync(lock);
      writeFileSync(path.join(lock, "pid"), String(holder.pid));
      await assert.rejects(
        acquireBrowserLock({ root: lockRoot, pollMs: 20, timeoutMs: 200, log: () => {} }),
        new RegExp(`timed out after 0s waiting for the browser lock .* held by PID ${holder.pid}`),
      );
      assert.ok(pidAlive(holder.pid!) && existsSync(lock), "the live holder and its lock stay");
      console.log("ok: a holder that stays → the wait times out naming it; its process and lock untouched");
      // release() removes only our own lock.
      releaseBrowserLock(lock, process.pid);
      assert.ok(existsSync(lock), "release must not remove another run's lock");
      rmSync(lock, { recursive: true, force: true });
      console.log("ok: release removes only a lock whose PID file is ours");
    } finally {
      holder.kill();
    }

    // No orphan: a parent that dies without a cleanup (no finally ran) takes its holder with it.
    {
      const parent = spawnSync(
        "node",
        ["-e", `const c = require("node:child_process").spawn("node", ["-e", ${JSON.stringify(HOLDER_SCRIPT)}, String(process.pid)], { stdio: "ignore", detached: true }); c.unref(); process.stdout.write(String(c.pid)); process.exit(0);`],
        { encoding: "utf8" },
      );
      const orphan = Number(parent.stdout);
      assert.ok(orphan > 0, `the parent reported its holder's PID (${parent.stdout}${parent.stderr})`);
      const deadline = Date.now() + 3_000;
      while (pidAlive(orphan) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
      const alive = pidAlive(orphan);
      if (alive) process.kill(orphan); // never leave it behind, even when RED
      assert.ok(!alive, `the holder PID ${orphan} outlived its parent (an orphan on the shared machine)`);
      console.log(`ok: no orphan: a holder whose parent died without cleanup exited by itself (PID ${orphan})`);
    }

    // c. A stale lock (the PID of a process that has exited).
    const dead = spawnSync("node", ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" });
    const deadPid = Number(dead.stdout);
    assert.ok(deadPid > 0 && !pidAlive(deadPid));
    const lock = lockPath(lockRoot);
    mkdirSync(lock);
    writeFileSync(path.join(lock, "pid"), String(deadPid));
    writeFileSync(path.join(lock, "worktree"), "/mock/crashed-run");
    const logs: string[] = [];
    const got = await acquireBrowserLock({ root: lockRoot, worktree: "/mock/me", pollMs: 20, timeoutMs: 5_000, log: (s: string) => logs.push(s) });
    assert.match(logs[0], new RegExp(`STALE lock taken over: its PID ${deadPid} is dead \\(worktree /mock/crashed-run`));
    assert.equal(lockHolder(got.lock).pid, String(process.pid));
    got.release();
    console.log(`ok: a stale lock → «${logs[0].slice(0, 90)}…», then ours`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}


// mirrorProdPortlessOrigin's rule (VP 13/12, option B): ONLY the port goes, ONLY on a POST, ONLY
// when the Origin is the same LOCAL site host as the request; anything else is left untouched.
{
  const url = "http://vox.localhost:3973/fr/connexion";
  assert.equal(portlessSiteOrigin("http://vox.localhost:3973", "POST", url), "http://vox.localhost", "same local site host: the port goes");
  assert.equal(portlessSiteOrigin("http://foreign.example.com", "POST", url), null, "a foreign Origin is left untouched (the check must still refuse it)");
  assert.equal(portlessSiteOrigin("http://localhost:3973", "POST", url), null, "another local host is left untouched");
  assert.equal(portlessSiteOrigin("http://vox.localhost:3973", "GET", url), null, "not a POST: untouched");
  assert.equal(portlessSiteOrigin(undefined, "POST", url), null, "no Origin: untouched");
  assert.equal(portlessSiteOrigin("http://vox.localhost", "POST", url), null, "already port-less: untouched");
  assert.equal(portlessSiteOrigin("http://localhost:3973", "POST", "http://localhost:3973/fr/login"), null, "the reception host is not a site host: untouched");
  console.log("  ✓ mirrorProdPortlessOrigin: only the port of the same local site host's Origin, only on POST");
}

// --app-shell (suite 95's shell-ON app, scripts/lib/app-shell-app.mjs): the options, the flip of the
// code constant (exactly once), the copy (inside the run dir, the main tree untouched), its removal
// (only its own path), and the per-engine plan (webkit: its own TLS front).
{
  const base = { standalone: true, appShell: true, appShellPort: 45990, appShellBaseUrl: "", port: 45989, pgPort: 45995 };
  assert.equal(appShellOptionProblem(base), null, "standalone --app-shell with its port: fine");
  assert.equal(appShellOptionProblem({ ...base, appShell: false, appShellPort: 0 }), null, "neither flag: fine");
  assert.match(appShellOptionProblem({ ...base, appShell: false }) ?? "", /--app-shell-port goes with --app-shell/);
  assert.match(appShellOptionProblem({ ...base, standalone: false }) ?? "", /standalone mode.*--app-shell-base-url/);
  assert.match(appShellOptionProblem({ ...base, appShellBaseUrl: "http://localhost:1" }) ?? "", /exclusive/);
  assert.match(appShellOptionProblem({ ...base, appShellPort: 0 }) ?? "", /needs --app-shell-port/);
  assert.match(appShellOptionProblem({ ...base, appShellPort: 80 }) ?? "", /needs --app-shell-port/);
  assert.match(appShellOptionProblem({ ...base, appShellPort: 45989 }) ?? "", /must differ/);
  assert.match(appShellOptionProblem({ ...base, appShellPort: 45995 }) ?? "", /must differ/);

  assert.equal(SWITCH_FILE, VOX_APP_SHELL_SOURCE, "the harness's SWITCH_FILE is the switch module's own path");
  // The shell is served ON (PR 2 of #725): the real file holds the ON line, so --app-shell's copy is not needed
  // (the main build IS the shell-ON app) and the flip helper refuses it, loudly, as designed.
  assert.ok(readFileSync(path.join(root, SWITCH_FILE), "utf8").split(SWITCH_ON).length === 2, "the real switch file holds the ON line exactly once (served ON)");
  const src = `// a comment\n${SWITCH_OFF}\nexport const OTHER = 1;\n`;
  const flipped = flipShellSwitch(src);
  assert.ok(flipped.includes(SWITCH_ON) && !flipped.includes(SWITCH_OFF), "the literal flipped on");
  assert.equal(flipped.replace(SWITCH_ON, SWITCH_OFF), src, "nothing else changed");
  assert.throws(() => flipShellSwitch("export const OTHER = 1;\n"), /exactly one.*found 0/, "0 literals → refusal");
  assert.throws(() => flipShellSwitch(`${SWITCH_OFF}\n${SWITCH_OFF}\n`), /exactly one.*found 2/, "2 literals → refusal");
  assert.throws(() => flipShellSwitch(SWITCH_ON), /found 0/, "already on (no off literal) → refusal");

  assert.deepEqual(appShellPlan("chromium", 45990, 0), { origin: "http://localhost:45990", args: ["start", "-p", "45990"], direct: "http://localhost:45990", front: null }, "chromium: plain http, no front");
  assert.deepEqual(
    appShellPlan("webkit", 45990, 51234),
    { origin: "https://localhost:45990", args: ["start", "-p", "51234", "-H", "localhost"], direct: "http://localhost:51234", front: { port: 45990, targetPort: 51234, targetHost: "localhost" } },
    "webkit: https on its own port, its OWN TLS front → next start on an internal port, -H localhost",
  );

  const tmp = mkdtempSync(path.join(os.tmpdir(), "app-shell-"));
  try {
    const runDir = path.join(tmp, "run");
    const copy = appShellCopyDir(runDir);
    assert.equal(path.dirname(copy), path.resolve(runDir), "the copy is directly inside the run dir");
    assert.equal(path.basename(copy), APP_SHELL_COPY_NAME);

    // A tiny checkout: the switch, a tracked file, an untracked one, an ignored one, node_modules.
    const repo = path.join(tmp, "repo");
    mkdirSync(path.join(repo, path.dirname(SWITCH_FILE)), { recursive: true });
    mkdirSync(path.join(repo, "node_modules", "dep"), { recursive: true });
    writeFileSync(path.join(repo, SWITCH_FILE), `${SWITCH_OFF}\n`);
    writeFileSync(path.join(repo, "tracked.txt"), "t");
    writeFileSync(path.join(repo, "untracked.txt"), "u");
    writeFileSync(path.join(repo, "secret.local"), "ignored");
    writeFileSync(path.join(repo, ".gitignore"), "node_modules/\n*.local\n");
    writeFileSync(path.join(repo, "node_modules", "dep", "index.js"), "module.exports = 1;");
    for (const args of [["init", "-q"], ["add", "tracked.txt", SWITCH_FILE, ".gitignore"]]) assert.equal(spawnSync("git", args, { cwd: repo }).status, 0, `git ${args[0]}`);
    const made = makeAppShellCopy(repo, runDir, flipShellSwitch);
    assert.equal(made, copy, "the copy lands at appShellCopyDir(runDir)");
    assert.equal(readFileSync(path.join(copy, SWITCH_FILE), "utf8"), `${SWITCH_ON}\n`, "the copy's switch is ON");
    assert.equal(readFileSync(path.join(repo, SWITCH_FILE), "utf8"), `${SWITCH_OFF}\n`, "the checkout's switch is untouched");
    assert.ok(existsSync(path.join(copy, "tracked.txt")) && existsSync(path.join(copy, "untracked.txt")), "tracked + untracked files copied");
    assert.ok(!existsSync(path.join(copy, "secret.local")), "an ignored file is not copied");
    assert.ok(existsSync(path.join(copy, "node_modules", "dep", "index.js")), "node_modules cloned");
    assert.throws(() => makeAppShellCopy(repo, runDir, flipShellSwitch), /already exists/, "a second copy over the first → refusal");

    // The removal: only the copy's own path.
    const sibling = path.join(runDir, "accounts-like");
    mkdirSync(sibling);
    assert.throws(() => removeAppShellCopy(runDir, sibling), /refusing to remove/, "a sibling in the run dir → refusal");
    assert.throws(() => removeAppShellCopy(runDir, runDir), /refusing to remove/, "the run dir itself → refusal");
    assert.throws(() => removeAppShellCopy(runDir, repo), /refusing to remove/, "the checkout → refusal");
    assert.equal(removeAppShellCopy(runDir, copy), "removed");
    assert.ok(!existsSync(copy) && existsSync(sibling) && existsSync(path.join(repo, SWITCH_FILE)), "only the copy is gone");
    assert.equal(removeAppShellCopy(runDir, copy), "absent");

    // A checkout without the literal: the copy refuses loudly.
    writeFileSync(path.join(repo, SWITCH_FILE), "export const VOX_APP_SHELL_SERVED = false;\n");
    assert.throws(() => makeAppShellCopy(repo, path.join(tmp, "run2"), flipShellSwitch), /exactly one.*found 0/, "no exact OFF line in the checkout → refusal");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  // The runner: the second app gets prod's switches (no env switch: the shell is a code constant), its logs are scanned.
  const runner = readFileSync(path.join(root, "scripts", "run-browser-suites.mjs"), "utf8");
  assert.ok(/const env = cleanEnv\(withProdSwitches\(appEnv\(plan\.origin, databaseUrl\)\)\);/.test(runner), "the app-shell app: prod's switches, AUTH_URL = its own origin");
  assert.ok(/"server-app-shell\.log", "build-app-shell\.log"/.test(runner), "the app-shell app's logs are in the secret scan");
  assert.ok(/cwd: state\.shellCopy/.test(runner), "the app-shell app builds and starts IN the copy");
  console.log("  ✓ --app-shell: options refused as said; the switch flipped exactly once (0 / 2 → refusal); the copy inside the run dir, the checkout untouched, ignored files left out; removal of only its own path; webkit plan with its own TLS front");
}

// The runner's own loader of the switch module (Node strips its types): the module's path + its flip helper.
loadShellSwitch(root)
  .then((sw) => {
    assert.equal(sw.source, SWITCH_FILE);
    assert.equal(sw.flip(`${SWITCH_OFF}\n`), `${SWITCH_ON}\n`, "the loaded helper flips the OFF line on");
    console.log("  ✓ --app-shell: the runner loads lib/vox-app-shell-switch.ts and its voxAppShellFlippedOn");
  })
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
