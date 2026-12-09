// Test discovery shared by the two runners and their guard test.
// Pure functions over the file system: no process is started here.
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** A browser suite (npm run test:browser), never part of `npm test`. */
export const BROWSER_SUITE_SUFFIX = ".browser.test.ts";

/** Every scripts/tests/**\/*.test.ts except the browser suites, repo-relative, sorted. */
export function discoverUnitTests(root = ROOT) {
  const dir = path.join(root, "scripts", "tests");
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".test.ts") && !e.name.endsWith(BROWSER_SUITE_SUFFIX))
    .map((e) => path.relative(root, path.join(e.parentPath ?? e.path, e.name)).split(path.sep).join("/"))
    .sort();
}

/** Every scripts/*-db.sh as { name, file }, sorted by name. name = file name without "-db.sh". */
export function discoverDbSuites(root = ROOT) {
  return readdirSync(path.join(root, "scripts"), { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith("-db.sh"))
    .map((e) => ({ name: e.name.slice(0, -"-db.sh".length), file: `scripts/${e.name}` }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Every scripts/tests/browser/*.browser.test.ts as { name, file, control },
 * in file order. The file name's two-digit prefix sets the order (the VP's
 * flow order); name = the file name without the prefix and the suffix.
 * control = a 0x prefix: the presence controls, run first in every run.
 */
export function discoverBrowserSuites(root = ROOT) {
  return readdirSync(path.join(root, "scripts", "tests", "browser"), { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(BROWSER_SUITE_SUFFIX))
    .map((e) => e.name)
    .sort()
    .map((f) => {
      const m = /^(\d\d)-(.+)\.browser\.test\.ts$/.exec(f);
      if (!m) throw new Error(`browser suite file name must be NN-<name>.browser.test.ts: ${f}`);
      return { name: m[2], file: `scripts/tests/browser/${f}`, control: m[1].startsWith("0") };
    });
}
