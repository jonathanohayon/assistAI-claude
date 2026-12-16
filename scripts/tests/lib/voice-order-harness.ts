// Test harness for the voice control-order unit: import it FIRST. It replaces
//   - "next/dynamic" by ./fake-next-dynamic.tsx (React.lazy + Suspense: a prerender draws the admin chunks),
//   - lib/use-realtime-catalog.ts by ./fake-realtime-catalog.ts (a fixed mock catalogue, no network),
//   - every *.css import by nothing.
import Module from "node:module";
import { join } from "node:path";

const ROOT = new URL("../../../", import.meta.url).pathname;
const M = Module as unknown as { _extensions: Record<string, () => void>; _resolveFilename: (req: string, ...rest: unknown[]) => string };
M._extensions[".css"] = () => {};
const resolve = M._resolveFilename;
M._resolveFilename = function (req: string, ...rest: unknown[]) {
  if (req === "next/dynamic") return join(ROOT, "scripts/tests/lib/fake-next-dynamic.tsx");
  const r = resolve.call(this, req, ...rest);
  if (r.endsWith("lib/use-realtime-catalog.ts")) return join(ROOT, "scripts/tests/lib/fake-realtime-catalog.ts");
  return r;
};
