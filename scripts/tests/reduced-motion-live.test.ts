// Reduced motion is read from matchMedia AND followed live, and the landing's
// script-driven loops (motion `repeat: Infinity`) rest on a still frame
// under it. The browser proof (the public pages SETTLE under emulated
// reduced motion) is scripts/tests/browser/93-public-landing.
// Run with:  npx tsx scripts/tests/reduced-motion-live.test.ts

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { REDUCED_MOTION_QUERY, readReducedMotion, subscribeReducedMotion, type MatchMedia } from "../../lib/reduced-motion-query";

// 1. A fake matchMedia: one query list per query, listeners counted.
function fakeMatchMedia(initial: boolean) {
  const listeners = new Set<() => void>();
  const asked: string[] = [];
  const mq = {
    matches: initial,
    addEventListener: (_: string, l: () => void) => listeners.add(l),
    removeEventListener: (_: string, l: () => void) => listeners.delete(l),
  };
  const mm = ((q: string) => (asked.push(q), mq)) as unknown as MatchMedia;
  const flip = (v: boolean) => {
    mq.matches = v;
    for (const l of [...listeners]) l();
  };
  return { mm, listeners, asked, flip };
}

{
  const f = fakeMatchMedia(false);
  assert.equal(readReducedMotion(f.mm), false);
  assert.deepEqual(f.asked, [REDUCED_MOTION_QUERY]);
  assert.equal(REDUCED_MOTION_QUERY, "(prefers-reduced-motion: reduce)");
  let calls = 0;
  const off = subscribeReducedMotion(() => calls++, f.mm);
  assert.equal(f.listeners.size, 1, "subscribes to the query's change event");
  f.flip(true);
  assert.equal(calls, 1, "a change of the preference notifies");
  assert.equal(readReducedMotion(f.mm), true, "the new value is read");
  off();
  assert.equal(f.listeners.size, 0, "unsubscribe removes the listener");
  f.flip(false);
  assert.equal(calls, 1, "no call after unsubscribe");
  // No matchMedia (server): false, and a no-op subscription.
  assert.equal(readReducedMotion(null), false);
  subscribeReducedMotion(() => assert.fail("never called"), null)();
  console.log("ok: the preference is read from matchMedia(prefers-reduced-motion: reduce) and followed live (subscribe / notify / unsubscribe)");
}

// 2. The hook uses that module (not motion's read-once useReducedMotion).
const root = join(__dirname, "..", "..");
const src = (p: string) => readFileSync(join(root, p), "utf8");
{
  const hook = src("lib/use-reduced-motion-after-mount.ts");
  assert.match(hook, /useSyncExternalStore\(subscribe, clientSnapshot, serverSnapshot\)/);
  assert.match(hook, /from "\.\/reduced-motion-query"/);
  assert.doesNotMatch(hook, /from "motion\/react"/, "not motion's read-once hook");
  console.log("ok: useReducedMotionAfterMount follows the live preference (server snapshot false)");
}

// 3. Every infinite motion loop in the landing's components has a reduced
// branch that STOPS it: the transition is `reduce ? <finite> : {... repeat:
// Infinity ...}`, or the element is not rendered under reduce. Presence
// control: an ungated loop is found by the same scan.
type Loop = { file: string; line: number; gated: boolean };
function infiniteLoops(file: string, text: string): Loop[] {
  const out: Loop[] = [];
  const lines = text.split("\n");
  lines.forEach((l, i) => {
    if (!/repeat:\s*Infinity/.test(l)) return;
    // The 20 lines above (the transition / animate props of the same element,
    // or the conditional that renders it) must branch on `reduce`.
    const ctx = lines.slice(Math.max(0, i - 20), i + 1).join("\n");
    const gated =
      /reduce\s*\?\s*(STOP|\{\s*duration:\s*0\s*\}|\{\s*animate:[^}]*\},?\s*transition:\s*\{\s*duration:\s*0)/.test(ctx) ||
      /reduce\s*\n?\s*\?\s*\{\s*duration:\s*0\s*\}/.test(ctx) ||
      /!reduce\s*&&|\banimate\s*\?/.test(ctx) ||
      /reduce\s*\n\s*\?\s*\/\/[^\n]*\n[^\n]*\n\s*\{\s*animate:/.test(ctx);
    out.push({ file, line: i + 1, gated });
  });
  return out;
}
{
  const planted = `<motion.span\n  animate={{ opacity: [0, 1] }}\n  transition={{ duration: 3, repeat: Infinity }}\n/>`;
  assert.equal(infiniteLoops("planted", planted)[0]?.gated, false, "presence: an ungated loop is seen");
  const files = [
    "components/plans/PlanCard.tsx",
    "components/marketing/FeatureBento.tsx",
    "components/marketing/IntegrationsStrip.tsx",
    "components/marketing/Hero.tsx",
    "components/marketing/CampaignPanel.tsx",
    "components/marketing/SupportFab.tsx",
    "components/marketing/CTA.tsx",
    "app/[locale]/dashboard/website-scan-wizard.tsx",
  ];
  const loops = files.flatMap((f) => infiniteLoops(f, src(f)));
  assert.ok(loops.length >= 10, `the scan sees the loops (${loops.length})`);
  const open = loops.filter((l) => !l.gated);
  assert.deepEqual(open.map((l) => `${l.file}:${l.line}`), [], "every infinite loop stops under reduced motion");
  // PlanCard (landing pricing + billing): no read-once hook left.
  assert.doesNotMatch(src("components/plans/PlanCard.tsx"), /useReducedMotion\(\)/);
  console.log(`ok: ${loops.length} infinite motion loops in ${files.length} files, each stopped under reduced motion; presence: an ungated loop is seen`);
}

// 4. Source guard (the settle suite 93-public-landing is the behavioural
// proof): every file in app/ + components/ that holds an infinite motion loop
// reads the reduced-motion store. MotionConfig reducedMotion="user" cancels
// only TRANSFORMS; a looping opacity / box-shadow / script animation must
// read the store itself.
{
  const LOOP = /repeat:\s*(Infinity|Number\.POSITIVE_INFINITY)\b/;
  const READS_STORE = /from "@\/lib\/use-reduced-motion-after-mount"|from "@\/lib\/reduced-motion-query"/;
  const unguarded = (text: string) => LOOP.test(text) && !READS_STORE.test(text);
  // Presence: a planted loop in a file that does not read the store is RED, in both spellings.
  assert.equal(unguarded(`import { motion } from "motion/react";\n<motion.div transition={{ repeat: Infinity }} />`), true);
  assert.equal(unguarded(`<motion.div transition={{ repeat: Number.POSITIVE_INFINITY }} />`), true);
  assert.equal(unguarded(`import { useReducedMotionAfterMount } from "@/lib/use-reduced-motion-after-mount";\n{ repeat: Infinity }`), false);
  const walk = (d: string): string[] =>
    readdirSync(join(root, d), { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? (e.name === "node_modules" ? [] : walk(join(d, e.name))) : /\.(tsx?|mjs)$/.test(e.name) ? [join(d, e.name)] : [],
    );
  const files = [...walk("app"), ...walk("components")];
  const looping = files.filter((f) => LOOP.test(src(f)));
  assert.ok(looping.length >= 5, `the guard sees the loops (${looping.length} files)`);
  const bad = looping.filter((f) => unguarded(src(f)));
  assert.deepEqual(bad, [], "a file with an infinite motion loop must read the reduced-motion store");
  console.log(`ok: ${looping.length} files in app/ + components/ hold an infinite motion loop, each reads the reduced-motion store; presence: a planted unguarded loop (both spellings) is RED`);
}

console.log("reduced-motion-live: ok");
