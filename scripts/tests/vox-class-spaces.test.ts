// The vox class spaces (#535: V8 gave the account settings page `.vx-settings`,
// the class /fonctionnement's public SettingsSection already used; its grid
// took the account page's 56rem max-width in prod).
//   1. classification, from the import graph: a vox file reached only from the
//      /compte routes is ACCOUNT, only from the other vox routes is PUBLIC, from
//      both is the KIT (plus a reviewed list of kit files no route renders
//      yet). Every vox .tsx that names a class is classified;
//   2. distinct by construction: no class is named by an account file and a
//      public file unless a kit file names it too (vx:* utilities are not vx-*
//      names and are shared by design);
//   3. vox.css: a class has at most one set of declarations in BARE top-level
//      rules (`.vx-foo {` outside @media / @container); breakpoint variants,
//      state variants and compound / descendant selectors are free. And the
//      `[space: account]` sections select no public-only class, the
//      `[space: public]` sections no account-only class;
//   4. mutants: each rule fails on one.
// Source only: no render, no DB, no network.
// Run with:  npx tsx scripts/tests/vox-class-spaces.test.ts
import assert from "node:assert/strict";

import {
  bareClasses,
  classesOf,
  classifyFiles,
  classSpaces,
  conflictingBareRules,
  crossSpaceClasses,
  importsOf,
  parseCss,
  reachedByRoutes,
  readSource,
  regionOffenders,
  UNROUTED_ACCOUNT,
  UNROUTED_KIT,
  VOX_CSS,
  voxSourceFiles,
  type Overrides,
} from "./lib/vox-class-spaces";

const cssOffenders = (overrides: Overrides = new Map()) => {
  const rules = parseCss(readSource(VOX_CSS, overrides));
  return { bare: conflictingBareRules(rules), region: regionOffenders(rules, classSpaces(overrides)) };
};

// ── 1. Classification ───────────────────────────────────────────────────────
{
  const files = classifyFiles();
  const unclassified = voxSourceFiles().filter((f) => f.endsWith(".tsx") && !files.has(f) && classesOf(readSource(f)).size > 0);
  assert.deepEqual(unclassified, [], "every vox .tsx that names a class is reached by a route (or is in UNROUTED_KIT)");
  for (const f of UNROUTED_KIT) assert.ok(!reachedByRoutes(f), `${f} is routed now: drop it from UNROUTED_KIT`);
  for (const f of UNROUTED_ACCOUNT) assert.ok(!reachedByRoutes(f), `${f} is routed now: drop it from UNROUTED_ACCOUNT`);
  // Anchors: a regression in the graph (e.g. the billing page importing
  // sections.tsx again) turns the public sections into kit and hides collisions.
  const expect: [string, string][] = [
    ["components/vox/sections.tsx", "public"],
    ["components/vox/SignInForm.tsx", "public"],
    ["app/vox-site/[locale]/aide/HelpContent.tsx", "public"],
    ["components/vox/AccountSettings.tsx", "account"],
    ["components/vox/AccountNav.tsx", "account"],
    ["components/vox/AgentEditor.tsx", "account"],
    ["components/vox/MicTest.tsx", "account"],
    ["app/vox-site/[locale]/compte/billing-render.tsx", "account"],
    ["components/vox/Button.tsx", "kit"],
    ["components/vox/Panel.tsx", "kit"],
    ["components/vox/Shell.tsx", "kit"],
    ["components/vox/ActivationLine.tsx", "kit"],
    ["app/vox-site/[locale]/layout.tsx", "kit"],
  ];
  for (const [f, s] of expect) assert.equal(files.get(f), s, `${f} is ${s}`);
  // the graph reads runtime imports only
  assert.deepEqual(importsOf(`import type { A } from "./a";\nimport { B } from "./b";\nexport { C } from "./c";\nimport "./d.css";\nconst e = import("./e");`), ["./b", "./c", "./d.css", "./e"]);
  // classes: literal, template head, no custom property, no vx: utility, no comment
  assert.deepEqual([...classesOf('<a className={`vx-pill vx-pill--${x}`} style={{ color: "var(--vx-ink)" }} data-x="vx:mt-4" /> // vx-gone')].sort(), ["vx-pill"]);
  // mutant: the billing page imports sections.tsx again → the sections stop being public
  const billing = "app/vox-site/[locale]/compte/billing-render.tsx";
  const regraph = new Map([[billing, `import { ActivationLine } from "@/components/vox/sections";\n${readSource(billing)}`]]);
  assert.equal(classifyFiles(regraph).get("components/vox/sections.tsx"), "kit", "mutant: the graph sees the account import");
  console.log("✓ classification: every vox component reached from its routes; public / account / kit anchors hold");
}

// ── 2. Distinct classes ─────────────────────────────────────────────────────
{
  const cs = classSpaces();
  assert.deepEqual(crossSpaceClasses(cs), [], "no class named by both an account file and a public file outside the kit");
  assert.deepEqual([...cs.spaces.get("vx-settings")!], ["public"], ".vx-settings is the public settings section's");
  // mutant (b): an account component names a public class
  const acct = "components/vox/AccountSettings.tsx";
  const src = readSource(acct);
  assert.ok(src.includes('className="vx-acct-settings"'));
  const b = new Map([[acct, src.replace('className="vx-acct-settings"', 'className="vx-acct-settings vx-how"')]]);
  assert.deepEqual(crossSpaceClasses(classSpaces(b)).map((v) => v.cls), ["vx-how"], "mutant (b): vx-how on the account settings page is caught");
  // mutant: V8 itself (the account page named vx-settings)
  const v8 = new Map([[acct, src.replace('className="vx-acct-settings"', 'className="vx-settings"')]]);
  assert.deepEqual(crossSpaceClasses(classSpaces(v8)).map((v) => v.cls), ["vx-settings"], "mutant: V8's shared root class is caught");
  // mutant: a public component names an account class
  const pub = "components/vox/sections.tsx";
  const p = new Map([[pub, readSource(pub).replace('className="vx-grid vx-settings"', 'className="vx-grid vx-settings vx-acct-settings__stack"')]]);
  assert.deepEqual(crossSpaceClasses(classSpaces(p)).map((v) => v.cls), ["vx-acct-settings__stack"], "mutant: an account class in a public section is caught");
  console.log("✓ classes: account and public share only kit classes");
}

// ── 3. vox.css ──────────────────────────────────────────────────────────────
{
  const css = readSource(VOX_CSS);
  const { bare, region } = cssOffenders();
  assert.deepEqual(bare, [], "no class has two different bare top-level rules");
  assert.deepEqual(region, [], "no account section selects a public-only class, nor the reverse");
  assert.ok(/\[space: account\][\s\S]*V8: "\/compte\/parametres"/.test(css), "the V8 section sits in an account region");

  // the parser: what counts as a bare top-level rule, and what is allowed
  const P = (t: string) => conflictingBareRules(parseCss(t)).map((c) => c.cls);
  assert.deepEqual(P(".vx-a { color: red; }\n.vx-a { color: blue; }"), ["vx-a"], "two bare rules, different declarations");
  assert.deepEqual(P("@layer components { .vx-a { color: red; } }\n.vx-a { gap: 1px; }"), ["vx-a"], "@layer is transparent");
  assert.deepEqual(P(".vx-a { color: red; gap: 1px }\n.vx-a { gap:  1px; color: red; }"), [], "the same declarations again");
  assert.deepEqual(P(".vx-a { color: red; }\n@media (min-width: 1px) { .vx-a { color: blue; } }"), [], "a breakpoint variant");
  assert.deepEqual(P(".vx-a { color: red; }\n@container (min-width: 1px) { .vx-a { color: blue; } }"), [], "a container variant");
  assert.deepEqual(P(".vx-a { color: red; }\n.vx-a:hover { color: blue; }\n.vx-a[aria-current] { x: 1 }\n.vx-a[data-on] { x: 2 }"), [], "state variants");
  assert.deepEqual(P(".vx-a { color: red; }\n.vx-b .vx-a { color: blue; }\n.vx-b.vx-a { x: 1 }\n.vx-b > .vx-a { x: 2 }"), [], "descendant / compound");
  assert.deepEqual(P("/* .vx-a { color: blue; } */\n.vx-a { color: red; }"), [], "comments are not rules");
  assert.deepEqual(P(".vx-a, .vx-b { color: red; }\n.vx-b { color: blue; }"), ["vx-b"], "a selector list's bare member counts");
  assert.deepEqual(P("@theme inline { --x: 1; }\n@keyframes k { from { a: 1 } to { a: 2 } }\n.vx-a { b: 1 }"), [], "at-rule bodies are not class rules");
  assert.deepEqual(bareClasses(".vx-a:hover, .vx-b, .vx-c .vx-d"), ["vx-b"]);
  assert.throws(() => parseCss(".vx-a { color: red;"), /unclosed/);

  // mutant (a): a bare .vx-settings rule re-added, at the end of the file and in V8's place
  const a1 = new Map([[VOX_CSS, `${css}\n.vx-settings { max-width: 56rem; }\n`]]);
  assert.deepEqual(cssOffenders(a1).region.map((o) => o.selector), [".vx-settings"], "mutant (a): appended bare .vx-settings is caught");
  const a2 = new Map([[VOX_CSS, css.replace("  .vx-acct-settings {\n", "  .vx-settings {\n    max-width: 56rem;\n  }\n  .vx-acct-settings {\n")]]);
  assert.deepEqual(cssOffenders(a2).region.map((o) => o.selector), [".vx-settings"], "mutant (a): bare .vx-settings in V8 is caught");
  // mutant (c): a second bare .vx-panel with different declarations
  assert.ok(/\n {2}\.vx-panel \{/.test(css), "the kit's bare .vx-panel rule exists");
  const c = new Map([[VOX_CSS, `${css}\n.vx-panel { max-width: 56rem; }\n`]]);
  assert.deepEqual(cssOffenders(c).bare.map((o) => o.cls), ["vx-panel"], "mutant (c): a second bare .vx-panel is caught");
  // ...and the same declarations inside @media stay allowed
  const cOk = new Map([[VOX_CSS, `${css}\n@media (min-width: 1px) { .vx-panel { max-width: 56rem; } }\n`]]);
  assert.deepEqual(cssOffenders(cOk).bare, [], "a breakpoint variant of .vx-panel is allowed");
  // mutant: a public section styling an account class
  const pubRegion = new Map([[VOX_CSS, css.replace("  /* settings (C3 .sheet + side note) */\n", "  /* settings (C3 .sheet + side note) */\n  .vx-acct-settings__value { color: red; }\n")]]);
  assert.deepEqual(cssOffenders(pubRegion).region.map((o) => o.selector), [".vx-acct-settings__value"], "mutant: an account class styled from a public section is caught");
  console.log("✓ vox.css: one bare rule per class, each space's section styles only its own and the kit's classes");
}

console.log("vox-class-spaces: all passed");
