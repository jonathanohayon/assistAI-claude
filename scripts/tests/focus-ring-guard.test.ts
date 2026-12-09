// ONE focus style (VP decision 09/12, option B, conditions 2 + 5).
//
// The global `*:focus-visible` outline lives in `@layer base` (app/globals.css),
// so an `outline-none` utility now WINS over it: an element that removes the
// outline must draw its own focus sign, and that sign must come from the ONE
// definition (`@utility focus-ring`, used as `focus-visible:focus-ring`, or
// its thin alias `FOCUS` in components/bricks/controls.tsx).
//
// The rules, across every .ts / .tsx under app/ + components/ + lib/ (the vox
// site is out: it has its own `vx:` focus system, test-enforced elsewhere):
//   (a) a class expression carrying `outline-none` (or `outline-hidden` /
//       `outline-0`, any variant) carries the definition too:
//       `<variant>focus-visible:focus-ring` / `focus-within:focus-ring`, or
//       `FOCUS`; or, for a JSX `group` element, a child of its subtree carries
//       `group-focus-visible:focus-ring` (the ring drawn on a child).
//       A "class expression" = a JSX className={…} / "…" value as a whole,
//       else the string / template literal the token sits in.
//   (b) any OTHER focus ring utility (`focus:ring-*`, `focus-visible:ring-*`,
//       `focus-within:ring-*`, `group-focus-visible:ring-*`, ring-offset
//       included; `ring-0` / `ring-offset-0` excepted) is a violation: a
//       second colour / width beside the one definition.
// Comments are blanked first (a commented-out class is not a class).
//
// TODAY'S violators are listed in scripts/tests/focus-ring-known-failures.ts,
// counted per (file, rule, area); the area (toggles / fields /
// gradient-headers / other) is computed here, from the element. The list can
// only SHRINK (condition 5):
//   - a tree count above the list's → red (a new violator);
//   - a list count above the tree's → red (a fixed one: remove it);
//   - a list entry above STEP1_BASELINE (below, frozen at step 1) → red
//     unless the entry carries a non-empty `reason`. The guard can enforce
//     only that the field exists: the PR body must also say why.
// No DB. Run with:  npx tsx scripts/tests/focus-ring-guard.test.ts
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { signListProblems } from "./browser/focus-measure";
import { KNOWN_FOCUS_SIGNS, parseSignBaseline, STEP1_BASELINE_90 } from "./browser/focus-visible-known-failures";
import { KNOWN_FOCUS_FAILURES, type FocusArea, type FocusRule, type KnownFocusFailure } from "./focus-ring-known-failures";

const ROOT = path.resolve(__dirname, "..", "..");

// ── Source scanning ──────────────────────────────────────────────────────────

/** Comments blanked out (same length, newlines kept): block comments (incl. JSX {/* … *\/}) and whole-line // comments. */
export function blankComments(src: string): string {
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  return src.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/^[ \t]*\/\/.*$/gm, blank);
}

export type Span = { start: number; end: number };

// A quote opens a string only after one of these (previous non-blank char):
// a French apostrophe in JSX text (« l'agent ») or a quote in a regex literal
// never opens one.
const OPENS_AFTER = new Set(["=", "(", ",", ":", "[", "?", "{", "}", "!", "&", "|", "+", ";", "\n", ""]);

function prevChar(src: string, i: number): string {
  for (let k = i - 1; k >= 0; k--) {
    const c = src[k];
    if (c === "\n") return "\n";
    if (c !== " " && c !== "\t" && c !== "\r") {
      // `return "x"` / `? "x"` / `=> "x"`
      if (/[A-Za-z]/.test(c) && /(?:^|[^\w$])return$/.test(src.slice(Math.max(0, k - 6), k + 1))) return "=";
      if (c === ">" && src[k - 1] === "=") return "=";
      return c;
    }
  }
  return "";
}

/** The end (exclusive) of the template literal opening at i (a backtick), ${…} nesting included. */
function templateEnd(src: string, i: number): number {
  let k = i + 1;
  while (k < src.length) {
    const c = src[k];
    if (c === "\\") k += 2;
    else if (c === "`") return k + 1;
    else if (c === "$" && src[k + 1] === "{") k = exprEnd(src, k + 2);
    else k++;
  }
  return src.length;
}

/** The index just past the `}` closing an expression that starts at i. */
function exprEnd(src: string, i: number): number {
  let depth = 1;
  let k = i;
  while (k < src.length) {
    const c = src[k];
    if (c === "`") k = templateEnd(src, k);
    else if ((c === '"' || c === "'") && OPENS_AFTER.has(prevChar(src, k))) k = quoteEnd(src, k);
    else if (c === "{") {
      depth++;
      k++;
    }
    else if (c === "}") {
      if (--depth === 0) return k + 1;
      k++;
    } else k++;
  }
  return src.length;
}

function quoteEnd(src: string, i: number): number {
  const q = src[i];
  let k = i + 1;
  while (k < src.length) {
    if (src[k] === "\\") k += 2;
    else if (src[k] === q) return k + 1;
    else k++;
  }
  return src.length;
}

/** Every outermost string / template literal of the (comment-blanked) source. */
export function literalSpans(src: string): Span[] {
  const out: Span[] = [];
  let k = 0;
  while (k < src.length) {
    const c = src[k];
    if (c === "`") {
      const end = templateEnd(src, k);
      out.push({ start: k, end });
      k = end;
    } else if ((c === '"' || c === "'") && OPENS_AFTER.has(prevChar(src, k))) {
      const end = quoteEnd(src, k);
      out.push({ start: k, end });
      k = end;
    } else k++;
  }
  return out;
}

export type JsxTag = { name: string; start: number; end: number; selfClosing: boolean; attrs: string; cls: Span | null };

/** Every JSX opening tag, with its className value's span (absolute). */
export function jsxTags(src: string): JsxTag[] {
  const out: JsxTag[] = [];
  const re = /<([A-Za-z][\w.]*)(?=[\s>/])/g;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    const attrStart = m.index + m[0].length;
    let i = attrStart;
    let depth = 0;
    let quote: string | null = null;
    for (; i < src.length; i++) {
      const c = src[i];
      if (quote) {
        if (c === "\\") i++;
        else if (c === quote) quote = null;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) break;
    }
    const attrs = src.slice(attrStart, i);
    let cls: Span | null = null;
    const cm = /(?:^|\s)className=/.exec(attrs);
    if (cm) {
      const s = attrStart + cm.index + cm[0].length;
      const open = src[s];
      if (open === '"' || open === "'") cls = { start: s, end: quoteEnd(src, s) };
      else if (open === "{") cls = { start: s, end: exprEnd(src, s + 1) };
    }
    out.push({ name: m[1], start: m.index, end: i + 1, selfClosing: src[i - 1] === "/", attrs, cls });
  }
  return out;
}

/** The text of `tag`'s children (up to its matching close tag); "" when self-closing. */
export function subtree(src: string, tag: JsxTag): string {
  if (tag.selfClosing) return "";
  const esc = tag.name.replace(/\./g, "\\.");
  const re = new RegExp(`<(/?)${esc}(?=[\\s>/])`, "g");
  re.lastIndex = tag.end;
  let depth = 1;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    if (m[1] === "/") {
      if (--depth === 0) return src.slice(tag.end, m.index);
    } else {
      // a self-closing same-name child does not nest
      const gt = src.indexOf(">", m.index);
      if (gt > 0 && src[gt - 1] !== "/") depth++;
    }
  }
  return src.slice(tag.end);
}

/** Class-like tokens of a text with their offsets: split on blanks, quotes, `${`, braces; brackets kept whole. */
export function classTokens(text: string, base = 0): { tok: string; at: number }[] {
  const out: { tok: string; at: number }[] = [];
  let cur = "";
  let at = 0;
  let bracket = 0;
  const flush = () => {
    let t = cur;
    let a = at;
    while (t && /^[({,!?&|]/.test(t) && !/^!?[a-z]/.test(t)) {
      t = t.slice(1);
      a++;
    }
    while (t && /[),;}]$/.test(t) && (t.split("(").length < t.split(")").length || !t.endsWith(")"))) t = t.slice(0, -1);
    if (t) out.push({ tok: t, at: base + a });
    cur = "";
  };
  for (let k = 0; k < text.length; k++) {
    const c = text[k];
    if (bracket === 0 && /[\s"'`{}$]/.test(c)) {
      flush();
      continue;
    }
    if (!cur) at = k;
    if (c === "[") bracket++;
    else if (c === "]") bracket = Math.max(0, bracket - 1);
    cur += c;
  }
  flush();
  return out;
}

/** A Tailwind token's variants and utility (":" at bracket depth 0). */
export function parseToken(tok: string): { variants: string[]; utility: string } {
  const parts: string[] = [];
  let cur = "";
  let depth = 0;
  for (const c of tok) {
    if (c === "[") depth++;
    else if (c === "]") depth--;
    if (c === ":" && depth === 0) {
      parts.push(cur);
      cur = "";
    } else cur += c;
  }
  parts.push(cur);
  return { variants: parts.slice(0, -1), utility: parts[parts.length - 1].replace(/^!|!$/g, "") };
}

const FOCUS_VARIANT = /^(?:(?:group|peer)-)?focus(?:-visible|-within)?(?:\/[\w-]+)?$/;
const OUTLINE_OFF = new Set(["outline-none", "outline-hidden", "outline-0"]);
const RING_EXCEPT = new Set(["ring-0", "ring-offset-0"]);

/** `outline-none` / `outline-hidden` / `outline-0`, any variant. */
export const isOutlineOff = (tok: string) => OUTLINE_OFF.has(parseToken(tok).utility);
/** A focus-variant ring utility other than the one definition (rule b). */
export function isStrayFocusRing(tok: string): boolean {
  const { variants, utility } = parseToken(tok);
  if (!/^-?ring(?:-|$)/.test(utility) || RING_EXCEPT.has(utility)) return false;
  return variants.some((v) => FOCUS_VARIANT.test(v));
}
/** The one definition, on the element itself: `…focus-visible:focus-ring` / `…focus-within:focus-ring`. */
export function isDefinition(tok: string): boolean {
  const { variants, utility } = parseToken(tok);
  return utility === "focus-ring" && variants.length > 0 && /^focus-(?:visible|within)$/.test(variants[variants.length - 1]);
}
/** The one definition drawn on a child of a `group`: `group-focus-visible:focus-ring`. */
export function isGroupDefinition(tok: string): boolean {
  const { variants, utility } = parseToken(tok);
  return utility === "focus-ring" && variants.some((v) => /^group-focus-visible(?:\/[\w-]+)?$/.test(v));
}
const hasDefinition = (text: string) => classTokens(text).some((t) => isDefinition(t.tok)) || /(?<![\w$.])FOCUS(?![\w$])/.test(text);
const isGroup = (text: string) => classTokens(text).some((t) => /^group(?:\/[\w-]+)?$/.test(t.tok));

/** The area a violation belongs to (the area PRs fix one area each). */
export function areaOf(unit: string, tag: JsxTag | null): FocusArea {
  const attrs = tag?.attrs ?? "";
  if (/role=["'{]+switch|aria-checked|type=["'](?:checkbox|radio)["']/.test(attrs)) return "toggles";
  if (/\bh-[67]\b[^"'`]*\bw-1[12]\b|\bw-1[12]\b[^"'`]*\bh-[67]\b/.test(unit) && /\brounded-full\b/.test(unit)) return "toggles";
  if (tag && /^(?:input|textarea|select)$/i.test(tag.name)) return "fields";
  if (/(?:^|\s|["'`])(?:[\w-]+:)*placeholder:|focus(?:-within)?:border-|focus(?:-within)?:bg-white/.test(unit)) return "fields";
  if (/(?<![\w-])text-white(?![\w-])/.test(unit) && /(?<![\w-])(?:hover:)?bg-white\/\d+/.test(unit)) return "gradient-headers";
  return "other";
}

export type Violation = { file: string; rule: FocusRule; area: FocusArea; line: number; token: string };

/** Every violation of one file's source (rules a + b), plus the outline-off tokens it could not place in a unit. */
export function scanSource(file: string, rawSrc: string): { violations: Violation[]; unplaced: number[]; outlineOff: number } {
  const src = blankComments(rawSrc);
  const lineOf = (at: number) => src.slice(0, at).split("\n").length;
  const tags = jsxTags(src);
  const literals = literalSpans(src);
  const violations: Violation[] = [];
  const unplaced: number[] = [];
  const done = new Set<string>();
  let outlineOff = 0;
  const unitOf = (at: number): { span: Span; tag: JsxTag | null } | null => {
    const tag = tags.find((t) => t.cls && t.cls.start <= at && at < t.cls.end) ?? null;
    if (tag?.cls) return { span: tag.cls, tag };
    const lit = literals.find((l) => l.start <= at && at < l.end);
    if (!lit) return null;
    // a literal inside a tag's attributes (not its className): that tag
    const owner = tags.find((t) => t.start <= lit.start && lit.end <= t.end) ?? null;
    return { span: lit, tag: owner };
  };
  // Rule b counts once per class expression (ring-2 + its colour + its offset = one stray ring).
  const strayUnits = new Set<string>();
  for (const lit of literals) {
    for (const { tok, at } of classTokens(src.slice(lit.start, lit.end), lit.start)) {
      if (!isStrayFocusRing(tok)) continue;
      const u = unitOf(at);
      const key = u ? `${u.span.start}:${u.span.end}` : `${at}`;
      if (strayUnits.has(key)) continue;
      strayUnits.add(key);
      violations.push({ file, rule: "b", area: areaOf(u ? src.slice(u.span.start, u.span.end) : tok, u?.tag ?? null), line: lineOf(at), token: tok });
    }
  }
  for (const { tok, at } of classTokens(src)) {
    if (!isOutlineOff(tok)) continue;
    outlineOff++;
    const u = unitOf(at);
    if (!u) {
      unplaced.push(lineOf(at));
      continue;
    }
    const key = `${u.span.start}:${u.span.end}`;
    if (done.has(key)) continue;
    done.add(key);
    const text = src.slice(u.span.start, u.span.end);
    if (hasDefinition(text)) continue;
    if (u.tag && u.tag.cls === u.span && isGroup(text) && classTokens(subtree(src, u.tag)).some((t) => isGroupDefinition(t.tok))) continue;
    violations.push({ file, rule: "a", area: areaOf(text, u.tag), line: lineOf(at), token: tok });
  }
  return { violations, unplaced, outlineOff };
}

// ── The list's verdict (pure) ────────────────────────────────────────────────
export const keyOf = (e: { file: string; rule: FocusRule; area: FocusArea }) => `${e.file} | ${e.rule} | ${e.area}`;

/** Counts per key. */
export function countByKey(vs: { file: string; rule: FocusRule; area: FocusArea }[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const v of vs) m.set(keyOf(v), (m.get(keyOf(v)) ?? 0) + 1);
  return m;
}

/** Parses the frozen baseline ("<file> | <rule> | <area> = <count>" per line). */
export function parseBaseline(text: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const line of text.split("\n").map((l) => l.trim()).filter(Boolean)) {
    const eq = line.lastIndexOf("=");
    m.set(line.slice(0, eq).trim(), Number(line.slice(eq + 1)));
  }
  return m;
}

/** The problems (empty = green) of the tree's counts against the known list and the frozen baseline. */
export function listProblems(tree: Map<string, number>, known: KnownFocusFailure[], baseline: Map<string, number>): string[] {
  const problems: string[] = [];
  const listed = new Map<string, KnownFocusFailure>();
  for (const e of known) {
    const k = keyOf(e);
    if (listed.has(k)) problems.push(`listed twice: ${k}`);
    listed.set(k, e);
    if (!(Number.isInteger(e.count) && e.count > 0)) problems.push(`${k}: count must be a positive integer (remove the entry when fixed)`);
    const base = baseline.get(k) ?? 0;
    if (e.count > base && !(typeof e.reason === "string" && e.reason.trim())) {
      problems.push(`${k}: ${e.count} listed, ${base} at step 1: the list only SHRINKS; an addition needs a reason: field (and the PR body must say why)`);
    }
  }
  for (const [k, n] of tree) {
    const l = listed.get(k)?.count ?? 0;
    if (n > l) problems.push(`${k}: ${n} in the tree, ${l} listed: a NEW focus violation (use focus-visible:focus-ring / FOCUS, see app/globals.css)`);
  }
  for (const [k, e] of listed) {
    const n = tree.get(k) ?? 0;
    if (n < e.count) problems.push(`${k}: ${e.count} listed, ${n} in the tree: fixed, so shrink the list (scripts/tests/focus-ring-known-failures.ts)`);
  }
  return problems;
}

// The list at step 1, FROZEN. Never add a line; remove or lower a line when
// its violations are fixed (optional: the list itself must shrink anyway).
const STEP1_BASELINE = `
app/[locale]/dashboard-preview/palette-switcher.tsx | a | other = 1
app/[locale]/dashboard-preview/palette-switcher.tsx | b | other = 1
app/[locale]/dashboard-preview/wow/client.tsx | a | fields = 1
app/[locale]/dashboard-preview/wow/client.tsx | a | other = 3
app/[locale]/dashboard-preview/wow/client.tsx | b | fields = 1
app/[locale]/dashboard-preview/wow/client.tsx | b | other = 3
app/[locale]/dashboard/calendar/calendar-settings.tsx | a | fields = 1
app/[locale]/dashboard/campaigns/_ui.tsx | a | fields = 1
app/[locale]/dashboard/campaigns/_ui.tsx | b | fields = 1
app/[locale]/dashboard/campaigns/agents/agent-editor.tsx | a | fields = 1
app/[locale]/dashboard/campaigns/agents/agent-editor.tsx | a | other = 1
app/[locale]/dashboard/campaigns/agents/agent-editor.tsx | b | fields = 1
app/[locale]/dashboard/campaigns/agents/agent-editor.tsx | b | other = 1
app/[locale]/dashboard/campaigns/campaign-launch.tsx | a | fields = 1
app/[locale]/dashboard/campaigns/campaign-launch.tsx | b | fields = 1
app/[locale]/dashboard/config/centres-section.tsx | a | fields = 4
app/[locale]/dashboard/config/centres-section.tsx | a | other = 1
app/[locale]/dashboard/config/centres-section.tsx | b | fields = 4
app/[locale]/dashboard/config/centres-section.tsx | b | other = 1
app/[locale]/dashboard/config/channels-whatsapp-admin.tsx | a | other = 1
app/[locale]/dashboard/config/channels-whatsapp-admin.tsx | b | other = 1
app/[locale]/dashboard/config/notif-channel-card.tsx | a | fields = 1
app/[locale]/dashboard/config/notif-channel-card.tsx | a | other = 1
app/[locale]/dashboard/config/notif-channel-card.tsx | b | fields = 1
app/[locale]/dashboard/config/notif-channel-card.tsx | b | other = 1
app/[locale]/dashboard/config/owner-email-card.tsx | a | fields = 1
app/[locale]/dashboard/config/owner-email-card.tsx | a | other = 1
app/[locale]/dashboard/config/owner-email-card.tsx | b | fields = 1
app/[locale]/dashboard/config/owner-email-card.tsx | b | other = 1
app/[locale]/dashboard/config/owner-email-confirm-row.tsx | a | fields = 1
app/[locale]/dashboard/config/owner-email-confirm-row.tsx | a | other = 1
app/[locale]/dashboard/config/owner-email-confirm-row.tsx | b | fields = 1
app/[locale]/dashboard/config/owner-email-confirm-row.tsx | b | other = 1
app/[locale]/dashboard/config/service-edit-modal.tsx | a | fields = 4
app/[locale]/dashboard/config/service-edit-modal.tsx | a | other = 1
app/[locale]/dashboard/config/service-edit-modal.tsx | b | fields = 4
app/[locale]/dashboard/config/service-edit-modal.tsx | b | other = 1
app/[locale]/dashboard/config/shared-ui.tsx | a | other = 1
app/[locale]/dashboard/config/shared-ui.tsx | b | other = 1
app/[locale]/dashboard/crm/crm-client.tsx | a | other = 1
app/[locale]/dashboard/crm/crm-client.tsx | b | other = 1
app/[locale]/dashboard/crm/orders-table.tsx | a | other = 1
app/[locale]/dashboard/crm/orders-table.tsx | b | other = 1
app/[locale]/dashboard/crm/sheet-picker.tsx | a | fields = 3
app/[locale]/dashboard/crm/sheet-picker.tsx | a | other = 4
app/[locale]/dashboard/crm/sheet-picker.tsx | b | fields = 3
app/[locale]/dashboard/crm/sheet-picker.tsx | b | other = 4
app/[locale]/dashboard/forwarding/forwarding-wizard.tsx | a | other = 1
app/[locale]/dashboard/forwarding/forwarding-wizard.tsx | b | other = 1
app/[locale]/dashboard/logs/calls-view.tsx | a | other = 5
app/[locale]/dashboard/logs/calls-view.tsx | b | other = 5
app/[locale]/dashboard/prompt-preview.tsx | a | fields = 1
app/[locale]/dashboard/prompt-preview.tsx | b | fields = 1
app/[locale]/dashboard/settings/delete-account-section.tsx | a | fields = 1
app/[locale]/dashboard/settings/delete-account-section.tsx | b | fields = 1
app/[locale]/dashboard/settings/password-section.tsx | a | fields = 1
app/[locale]/dashboard/settings/password-section.tsx | b | fields = 1
app/[locale]/dashboard/website-scan-wizard.tsx | a | fields = 3
app/[locale]/dashboard/website-scan-wizard.tsx | a | other = 1
app/[locale]/dashboard/website-scan-wizard.tsx | b | fields = 2
app/[locale]/login/page.tsx | a | fields = 2
app/[locale]/login/page.tsx | b | fields = 2
app/[locale]/onboarding/door-welcome.tsx | a | fields = 1
app/[locale]/onboarding/door-welcome.tsx | a | other = 3
app/[locale]/onboarding/door-welcome.tsx | b | fields = 1
app/[locale]/onboarding/door-welcome.tsx | b | other = 3
app/[locale]/onboarding/wizard.tsx | a | fields = 2
app/[locale]/onboarding/wizard.tsx | a | other = 6
app/[locale]/onboarding/wizard.tsx | b | fields = 2
app/[locale]/onboarding/wizard.tsx | b | other = 6
app/[locale]/signup/signup-content.tsx | a | fields = 1
app/[locale]/signup/signup-content.tsx | b | fields = 1
app/[locale]/verify-email/verify-form.tsx | a | fields = 1
app/[locale]/verify-email/verify-form.tsx | a | other = 2
app/[locale]/verify-email/verify-form.tsx | b | fields = 1
app/[locale]/verify-email/verify-form.tsx | b | other = 2
app/admin/admin-shell.tsx | a | other = 2
app/admin/admin-shell.tsx | b | other = 2
app/admin/api-transcripts-explorer.tsx | a | fields = 1
app/admin/campaign-framings-form.tsx | a | fields = 1
app/admin/campaign-framings-form.tsx | b | fields = 1
app/admin/engine-override/EngineChoiceRow.tsx | a | fields = 1
app/admin/engine-override/EngineChoiceRow.tsx | b | fields = 1
app/admin/finance/RateCardForm.tsx | a | fields = 1
app/admin/finance/RateCardForm.tsx | b | fields = 1
app/admin/global-instructions-form.tsx | a | fields = 4
app/admin/global-instructions-form.tsx | b | fields = 4
app/admin/plan-features-form.tsx | b | toggles = 1
app/admin/plan-pricing-form.tsx | a | fields = 1
app/admin/plan-pricing-form.tsx | b | fields = 1
app/admin/system-directives-form.tsx | a | fields = 1
app/admin/system-directives-form.tsx | b | fields = 1
app/admin/voice-style-opened-form.tsx | b | toggles = 1
components/LiveTestPanel.tsx | a | other = 1
components/LiveTestPanel.tsx | b | other = 1
components/agent-help/AgentHelpTest.tsx | a | other = 2
components/agent-help/AgentHelpTest.tsx | b | other = 2
components/agent-help/CopyBlock.tsx | a | other = 1
components/agent-help/CopyBlock.tsx | b | other = 1
components/agent-help/CopyPageLink.tsx | a | other = 1
components/agent-help/CopyPageLink.tsx | b | other = 1
components/bricks/MoreSettings.tsx | a | other = 1
components/bricks/MoreSettings.tsx | b | other = 1
components/bricks/client-agent/ClientAgentBrick.tsx | a | other = 1
components/bricks/client-agent/ClientAgentBrick.tsx | b | other = 1
components/bricks/voice/VoiceAdminFields.tsx | a | fields = 2
components/bricks/voice/VoiceAdminFields.tsx | a | other = 1
components/bricks/voice/VoiceAdminFields.tsx | b | fields = 2
components/bricks/voice/VoiceAdminFields.tsx | b | other = 1
components/bricks/voice/VoiceBrick.tsx | a | fields = 3
components/bricks/voice/VoiceBrick.tsx | b | fields = 3
components/dashboard/DashboardSidebar.tsx | a | other = 1
components/dashboard/DashboardSidebar.tsx | b | other = 1
components/dashboard/ProductPreviewHeader.tsx | a | other = 1
components/dashboard/ProductPreviewHeader.tsx | b | other = 1
components/dashboard/SetupChecklist.tsx | a | other = 2
components/dashboard/SetupChecklist.tsx | b | other = 2
components/marketing/ProductPricing.tsx | a | other = 1
components/marketing/ProductPricing.tsx | b | other = 1
components/marketing/landing/DoorHero.tsx | a | other = 2
components/marketing/landing/DoorHero.tsx | b | other = 2
components/password-reset/AuthCard.tsx | a | fields = 1
components/password-reset/AuthCard.tsx | b | fields = 1
components/ui/InfoTip.tsx | a | other = 1
components/ui/InfoTip.tsx | b | other = 1
`;

// ── Probes: the sensor sees a presence ───────────────────────────────────────
const scan = (src: string) => scanSource("probe.tsx", src).violations;
const rules = (src: string) => scan(src).map((v) => `${v.rule}:${v.area}`);
assert.deepEqual(rules(`<button className="rounded-lg outline-none" />`), ["a:other"], "outline-none without a ring is seen");
assert.deepEqual(rules(`<button className="rounded-lg focus:outline-none focus-visible:focus-ring" />`), [], "outline-none + the definition is fine");
assert.deepEqual(rules(`<button className={\`rounded-lg \${FOCUS}\`} />`), [], "the FOCUS alias is the definition");
assert.deepEqual(rules(`<button className={cn("outline-none", FOCUS)} />`), [], "FOCUS anywhere in the className expression counts");
assert.deepEqual(rules(`<button className={\`outline-none \${on ? "a" : "b"}\`} />`), ["a:other"], "a template className without the definition is seen");
assert.deepEqual(
  rules(`<button className="group outline-none"><span className="group-focus-visible:focus-ring" /></button>`),
  [],
  "a group whose child draws the definition is fine",
);
assert.deepEqual(
  rules(`<button className="group outline-none"><span className="group-focus-visible:ring-2" /></button>`),
  ["b:other", "a:other"],
  "a group whose child draws a stray ring: both rules",
);
assert.deepEqual(rules(`<input className="outline-none focus:border-[#0e7490]" />`), ["a:fields"], "a field with a border only is seen, area fields");
assert.deepEqual(
  rules(`<button role="switch" className="focus:outline-none focus-visible:ring-2 focus-visible:ring-[#22d3ee]" />`),
  ["b:toggles", "a:toggles"],
  "the cyan toggle: a stray ring (counted once per class expression) + no definition, area toggles",
);
assert.deepEqual(rules(`const INPUT = "w-full outline-none focus:ring-[#0e7490]/20";`), ["b:other", "a:other"], "a class const is a unit too");
assert.deepEqual(rules(`const OK = "outline-none focus-visible:focus-ring";`), [], "a const with the definition is fine");
assert.deepEqual(rules(`<a className="text-white hover:bg-white/15 outline-none" />`), ["a:gradient-headers"], "a white control on a coloured surface: gradient-headers");
assert.deepEqual(rules(`{/* <b className="outline-none" /> */}\n// const X = "focus:ring-2 outline-none";`), [], "comments are not classes");
assert.deepEqual(rules(`<p>l'agent répond</p><b className="outline-none focus-visible:focus-ring" />`), [], "an apostrophe in JSX text opens no string");
assert.deepEqual(rules(`<b className="focus:ring-0 focus-visible:ring-offset-0 ring-2 focus-visible:focus-ring outline-none" />`), [], "ring-0 / ring-offset-0 and a non-focus ring are not stray");
assert.deepEqual(rules(`<b className="md:focus-visible:ring-[var(--color-primary)]/25 focus-within:ring-2 peer-focus:ring-1" />`), ["b:other"], "variants of every focus kind are seen (once per class expression)");
assert.deepEqual(
  ["md:focus-visible:ring-[var(--color-primary)]/25", "focus-within:ring-2", "peer-focus:ring-1", "group-focus-visible:ring-offset-2", "focus:ring-[rgba(0,0,0,0.1)]"].filter(isStrayFocusRing).length,
  5,
  "each focus variant of a ring is stray",
);
assert.equal(isDefinition("md:focus-visible:focus-ring"), true);
assert.equal(isDefinition("focus-ring"), false, "an unconditional ring is not the definition (always shown)");
assert.equal(isDefinition("hover:focus-ring"), false);
console.log("ok: probes: the scanner sees outline-none without the definition, stray focus rings, the group child, areas; comments and apostrophes are ignored");

// ── Probes: the list only shrinks ────────────────────────────────────────────
{
  const base = parseBaseline("a.tsx | b | toggles = 2\nb.tsx | a | fields = 1");
  const list: KnownFocusFailure[] = [
    { file: "a.tsx", rule: "b", area: "toggles", count: 2 },
    { file: "b.tsx", rule: "a", area: "fields", count: 1 },
  ];
  const tree = new Map([["a.tsx | b | toggles", 2], ["b.tsx | a | fields", 1]]);
  assert.deepEqual(listProblems(tree, list, base), [], "probe: tree = list = baseline → green");
  assert.match(listProblems(new Map([...tree, ["c.tsx | a | other", 1]]), list, base).join(), /c\.tsx \| a \| other: 1 in the tree, 0 listed: a NEW/, "probe: a planted new violator → red");
  const added = [...list, { file: "c.tsx", rule: "a" as const, area: "other" as const, count: 1 }];
  assert.match(listProblems(new Map([...tree, ["c.tsx | a | other", 1]]), added, base).join(), /c\.tsx.*needs a reason/, "probe: a list addition without a reason → red");
  assert.match(
    listProblems(new Map([...tree, ["c.tsx | a | other", 1]]), added.map((e) => (e.file === "c.tsx" ? { ...e, reason: "  " } : e)), base).join(),
    /needs a reason/,
    "probe: a blank reason is no reason",
  );
  assert.deepEqual(
    listProblems(new Map([...tree, ["c.tsx | a | other", 1]]), added.map((e) => (e.file === "c.tsx" ? { ...e, reason: "third-party widget, fixed in #NNN" } : e)), base),
    [],
    "probe: an addition WITH a reason → green (the PR body must say why too)",
  );
  assert.match(listProblems(new Map([["a.tsx | b | toggles", 2]]), list, base).join(), /b\.tsx.*fixed, so shrink the list/, "probe: fixed but still listed → red");
  assert.deepEqual(listProblems(new Map([["a.tsx | b | toggles", 2]]), list.slice(0, 1), base), [], "probe: a fixed entry removed → green");
  assert.match(listProblems(tree, list.map((e) => ({ ...e, count: e.count + 1 })), base).join(), /at step 1: the list only SHRINKS/, "probe: a count raised above step 1 → red");
  console.log("ok: probes: a planted violator → red; a list addition without a reason → red; a fixed entry removed → green; fixed but listed → red");
}

// ── The fallback in app/globals.css: its band never reaches an outline-none element ──
// In @layer base, every rule that draws the band (sets --tw-ring-offset-shadow
// or a box-shadow) must exclude outline-none / outline-hidden / outline-0 in
// its selector: an outline utility removes the outline, not a box-shadow, so
// an unexcluded band would be a stray frame (suite 70, run 2). And the teal
// outline rule must exist.
export function fallbackProblems(css: string): string[] {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const at = src.indexOf("@layer base");
  if (at < 0) return ["no @layer base block"];
  let depth = 0;
  let k = src.indexOf("{", at);
  const start = k + 1;
  for (; k < src.length; k++) {
    if (src[k] === "{") depth++;
    else if (src[k] === "}" && --depth === 0) break;
  }
  const body = src.slice(start, k);
  const problems: string[] = [];
  let preset = false;
  let solid = false;
  for (const m of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = m[1].trim();
    const decl = m[2];
    // No flash (run 5): colour + width are PRESET on every element; focus only switches outline-style.
    if (sel === "*" && /outline-color\s*:\s*var\(--focus-ring-color\)/.test(decl) && /outline-width\s*:\s*var\(--focus-ring-width\)/.test(decl)) preset = true;
    if (!/:focus-visible/.test(sel)) continue;
    if (/(^|;)\s*outline-style\s*:\s*solid/.test(decl)) solid = true;
    if (/(^|;)\s*outline(-color|-width)?\s*:/.test(decl)) problems.push(`the focus rule "${sel}" changes the outline's colour / width on focus (animated from the initial 3px currentColor under a transition): switch outline-style only`);
    if (/--tw-ring-offset-shadow\s*:|(^|;)\s*box-shadow\s*:/.test(decl)) {
      for (const x of ["outline-none", "outline-hidden", "outline-0"]) {
        if (!sel.includes(`:not([class*="${x}"])`)) problems.push(`the band rule "${sel}" does not exclude ${x}`);
      }
    }
  }
  if (!preset) problems.push("no `*` base rule presets outline-color: var(--focus-ring-color) + outline-width: var(--focus-ring-width)");
  if (!solid) problems.push("no :focus-visible base rule switches outline-style: solid");
  return problems;
}
{
  const good = `@layer base { * { outline-color: var(--focus-ring-color); outline-width: var(--focus-ring-width); } *:focus-visible { outline-style: solid; }
    *:focus-visible:not([class*="outline-none"]):not([class*="outline-hidden"]):not([class*="outline-0"]) { --tw-ring-offset-shadow: 0 0 0 2px #fff; box-shadow: var(--tw-ring-offset-shadow); } }`;
  assert.deepEqual(fallbackProblems(good), [], "probe: preset + style switch + excluded band → green");
  const merged = good.replace(':not([class*="outline-none"]):not([class*="outline-hidden"]):not([class*="outline-0"])', "");
  assert.match(fallbackProblems(merged).join(), /does not exclude outline-none/, "probe: the run-2 fallback (band on every element) → red");
  const flash = `@layer base { *:focus-visible { outline: var(--focus-ring-width) solid var(--focus-ring-color); } }`;
  assert.match(fallbackProblems(flash).join(), /changes the outline's colour \/ width on focus/, "probe: the run-5 fallback (outline shorthand on focus, the flash) → red");
  assert.match(fallbackProblems(flash).join(), /no `\*` base rule presets/, "probe: no preset → red");
  const real = fallbackProblems(readFileSync(path.join(ROOT, "app", "globals.css"), "utf8"));
  assert.deepEqual(real, [], "app/globals.css: outline colour + width preset on every element, focus switches only outline-style, the band excludes outline-none elements");
  // the utility too: no outline shorthand (it would reset the style + re-animate)
  const util = /@utility focus-ring \{([^}]*)\}/.exec(readFileSync(path.join(ROOT, "app", "globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, ""))?.[1] ?? "";
  assert.match(util, /outline-style\s*:\s*solid/, "@utility focus-ring switches outline-style: solid");
  assert.doesNotMatch(util, /(^|;|\s)outline\s*:/, "@utility focus-ring uses no outline shorthand");
  console.log("ok: app/globals.css: outline preset on every element, focus switches only outline-style (fallback + utility); the band excludes outline-none / -hidden / -0 (probes: a merged band rule, the run-5 flash, no preset → red)");
}

// ── Probes: 90-focus-visible's list only shrinks too (its verdict, without a browser) ──
{
  const base = new Map([["button.a", 2]]);
  const known = [{ key: "button.a", count: 2 }];
  assert.deepEqual(signListProblems(new Map([["button.a", 2]]), known, base), [], "probe (90): failing = listed = baseline → green");
  assert.match(signListProblems(new Map([["button.a", 2], ["a.b", 1]]), known, base).join(), /UNLISTED focus sign below 3:1: "a\.b" = 1/, "probe (90): a planted new failure → red");
  assert.match(
    signListProblems(new Map([["button.a", 2], ["a.b", 1]]), [...known, { key: "a.b", count: 1 }], base).join(),
    /a\.b.*needs a reason/,
    "probe (90): an addition without a reason → red",
  );
  assert.deepEqual(signListProblems(new Map([["button.a", 2], ["a.b", 1]]), [...known, { key: "a.b", count: 1, reason: "why" }], base), [], "probe (90): with a reason → green");
  assert.match(signListProblems(new Map(), known, base).join(), /fixed, so shrink the list/, "probe (90): fixed but listed → red");
  assert.deepEqual(signListProblems(new Map(), [], base), [], "probe (90): a fixed entry removed → green");
  assert.ok(KNOWN_FOCUS_SIGNS.every((e) => e.key && e.count > 0 && e.area), "90's known list: every entry has a key, a count and an area");
  // The frozen step-1 baseline (run 10): the real list sits within it, and an
  // addition above it without a reason is red (the measured failures as the tree).
  const frozen = parseSignBaseline(STEP1_BASELINE_90);
  assert.deepEqual([...frozen.entries()], [["public: button[type=button].cursor-pointer.flex.gap-4.items-start.justify-between.w-full", 8]], "90's baseline: frozen from run 10 (the 8 FAQ accordion signs)");
  const measured = new Map(KNOWN_FOCUS_SIGNS.map((e) => [e.key, e.count] as [string, number]));
  const realList = KNOWN_FOCUS_SIGNS.map(({ key, count }) => ({ key, count }));
  assert.deepEqual(signListProblems(measured, realList, frozen), [], "90's list within its frozen baseline → green (no reason needed)");
  const planted = { key: "button.planted", count: 1 };
  assert.match(
    signListProblems(new Map([...measured, ["button.planted", 1]]), [...realList, planted], frozen).join(),
    /button\.planted: 1 listed, 0 at step 1: the list only SHRINKS; an addition needs a reason/,
    "probe (90): an addition above the frozen baseline without a reason → red",
  );
  const raised = realList.map((e) => ({ ...e, count: e.count + 1 }));
  assert.match(
    signListProblems(new Map([...measured].map(([k, n]) => [k, n + 1])), raised, frozen).join(),
    /8 at step 1: the list only SHRINKS/,
    "probe (90): the FAQ count raised above the frozen 8 without a reason → red",
  );
  console.log("ok: 90's baseline frozen from run 10 (8 FAQ signs); the real list within it; an addition / a raised count without a reason → red");
  console.log("ok: probes (90-focus-visible's list): a new failure / a reasonless addition / fixed-but-listed → red; removed when fixed → green");
}

// ── The tree ─────────────────────────────────────────────────────────────────
const SKIP = [/^app\/vox-site\//, /^components\/vox\//];
function sourceFiles(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.tsx?$/.test(e.name) && !e.name.endsWith(".d.ts"))
    .map((e) => path.relative(ROOT, path.join(e.parentPath ?? e.path, e.name)).split(path.sep).join("/"))
    .filter((f) => !SKIP.some((re) => re.test(f)))
    .sort();
}
const files = [...sourceFiles("app"), ...sourceFiles("components"), ...sourceFiles("lib")];
assert.ok(files.length > 300, `the walk reaches the tree (${files.length} files)`);

const all: Violation[] = [];
const unplaced: string[] = [];
let outlineOff = 0;
for (const file of files) {
  const src = readFileSync(path.join(ROOT, file), "utf8");
  if (!/outline-|ring/.test(src)) continue;
  const r = scanSource(file, src);
  all.push(...r.violations);
  outlineOff += r.outlineOff;
  unplaced.push(...r.unplaced.map((l) => `${file}:${l}`));
}
// Presence before absence: the walk does see the tree's outline-none tokens, each placed in a unit.
assert.ok(outlineOff >= 50, `the sensor sees the tree's outline-none tokens (${outlineOff})`);
assert.deepEqual(unplaced, [], "every outline-none token sits in a className / string the scanner can read");

if (process.env.FOCUS_GUARD_PRINT) {
  for (const [k, n] of [...countByKey(all)].sort()) console.log(`${k} = ${n}`);
  for (const v of all) console.log(`  ${v.file}:${v.line} ${v.rule} ${v.area} ${v.token}`);
}
const tree = countByKey(all);
const problems = listProblems(tree, KNOWN_FOCUS_FAILURES, parseBaseline(STEP1_BASELINE));
assert.deepEqual(problems, [], "every focus violation is a KNOWN one (scripts/tests/focus-ring-known-failures.ts), and the list only shrinks");

const byArea = new Map<string, number>();
for (const v of all) byArea.set(v.area, (byArea.get(v.area) ?? 0) + 1);
console.log(
  `focus-ring-guard: ${outlineOff} outline-off tokens across ${files.length} files; ${all.length} known violations (${[...byArea].map(([a, n]) => `${a} ${n}`).join(", ")}), 0 new`,
);
