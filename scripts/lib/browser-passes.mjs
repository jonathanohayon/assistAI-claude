// The browser run's NAMED PASSES (VP 15/12): checks moved OUT of the default
// run (`npm run test:browser`; its timing: the per-group rule of VP 17/12 in
// scripts/lib/browser-groups.mjs) into a named pass
// (`npm run test:browser -- --pass <name>`). Nothing is deleted: a
// moved section is SKIPPED in the default run with ONE log line naming its
// pass, and runs under `--pass <name>` (or `--pass all`).
//
// THE RULE: a PR touching a pass's area runs that pass before merge. The area
// is decided by `requiredPasses(changedFiles)` below (pure), printed by the CLI
// `node scripts/browser-passes.mjs <base-sha>` (git diff --name-only <base>: a superset of <base>...HEAD).
//
// Every changed path falls in exactly ONE of four buckets, checked in order:
//   1. FAIL-SAFE: the mapping itself, shared CSS, layouts, i18n messages, the
//      browser harness → ALL passes;
//   2. UNRELATED: explicit, conservative, each entry justified → none;
//   3. AREA: what a pass's moved checks load (derived by an import walk from
//      the pages they open, plus every /api/ route those files can request)
//      → that pass;
//   4. anything else (UNCLASSIFIED) → ALL passes.
// Pinned by scripts/tests/browser-passes.test.ts.

/** The default run's name in --pass lists (what `npm run test:browser` runs without --pass). */
export const DEFAULT_PASS = "default";
/** The runner's flag. */
export const PASS_FLAG = "--pass";
/** What a suite reads to know the passes of this run (comma-separated; absent = the default run). */
export const PASS_ENV = "BROWSER_PASSES";

/**
 * What the moved checks load in common. They all open /<l>/dashboard/my-agent
 * (fr 390 + he 390 for `save-dock`, he 1280 for `rtl-desktop`) after a
 * sign-in on /<l>/login, so both passes hold these files; each pass keeps its
 * OWN list (a mutant removing an entry from one pass is seen on that pass).
 * Derived 15/12 by an import walk (static imports + import()) from
 * app/[locale]/dashboard/my-agent/page.tsx, app/[locale]/login/page.tsx, the
 * layouts / not-found / global-error on their route, auth.ts,
 * auth-handlers.ts, proxy.ts and the auth / session routes: 545 files; every
 * "/api/..." string in them was matched to its route file, and that route's
 * imports walked too. The /api/ entries below are those routes' directories
 * (a superset of what the checks request: conservative). Re-walked 15/12
 * (round 2) with "/api/x${qs}" templates matched too: + account,
 * agent-instructions-preview, company-sheet, scan-website (564 files).
 */
const MY_AGENT_AREAS = [
  // The page, its tiles (config/*, config-form.tsx) and the dashboard chrome they import.
  "app/[locale]/dashboard/**",
  // The sign-in both checks go through.
  "app/[locale]/login/**",
  "app/[locale]/not-found.tsx",
  "app/global-error.tsx",
  "app/_root/**",
  // The shared code the walk reaches (components/bricks, components/dashboard, lib/voice, lib/auth…).
  "components/**",
  "lib/**",
  "i18n/**",
  "auth.ts",
  "auth-handlers.ts",
  "proxy.ts",
  // lib/migration-drift.mjs (reached from the page) imports drizzle/meta/_journal.json.
  "drizzle/**",
  // The routes those files can request.
  "app/api/admin/auth/**",
  "app/api/admin/configs/**",
  "app/api/admin/product-catalogue/**",
  "app/api/admin/settings/**",
  "app/api/admin/users/[userId]/route.ts",
  "app/api/admin/users/[userId]/engine/**",
  "app/api/admin/voice-samples/**",
  "app/api/agent/config/**",
  "app/api/agent/greeting-audio/**",
  "app/api/auth/**",
  "app/api/dashboard/campaigns/**",
  "app/api/dashboard/channels/**",
  "app/api/dashboard/config/**",
  "app/api/dashboard/hyp/**",
  "app/api/dashboard/notifications/**",
  "app/api/dashboard/outbound-agents/**",
  "app/api/dashboard/tools/**",
  "app/api/live-test/**",
  "app/api/livekit/web-token/**",
  "app/api/onboarding/google/**",
  "app/api/public/plan-pricing/**",
  "app/api/realtime/catalog/**",
  "app/api/session/**",
  "app/api/voice/samples/**",
  "app/api/dashboard/account/**",
  "app/api/dashboard/agent-instructions-preview/**",
  "app/api/dashboard/company-sheet/**",
  "app/api/dashboard/scan-website/**",
];

/**
 * `rtl-desktop` only: suite 92 (switches) at he 1280 also opens
 * /<l>/dashboard/settings and /<l>/dashboard/clients (pages under
 * app/[locale]/dashboard/**, already above). The import walk from those two
 * pages (300 files) reaches these routes besides MY_AGENT_AREAS.
 */
const SWITCHES_AREAS = [
  "app/api/dashboard/agent-url/**",
  "app/api/dashboard/api-key/**",
  "app/api/dashboard/calendar/**",
  "app/api/dashboard/client-visits/**",
  "app/api/dashboard/contacts/**",
  "app/api/dashboard/delete-account/**",
  "app/api/dashboard/orders/**",
  "app/api/dashboard/set-password/**",
  "app/api/dashboard/sheets/**",
  "app/api/dashboard/sync-now/**",
  "app/api/dashboard/tile-toggles/**",
  "app/api/google/calendars/**",
  "app/api/google/select-calendar/**",
  "app/api/v1/agent/**",
];

/**
 * The named passes: the suites holding the moved sections, the sections (as
 * their `timing:` lines name them), their measured seconds (the 15/12 full
 * default runs, Chromium, fresh build) and the area that requires the pass.
 * RTL on a phone stays in the default run (tile-open's and switches' he 390).
 */
export const PASSES = {
  "save-dock": {
    suites: ["focus-visible"],
    sections: [
      "focus-visible · he · 390 save-dock walk (6 tiles + presence + radio + long message)",
      "focus-visible · (c) landings (6 tiles × 4 variants, 1 load each, + 1 presence load): fr 390 /my-agent, each tile's landing equal across the 4 save-dock CSS variants",
    ],
    measured: "9.9 s + 19.1 s",
    areas: [...MY_AGENT_AREAS],
  },
  "rtl-desktop": {
    suites: ["tile-open", "switches"],
    sections: [
      "tile-open · 2. he 1280 (opens, toggle, trace, in-place, one write, cold loads)",
      "tile-open · 3. he 1280 normal motion",
      "switches · he 1280 (one pass)",
    ],
    measured: "9.3 s (toggle… 6.0 + cold loads 3.3) + the he 1280 opens and normal-motion lines + ~5 s (switches)",
    areas: [...MY_AGENT_AREAS, ...SWITCHES_AREAS],
  },
};
export const PASS_NAMES = Object.keys(PASSES);

/** Bucket 1: ALL passes, whatever the area. */
export const FAIL_SAFE = [
  { pattern: "scripts/lib/browser-passes.mjs", reason: "the mapping itself" },
  { pattern: "scripts/browser-passes.mjs", reason: "the mapping's CLI" },
  { pattern: "scripts/tests/browser-passes.test.ts", reason: "the mapping's unit test" },
  { pattern: "**/*.css", reason: "shared CSS (globals, the vox / kit CSS)" },
  { pattern: "tailwind.config.*", reason: "the tailwind config" },
  { pattern: "postcss.config.*", reason: "the CSS build" },
  { pattern: "**/layout.tsx", reason: "a layout wraps every page under it" },
  { pattern: "messages/**", reason: "i18n messages" },
  { pattern: "scripts/run-browser-suites.mjs", reason: "the browser harness" },
  { pattern: "scripts/lib/browser-*", reason: "the browser harness" },
  { pattern: "scripts/tests/browser/**", reason: "the browser harness and suites" },
  { pattern: "scripts/tests/browser-*.test.ts", reason: "the browser harness' unit tests" },
];

/**
 * Bucket 2: none. Nothing here is imported or read by the app, the browser
 * harness or a browser suite (checked 15/12: no file under app/, components/,
 * lib/, i18n/, auth.ts, proxy.ts or next.config.ts names docs/ or scripts/).
 * drizzle/** is NOT here: the page reaches drizzle/meta/_journal.json.
 */
export const UNRELATED = [
  { pattern: "docs/**", reason: "documentation: never imported or served by the app" },
  { pattern: "*.md", reason: "the repo's top-level docs (README, AGENTS, CLAUDE, WORKER_PATCHES): never imported or served" },
  { pattern: "scripts/*-db.sh", reason: "a DB suite (npm run test:db): psql on a throwaway database, never part of the app or the browser run" },
  { pattern: "scripts/tests/*-db.test.ts", reason: "a DB suite's test file (npm run test:db)" },
  { pattern: "scripts/tests/*.test.ts", reason: "a unit test (npm test): run by tsx, never imported by the app (browser-*.test.ts are fail-safe, above)" },
];

/** A glob as a RegExp over a repo-relative path: `**` any path (incl. /), `*` within one segment; everything else literal. */
export function globToRegExp(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      // "**/" = zero or more directories; a trailing "**" = anything below.
      if (glob[i + 2] === "/") {
        re += "(?:.*/)?";
        i += 2;
      } else {
        re += ".*";
        i += 1;
      }
    } else if (c === "*") re += "[^/]*";
    else re += c.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}
const matches = (pattern, file) => globToRegExp(pattern).test(file);

/** The whole mapping; a test passes a mutated copy to classifyPath / requiredPasses. */
export const MAPPING = { passes: PASSES, failSafe: FAIL_SAFE, unrelated: UNRELATED };

/** One changed path's bucket, the passes it requires and why. */
export function classifyPath(file, mapping = MAPPING) {
  const { passes } = mapping;
  const all = Object.keys(passes);
  const p = String(file).trim().replace(/^\.\//, "");
  const fs = mapping.failSafe.find((e) => matches(e.pattern, p));
  if (fs) return { bucket: "fail-safe", passes: all, reason: `${fs.reason} (${fs.pattern})` };
  const un = mapping.unrelated.find((e) => matches(e.pattern, p));
  if (un) return { bucket: "unrelated", passes: [], reason: `${un.reason} (${un.pattern})` };
  const hit = all.filter((name) => passes[name].areas.some((a) => matches(a, p)));
  if (hit.length) return { bucket: "area", passes: hit, reason: `in the area of ${hit.join(", ")}` };
  return { bucket: "unclassified", passes: all, reason: "not classified by the mapping: every pass (fail-safe)" };
}

/** PURE: the named passes a change requires, sorted, deduplicated ([] = none; the default run always runs). */
export function requiredPasses(changedFiles, mapping = MAPPING) {
  const need = new Set();
  for (const f of changedFiles) {
    if (!String(f).trim()) continue;
    for (const name of classifyPath(f, mapping).passes) need.add(name);
  }
  return Object.keys(mapping.passes).filter((n) => need.has(n));
}

/** --pass's value: a comma list of pass names, `default`, or `all` (every named pass). Throws naming the valid names. */
export function parsePassList(value) {
  const out = [];
  for (const raw of String(value).split(",")) {
    const v = raw.trim();
    if (!v) continue;
    if (v === "all") out.push(...PASS_NAMES);
    else if (v === DEFAULT_PASS || PASS_NAMES.includes(v)) out.push(v);
    else throw new Error(`unknown browser pass: ${v} (valid: ${[DEFAULT_PASS, ...PASS_NAMES, "all"].join(", ")})`);
  }
  if (!out.length) throw new Error(`${PASS_FLAG} needs a pass name (valid: ${[DEFAULT_PASS, ...PASS_NAMES, "all"].join(", ")})`);
  return [DEFAULT_PASS, ...PASS_NAMES].filter((n) => out.includes(n));
}

/** The suite env of a run with these passes. */
export function passSuiteEnv(selected) {
  return { [PASS_ENV]: selected.join(",") };
}

/** The flow suites a run with these passes starts: all of them with the default; else only those holding a selected pass. */
export function passFlowSuites(flows, selected) {
  if (selected.includes(DEFAULT_PASS)) return flows;
  const held = new Set(selected.flatMap((n) => PASSES[n].suites));
  return flows.filter((s) => held.has(s.name));
}

/** In a suite: the passes of this run (absent env = the default run alone). */
export function selectedPasses(env = process.env) {
  const v = env[PASS_ENV];
  return v ? v.split(",").filter(Boolean) : [DEFAULT_PASS];
}
/** In a suite: does this run include the default sections? */
export function runsDefault(env = process.env) {
  return selectedPasses(env).includes(DEFAULT_PASS);
}
/** In a suite: does this run include the named pass's sections? */
export function runsPass(name, env = process.env) {
  if (!PASSES[name]) throw new Error(`unknown browser pass: ${name}`);
  return selectedPasses(env).includes(name);
}
/** Suite 91 (tile-open): the combo moved to `rtl-desktop`. */
export const RTL_DESKTOP = { locale: "he", width: 1280 };
export const isRtlDesktop = (l, w) => l === RTL_DESKTOP.locale && w === RTL_DESKTOP.width;
/** Suites 91 and 92: does this run include the (locale, width) combo? The default run: every combo but he 1280; `rtl-desktop`: he 1280. */
export function tileOpenComboRuns(l, w, env = process.env) {
  return isRtlDesktop(l, w) ? runsPass("rtl-desktop", env) : runsDefault(env);
}
/** Suite 92 (switches): the same split as suite 91 (he 1280 = `rtl-desktop`; fr 1280, fr 390, he 390 stay default). */
export const switchesComboRuns = tileOpenComboRuns;
/** Suite 90: the 390 save-dock walk of locale l: fr in the default run, he in `save-dock`. */
export function focusVisibleDockRuns(l, env = process.env) {
  return l === "he" ? runsPass("save-dock", env) : runsDefault(env);
}
/** Suite 91: the presence controls run with the default run AND with `rtl-desktop` alone (the pass proves its own sensors). */
export function tileOpenPresenceRuns(env = process.env) {
  return runsDefault(env) || runsPass("rtl-desktop", env);
}
/** Suite 91: the one-write / leaked-listener presence controls: fr 390 in the default run; he 1280 when the pass runs without it. */
export function tileOpenWritePresenceAt(l, w, env = process.env) {
  return runsDefault(env) ? l === "fr" && w === 390 : isRtlDesktop(l, w);
}

/** The ONE line a suite prints for a moved section it skips (never a silent skip). */
export function movedSkipLine(name, section) {
  return `skipped: ${section}: moved to the pass « ${name} » (npm run test:browser -- ${PASS_FLAG} ${name}; required before merge by scripts/browser-passes.mjs)`;
}
