// Test harness: tamara-voice is ESM-only (its exports carry an "import"
// condition, no "require" / "default"); tsx runs these tests as CommonJS, so a
// `require("tamara-voice/ui-core")` would not resolve. This maps each
// "tamara-voice[/subpath]" to its "import" file from the package's own exports
// map; Node then loads that ES module through require(esm). The Next build
// resolves the "import" condition itself and never sees this file.
// Import it FIRST in a test file, before any module that imports tamara-voice.
import { readFileSync } from "node:fs";
import Module, { createRequire } from "node:module";
import { dirname, join } from "node:path";

const ROOT = new URL("../../../", import.meta.url).pathname;
const pkgPath = createRequire(join(ROOT, "package.json")).resolve("tamara-voice/package.json");
const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { exports: Record<string, { import?: string } | string> };

const M = Module as unknown as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
const resolve = M._resolveFilename;
M._resolveFilename = function (req: string, ...rest: unknown[]) {
  const m = /^tamara-voice(\/.*)?$/.exec(req);
  if (m) {
    const entry = pkg.exports[m[1] ? `.${m[1]}` : "."];
    const file = typeof entry === "string" ? entry : entry?.import;
    if (file) return join(dirname(pkgPath), file);
  }
  return resolve.call(this, req, ...rest);
};
