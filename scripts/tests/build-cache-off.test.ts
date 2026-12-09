// What production serves must never depend on an experimental build cache.
//
// On 09/12/2026 a release served the NEW markup with an OLD stylesheet while
// `experimental.turbopackFileSystemCacheForBuild` was true and the host
// restored its build cache; a clean build of the same commit was correct.
// The mechanism is NOT established (a warm cache on one machine did not
// reproduce it), so this removes one candidate; it is not the proven fix.
// On Next 16.3+ that cache is ON BY DEFAULT
// (node_modules/next/dist/docs/.../turbopackFileSystemCache.md), so an ABSENT
// flag means "on": this test loads the REAL config object (as `next build`
// does) and requires the flag to be EXPLICITLY false.

import assert from "node:assert/strict";

type AnyConfig = { experimental?: Record<string, unknown> } & Record<string, unknown>;

async function loadConfig(): Promise<AnyConfig> {
  const mod = (await import("../../next.config")) as { default: unknown };
  const cfg = typeof mod.default === "function" ? await (mod.default as (phase: string, ctx: unknown) => unknown)("phase-production-build", { defaultConfig: {} }) : mod.default;
  return cfg as AnyConfig;
}

/** The flags that make `next build` reuse artefacts from a previous build (default ON on Next 16.3+). */
const BUILD_CACHE_FLAGS = ["turbopackFileSystemCacheForBuild"] as const;

/** A flag counts as ON unless it is explicitly `false` (absent = the default = on). */
function buildCacheFlagsOn(cfg: AnyConfig): string[] {
  const exp = cfg.experimental ?? {};
  return BUILD_CACHE_FLAGS.filter((k) => exp[k] !== false);
}

async function main() {
  // Probe first: the check DOES see the cache as on when the flag is true,
  // when it is ABSENT (the default), and when there is no experimental block.
  assert.deepEqual(
    buildCacheFlagsOn({ experimental: { turbopackFileSystemCacheForBuild: true } }),
    ["turbopackFileSystemCacheForBuild"],
    "probe: an explicit true is on",
  );
  assert.deepEqual(buildCacheFlagsOn({ experimental: {} }), ["turbopackFileSystemCacheForBuild"], "probe: an absent flag is on (the default)");
  assert.deepEqual(buildCacheFlagsOn({}), ["turbopackFileSystemCacheForBuild"], "probe: no experimental block is on (the default)");
  assert.deepEqual(buildCacheFlagsOn({ experimental: { turbopackFileSystemCacheForBuild: false } }), [], "probe: an explicit false is off");

  const cfg = await loadConfig();
  assert.ok(cfg && typeof cfg === "object", "the real next.config loads as an object");
  assert.deepEqual(buildCacheFlagsOn(cfg), [], "next.config sets every build-time filesystem cache flag EXPLICITLY to false");
  console.log("ok: next.config enables no build-time filesystem cache");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
