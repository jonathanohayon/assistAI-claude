// The standalone browser run's SECOND app for suite 95 (app-shell, --app-shell).
// The vox app shell is behind a CODE CONSTANT (no env, no test hook in prod
// code: VP 15/12), so the shell-ON app is built from a THROWAWAY COPY of this
// checkout with that one literal flipped to true:
//   - the copy: the checkout's tracked + untracked-not-ignored files (the same
//     tree the run's own build sees) into <run dir>/app-shell-tree, plus a
//     clone of node_modules (APFS clone on macOS, reflink-or-copy on Linux);
//     the main checkout is never written;
//   - the flip: the switch module's OWN helper (lib/vox-app-shell-switch.ts
//     voxAppShellFlippedOn: the OFF line found EXACTLY once, 0 or 2+ → it
//     throws: never a silent OFF copy);
//   - `next build` + `next start` THERE, on the same throwaway database with
//     prod's switches, on --app-shell-port (under --engine webkit behind its
//     OWN TLS front, the run's cert, next start on an internal loopback port
//     with -H INTERNAL_HOST, like the first app);
//   - at the end: stopped by its exact PID, then the copy removed (ONLY its
//     own path, removeAppShellCopy).
// Pure helpers + the copy / removal; used by scripts/run-browser-suites.mjs,
// pinned by scripts/tests/browser-harness.test.ts.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { appOrigin, nextStartArgs, usesLocalHttps, INTERNAL_HOST } from "./browser-origin.mjs";

export const APP_SHELL_FLAG = "--app-shell";
export const APP_SHELL_PORT_FLAG = "--app-shell-port";
/** The suites read the second app's origin here (suite 95). */
export const APP_SHELL_ENV = "BROWSER_APP_SHELL_BASE_URL";

/**
 * The shell's code switch: the module that holds VOX_APP_SHELL_SERVED and its OWN flip helper
 * (voxAppShellFlippedOn: throws unless the OFF line is there exactly once). Its path, relative to the
 * repo root, must equal the module's own VOX_APP_SHELL_SOURCE (checked when loaded).
 */
export const SWITCH_FILE = "lib/vox-app-shell-switch.ts";

/**
 * Loads the switch module from `root` (Node 24 strips its types) and returns its source path and flip
 * helper. Throws when the module moved (its VOX_APP_SHELL_SOURCE differs) or lost the helper.
 */
export async function loadShellSwitch(root) {
  const m = await import(pathToFileURL(path.join(root, SWITCH_FILE)).href);
  if (m.VOX_APP_SHELL_SOURCE !== SWITCH_FILE) throw new Error(`--app-shell: ${SWITCH_FILE} says its path is ${m.VOX_APP_SHELL_SOURCE}: update SWITCH_FILE`);
  if (typeof m.voxAppShellFlippedOn !== "function") throw new Error(`--app-shell: ${SWITCH_FILE} has no voxAppShellFlippedOn`);
  return { source: m.VOX_APP_SHELL_SOURCE, flip: m.voxAppShellFlippedOn, offLine: m.VOX_APP_SHELL_OFF_LINE, onLine: m.VOX_APP_SHELL_ON_LINE };
}

/** The copy's directory: always this one name directly inside the run dir. */
export const APP_SHELL_COPY_NAME = "app-shell-tree";
export const appShellCopyDir = (runDir) => path.join(path.resolve(runDir), APP_SHELL_COPY_NAME);

/**
 * The refusal for this combination of options, or null when it is fine.
 * `standalone`: no --base-url. Ports: integers from the caller's range, all different.
 */
export function appShellOptionProblem({ standalone, appShell, appShellPort, appShellBaseUrl, port, pgPort }) {
  if (!appShell) return appShellPort ? `${APP_SHELL_PORT_FLAG} goes with ${APP_SHELL_FLAG}` : null;
  if (!standalone) return `${APP_SHELL_FLAG} is for standalone mode (the run builds the second app itself); with --base-url pass --app-shell-base-url`;
  if (appShellBaseUrl) return `${APP_SHELL_FLAG} and --app-shell-base-url are exclusive`;
  if (!Number.isInteger(appShellPort) || appShellPort < 1024 || appShellPort > 65535) return `${APP_SHELL_FLAG} needs ${APP_SHELL_PORT_FLAG} <port> from your range`;
  if (appShellPort === port || appShellPort === pgPort) return `${APP_SHELL_PORT_FLAG} ${appShellPort} must differ from --port and --pg-port`;
  return null;
}

/**
 * Where the second app answers and how it starts, per engine.
 *   chromium: http://localhost:<appShellPort>, next start -p <appShellPort>, no front;
 *   webkit:   https://localhost:<appShellPort> served by a TLS front on that port, forwarding to next
 *             start on `internalPort` (-H INTERNAL_HOST).
 */
export function appShellPlan(engine, appShellPort, internalPort) {
  const origin = appOrigin(engine, appShellPort);
  const args = nextStartArgs(engine, appShellPort, internalPort);
  const tls = usesLocalHttps(engine);
  return {
    origin,
    args,
    direct: tls ? `http://${INTERNAL_HOST}:${internalPort}` : origin,
    front: tls ? { port: appShellPort, targetPort: internalPort, targetHost: INTERNAL_HOST } : null,
  };
}

const sh = (cmd, args, opts, what) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...opts });
  if (r.status !== 0) throw new Error(`--app-shell: ${what} failed (${r.status}): ${(r.stderr || r.error?.message || "").trim().split("\n")[0]}`);
  return r.stdout;
};

/**
 * Copies the checkout `root` into appShellCopyDir(runDir) (git's tracked + untracked-not-ignored files,
 * then a clone of node_modules) and flips the switch there. Returns the copy's path. Writes nothing
 * outside it. `flip`: the switch module's voxAppShellFlippedOn (loadShellSwitch). `platform` picks the
 * node_modules clone (darwin: APFS `cp -c`).
 */
export function makeAppShellCopy(root, runDir, flip, { platform = process.platform } = {}) {
  const dir = appShellCopyDir(runDir);
  if (existsSync(dir)) throw new Error(`--app-shell: ${dir} already exists`);
  mkdirSync(dir, { recursive: true });
  const files = sh("git", ["ls-files", "-z", "-co", "--exclude-standard"], { cwd: root }, "git ls-files");
  const pack = spawnSync("tar", ["--null", "-T", "-", "-cf", "-"], { cwd: root, input: files, maxBuffer: 2 * 1024 ** 3 });
  if (pack.status !== 0) throw new Error(`--app-shell: tar (pack) failed: ${String(pack.stderr).trim().split("\n")[0]}`);
  const unpack = spawnSync("tar", ["-xf", "-", "-C", dir], { input: pack.stdout });
  if (unpack.status !== 0) throw new Error(`--app-shell: tar (unpack) failed: ${String(unpack.stderr).trim().split("\n")[0]}`);
  const nm = path.join(root, "node_modules");
  if (existsSync(nm)) {
    const cp = platform === "darwin" ? ["-cR", nm, path.join(dir, "node_modules")] : ["-a", "--reflink=auto", nm, path.join(dir, "node_modules")];
    sh("cp", cp, {}, "the node_modules clone");
  }
  const file = path.join(dir, SWITCH_FILE);
  if (!existsSync(file)) throw new Error(`--app-shell: ${SWITCH_FILE} is not in the copy: the shell-ON copy cannot be built`);
  writeFileSync(file, flip(readFileSync(file, "utf8")));
  return dir;
}

/**
 * Removes the copy: ONLY appShellCopyDir(runDir), only a real directory (never a symlink, never any
 * other path). Returns "removed" | "absent"; throws on any other path.
 */
export function removeAppShellCopy(runDir, dir) {
  const own = appShellCopyDir(runDir);
  if (path.resolve(dir) !== own) throw new Error(`--app-shell: refusing to remove ${dir}: only ${own} is the copy`);
  if (!existsSync(own)) return "absent";
  if (!lstatSync(own).isDirectory() || lstatSync(own).isSymbolicLink()) throw new Error(`--app-shell: refusing to remove ${own}: not a real directory`);
  rmSync(own, { recursive: true, force: true });
  return "removed";
}
