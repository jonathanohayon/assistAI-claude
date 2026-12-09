// Is the Chromium headless shell that the pinned playwright-core expects
// installed on this machine? Read-only: it never downloads anything (the
// install is a one-time manual step, scripts/tests/browser/README.md).
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);

/**
 * The browsers cache: PLAYWRIGHT_BROWSERS_PATH, else the OS default playwright uses.
 * @param {Record<string, string | undefined>} [env]
 */
export function browsersCacheDir(env = process.env) {
  const set = env.PLAYWRIGHT_BROWSERS_PATH;
  if (set && set !== "0") return path.resolve(set);
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Caches", "ms-playwright");
  if (process.platform === "win32") return path.join(env.LOCALAPPDATA || os.homedir(), "ms-playwright");
  return path.join(env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"), "ms-playwright");
}

/**
 * { version, revision, dir, complete } for the headless shell of the installed playwright-core.
 * @param {Record<string, string | undefined>} [env]
 */
export function headlessShellStatus(env = process.env) {
  const pkgDir = path.dirname(require.resolve("playwright-core/package.json"));
  const version = JSON.parse(readFileSync(path.join(pkgDir, "package.json"), "utf8")).version;
  const browsers = JSON.parse(readFileSync(path.join(pkgDir, "browsers.json"), "utf8")).browsers;
  const shell = browsers.find((b) => b.name === "chromium-headless-shell");
  if (!shell) throw new Error(`playwright-core ${version} lists no chromium-headless-shell in its browsers.json`);
  const dir = path.join(browsersCacheDir(env), `chromium_headless_shell-${shell.revision}`);
  return { version, revision: shell.revision, dir, complete: existsSync(path.join(dir, "INSTALLATION_COMPLETE")) };
}

/**
 * { version, revision, dir, complete } for WebKit (--engine webkit, an opt-in
 * pass): read-only, like the headless shell; never downloads.
 * @param {Record<string, string | undefined>} [env]
 */
export function webkitStatus(env = process.env) {
  const pkgDir = path.dirname(require.resolve("playwright-core/package.json"));
  const version = JSON.parse(readFileSync(path.join(pkgDir, "package.json"), "utf8")).version;
  const browsers = JSON.parse(readFileSync(path.join(pkgDir, "browsers.json"), "utf8")).browsers;
  const wk = browsers.find((b) => b.name === "webkit");
  if (!wk) throw new Error(`playwright-core ${version} lists no webkit in its browsers.json`);
  const dir = path.join(browsersCacheDir(env), `webkit-${wk.revision}`);
  return { version, revision: wk.revision, dir, complete: existsSync(path.join(dir, "INSTALLATION_COMPLETE")) };
}

/** The plain sentence printed when the browser is missing (the runner exits 1 after it). */
export function missingBrowserSentence(s) {
  return (
    `The browser is not installed: playwright-core ${s.version} needs its Chromium headless shell ` +
    `(revision ${s.revision}) in ${s.dir}, and it is not there. Nothing was downloaded. ` +
    `Install it once on this machine, as scripts/tests/browser/README.md says ` +
    `("One-time browser install"): npx playwright-core install --no-remove chromium-headless-shell`
  );
}
