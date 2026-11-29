// Test harness: renders the REAL root layouts (app/_root, app/[locale],
// app/vox-site) in-process, outside Next.js, with
//   - "next/headers" replaced by a fake whose request headers the test sets
//     (setRequestHeaders), so currentSite() reads what the proxy would set,
//   - "next/font/google" replaced by a fake returning fixed CSS variable names
//     (the real loader only works inside the Next compiler),
//   - "next-intl/server" replaced by a fake over messages/<locale>.json,
//   - every *.css import replaced by an empty module.
// Import it FIRST in a test file, before any layout loads. Mock data only.
import Module from "node:module";
import { join } from "node:path";

const ROOT = new URL("../../../", import.meta.url).pathname;
const FAKES: Record<string, string> = {
  "next/headers": join(ROOT, "scripts/tests/lib/site-fake-next-headers.ts"),
  "next/font/google": join(ROOT, "scripts/tests/lib/site-fake-next-font.ts"),
  "next-intl/server": join(ROOT, "scripts/tests/lib/site-fake-next-intl-server.ts"),
};
const EMPTY = join(ROOT, "scripts/tests/lib/site-fake-empty.ts");

const M = Module as unknown as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
const resolve = M._resolveFilename;
M._resolveFilename = function (req: string, ...rest: unknown[]) {
  if (FAKES[req]) return FAKES[req];
  if (req.endsWith(".css")) return EMPTY;
  return resolve.call(this, req, ...rest);
};

export { setRequestHeaders } from "./site-fake-next-headers";
