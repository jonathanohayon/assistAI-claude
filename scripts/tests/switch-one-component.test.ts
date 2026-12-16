// ONE switch (focus-style migration, the toggles area PR; VP decision 09/12,
// condition 2: one definition, not a copy per file).
//
// Every on / off toggle of the app renders components/bricks/Switch.tsx. The
// guard, across every .ts / .tsx under app/ + components/ + lib/ (comments
// blanked first):
//   1. `role="switch"` (any spelling: role="switch", role={"switch"},
//      role: "switch", setAttribute("role", "switch")) appears ONLY in the
//      allowed files (TRANSITIONAL, 16/12: two before the voice module, three now; board item « Switch: collapse
//      to one component »). The voice-module follow-up PR (the one that deletes VoiceBrick) tried the collapse to
//      the module's switch and STOPPED, for these reasons (so the three files stay):
//        - bricks: its markup has what the module's switch has not: aria-busy (a save in flight), the
//          data-switch-track / data-switch-knob hooks unit suites match, a layout className; and its look is
//          not expressible on the module's markup in CSS alone (the "on" track is a background-IMAGE gradient +
//          a glow per tone, the module's track paints a background-COLOR from --vm-accent; size lg);
//        - vox: its markup is another component: the visible label and the state words ("Activé" / "Désactivé")
//          are text INSIDE the button (its accessible name), the track is a child span, and it is uncontrolled
//          (defaultChecked) — the module's switch is a bare controlled track named by aria-label / -labelledby;
//          the `vx` focus system targets .vx-switch / .vx-switch__track, which the module's markup does not carry.
//        - components/bricks/Switch.tsx (THE switch);
//        - components/vox/Switch.tsx: the vox site's own kit (its own brand
//          and its own `vx` focus system, out of the focus-ring guard too);
//        - components/voice-module/Switch.tsx: the ONE voice module's switch.
//          The module is standalone (scripts/tests/voice-module-boundary.test.ts
//          refuses any import from components/bricks/), so it cannot render
//          THE switch: it carries a copy of its behaviour, and reception's
//          toggles inside the module stay role="switch" (browser suite 92).
//   2. A hand-built switch without the role is caught as well: an element
//      with `aria-checked` must carry role radio / checkbox / menuitemradio /
//      menuitemcheckbox / option (a switch's aria-checked lives in an allowed file).
//   3. THE switch carries the one focus definition: its track (the button)
//      has `focus-visible:focus-ring`, no outline-off utility, no other ring.
// Each rule first proves, on planted sources, that it SEES a presence.
// No DB. Run with:  npx tsx scripts/tests/switch-one-component.test.ts
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { switchClasses } from "../../components/bricks/switch-ui";

const ROOT = path.resolve(__dirname, "..", "..");

export const ALLOWED_SWITCH_FILES = new Set(["components/bricks/Switch.tsx", "components/vox/Switch.tsx", "components/voice-module/Switch.tsx"]);

/** Comments blanked (same length, newlines kept): block comments (incl. JSX {/* … *\/}) and whole-line // comments. */
function blankComments(src: string): string {
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  return src.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/^[ \t]*\/\/.*$/gm, blank);
}

const SWITCH_ROLE = [
  /\brole\s*=\s*\{?\s*["'`]switch["'`]/g,
  /\brole\s*:\s*["'`]switch["'`]/g,
  /setAttribute\(\s*["'`]role["'`]\s*,\s*["'`]switch["'`]/g,
];

/** The lines (1-based) where a switch role is written. */
export function switchRoleLines(rawSrc: string): number[] {
  const src = blankComments(rawSrc);
  const lines: number[] = [];
  for (const re of SWITCH_ROLE) {
    re.lastIndex = 0;
    for (let m = re.exec(src); m; m = re.exec(src)) lines.push(src.slice(0, m.index).split("\n").length);
  }
  return lines.sort((a, b) => a - b);
}

// `switch` is counted by rule 1 alone (one line per hand-built switch, not two).
const CHECKED_ROLES = /\brole\s*=\s*\{?\s*["'`](?:radio|checkbox|menuitemradio|menuitemcheckbox|option|switch)["'`]/;

/** The opening tag around `at` (from its `<` to its `>`, braces and quotes skipped), or null. */
function tagAround(src: string, at: number): string | null {
  for (let i = at; i >= 0; i--) {
    if (src[i] === "<" && /[A-Za-z]/.test(src[i + 1] ?? "")) {
      let depth = 0;
      let quote: string | null = null;
      for (let k = i + 1; k < src.length; k++) {
        const c = src[k];
        if (quote) {
          if (c === "\\") k++;
          else if (c === quote) quote = null;
          continue;
        }
        if (c === '"' || c === "'" || c === "`") quote = c;
        else if (c === "{") depth++;
        else if (c === "}") depth--;
        else if (c === ">" && depth === 0) return k >= at ? src.slice(i, k + 1) : null;
      }
      return null;
    }
  }
  return null;
}

/** The lines where `aria-checked` sits on an element with no radio / checkbox / option role (a hand-built switch). */
export function looseCheckedLines(rawSrc: string): number[] {
  const src = blankComments(rawSrc);
  const out: number[] = [];
  const re = /\baria-checked\s*=/g;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    const tag = tagAround(src, m.index);
    if (tag && CHECKED_ROLES.test(tag)) continue;
    out.push(src.slice(0, m.index).split("\n").length);
  }
  return out;
}

/** The problems of one file (empty = fine). */
export function fileProblems(file: string, src: string): string[] {
  if (ALLOWED_SWITCH_FILES.has(file)) return [];
  const problems: string[] = [];
  for (const line of switchRoleLines(src)) problems.push(`${file}:${line}: role="switch" outside the one Switch (components/bricks/Switch.tsx): render <Switch> instead`);
  for (const line of looseCheckedLines(src)) problems.push(`${file}:${line}: aria-checked without a radio / checkbox / option role (a hand-built switch?): render <Switch> instead`);
  return problems;
}

// ── Probes: each rule sees a presence ───────────────────────────────────────
const P = "app/probe.tsx";
assert.equal(fileProblems(P, `<button type="button" role="switch" aria-checked={on} />`).length, 1, "probe: role=\"switch\" (+ its aria-checked) outside → red (one line for the role)");
assert.equal(fileProblems(P, `<button role={"switch"} />`).length, 1, "probe: role={\"switch\"} → red");
assert.equal(fileProblems(P, `const a = { role: "switch" };`).length, 1, "probe: role: \"switch\" (props object) → red");
assert.equal(fileProblems(P, `el.setAttribute("role", "switch");`).length, 1, "probe: setAttribute → red");
assert.equal(fileProblems(P, `<button type="button" aria-checked={on} className="h-6 w-11" />`).length, 1, "probe: a hand-built switch WITHOUT the role (aria-checked alone) → red");
assert.equal(fileProblems(P, `<span aria-checked={on}>x</span>`).length, 1, "probe: aria-checked on a plain element → red");
assert.deepEqual(fileProblems(P, `<button\n  type="button"\n  role="radio"\n  aria-checked={active}\n  onClick={() => pick({ a: 1 })}\n/>`), [], "probe: a radio's aria-checked → green");
assert.deepEqual(fileProblems(P, `<div role="checkbox" aria-checked={x} />`), [], "probe: a checkbox's aria-checked → green");
assert.deepEqual(fileProblems(P, `// role="switch" in a comment\n/* <b role="switch" aria-checked /> */\nconst x = 1;`), [], "probe: comments are ignored");
assert.deepEqual(fileProblems("components/bricks/Switch.tsx", `<button role="switch" aria-checked={c} />`), [], "probe: the one Switch is allowed");
assert.deepEqual(fileProblems("components/vox/Switch.tsx", `<button role="switch" aria-checked={c} />`), [], "probe: the vox kit's Switch is allowed");
assert.deepEqual(fileProblems("components/voice-module/Switch.tsx", `<button role="switch" aria-checked={c} />`), [], "probe: the voice module's Switch is allowed");
// Presence mutant: any OTHER file planting a switch stays red, the module's other files included.
for (const other of ["components/voice-module/more-fields/ToggleField.tsx", "components/voice-module/Switch2.tsx", "components/bricks/voice/VoiceBrick.tsx"]) {
  assert.equal(fileProblems(other, `<button type="button" role="switch" aria-checked={on} />`).length, 1, `probe: role="switch" planted in ${other} → red`);
}
console.log("ok: probes: role=\"switch\" in 4 spellings, and aria-checked without a radio / checkbox role, outside the Switch → red; radios, checkboxes, comments and the allowed files → green");

// ── The tree ─────────────────────────────────────────────────────────────────
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...sourceFiles(rel));
    else if (/\.tsx?$/.test(e.name) && !/\.d\.ts$/.test(e.name)) out.push(rel);
  }
  return out;
}
const files = [...sourceFiles("app"), ...sourceFiles("components"), ...sourceFiles("lib")];
assert.ok(files.length > 500, `the scan reads the tree (${files.length} files)`);
const problems = files.flatMap((f) => fileProblems(f, readFileSync(path.join(ROOT, f), "utf8")));
assert.deepEqual(problems, [], `role="switch" only in the one Switch:\n${problems.join("\n")}`);
// Presence in the REAL tree: the sensor finds the one Switch's role.
const one = readFileSync(path.join(ROOT, "components/bricks/Switch.tsx"), "utf8");
assert.equal(switchRoleLines(one).length, 1, "components/bricks/Switch.tsx writes role=\"switch\" exactly once (the sensor sees it)");
const moduleSwitch = readFileSync(path.join(ROOT, "components/voice-module/Switch.tsx"), "utf8");
assert.equal(switchRoleLines(moduleSwitch).length, 1, "components/voice-module/Switch.tsx writes role=\"switch\" exactly once (the sensor sees it)");
assert.match(moduleSwitch, /"focus-visible:focus-ring"/, "the module's switch carries the one focus definition on its track");
assert.doesNotMatch(blankComments(moduleSwitch), /(^|[\s"'`])(outline-(none|hidden|0)|focus[\w-]*:ring-\S+|ring-\d)/m, "the module's switch: no outline-off, no other ring");
console.log(`ok: ${files.length} files: role="switch" only in ${[...ALLOWED_SWITCH_FILES].join(" + ")}; no aria-checked outside a radio / checkbox / option role`);

// ── The one Switch carries the one focus definition ─────────────────────────
for (const checked of [true, false])
  for (const size of ["md", "lg"] as const)
    for (const tone of ["brand", "teal", "green"] as const)
      for (const busy of [false, true]) {
        const { track } = switchClasses({ checked, size, tone, busy });
        const toks = track.split(/\s+/);
        assert.ok(toks.includes("focus-visible:focus-ring"), `${size}/${tone}: the track carries focus-visible:focus-ring`);
        assert.ok(!toks.some((t) => /(^|:)outline-(none|hidden|0)$/.test(t)), `${size}/${tone}: no outline-off utility on the track`);
        assert.ok(!toks.some((t) => /(^|:)focus[\w-]*:ring/.test(t) || /(^|:)ring-/.test(t)), `${size}/${tone}: no other ring utility on the track`);
      }
assert.match(one, /className=\{p\.className \? `\$\{track\} \$\{p\.className\}` : track\}/, "the button IS the track: its class is switchClasses' track (+ layout only)");
console.log("ok: the one Switch's track (the focused button) carries focus-visible:focus-ring, no outline-off, no other ring, in every size / tone / state");
