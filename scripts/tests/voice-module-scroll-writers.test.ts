// The voice module never moves the page by itself: no focus() / scrollIntoView() outside a USER EVENT handler
// (a key / click / pointer handler), no autoFocus, no window / element scrollTo / scrollBy, and the transcript box's
// scrollTop only behind TestCard's pure transcriptFollows() (false on mount). Suite 91 counts the page's scroll
// writes on a tile open (exactly one, the reveal) — and a focus() without preventScroll scrolls the page WITHOUT
// being a counted write, so a focus on mount / hydration (a selected card, the checked radio, a field) would move a
// ?tile=voice landing silently. This guard reads the module's sources (components/voice-module/,
// components/voice-module-adapters/), classifies every such call site with the pure scrollWriterSites(), and proves
// the classifier on planted sources (presence: a focus in an effect, an autoFocus, a scrollIntoView on mount → RED).
// Q2 (VP, a refused save names its field): ONE more allowed focus, the first control in error, only in a block that
// tests isNewRefusal() (components/voice-module/field-errors.ts: a NEW refusal of the owner's own save, never a
// mount with nothing refused, never a list that only shrank).
// Run with:  npx tsx scripts/tests/voice-module-scroll-writers.test.ts

import assert from "node:assert/strict";

import { transcriptFollows } from "../../components/voice-module/TestCard";
import { assertScanRead, scanSources } from "./helpers/source-scan";

export type WriterKind = "focus" | "scrollIntoView" | "autoFocus" | "scrollTo" | "scrollTop=";
export type WriterSite = { kind: WriterKind; line: number; allowed: boolean; why: string };

/** Comments blanked (same length, newlines kept) so their words are never read as calls and indices stay put. */
export function blankComments(src: string): string {
  const keep = (m: string) => m.replace(/[^\n]/g, " ");
  return src.replace(/\/\*[\s\S]*?\*\//g, keep).replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (m, pre: string) => pre + keep(m.slice(pre.length)));
}

const PATTERNS: Array<[WriterKind, RegExp]> = [
  ["focus", /\.focus\s*\(/g],
  ["scrollIntoView", /\bscrollIntoView(?:IfNeeded)?\s*\(/g],
  ["autoFocus", /\bautoFocus\b/g],
  ["scrollTo", /\b(?:scrollTo|scrollBy)\s*\(|\bwindow\.scroll\s*\(/g],
  ["scrollTop=", /\.scroll(?:Top|Left)\s*=(?!=)/g],
];

/** The text just before an opening brace that makes its block a USER EVENT handler's body (or its JSX attribute). */
const HANDLER_HEADS = [
  /\(\s*\w+\s*:\s*(?:React\.)?(?:KeyboardEvent|MouseEvent|PointerEvent)(?:<[^<>]*>)?\s*\)\s*=>\s*$/, // (e: KeyboardEvent<…>) => {
  /\bon[A-Z]\w*=\s*$/, // onClick={…}
  /\bon[A-Z]\w*=\{\s*(?:\([^()]*\)|\w+)\s*=>\s*$/, // onClick={(e) => {…}}
];

/** The opening-brace positions enclosing `at` (innermost last). */
function enclosingBraces(code: string, at: number): number[] {
  const stack: number[] = [];
  for (let i = 0; i < at; i++) {
    if (code[i] === "{") stack.push(i);
    else if (code[i] === "}") stack.pop();
  }
  return stack;
}

/**
 * Every call site in `src` that can move the page or focus an element, and whether it is allowed:
 *   focus / scrollIntoView → only inside a user event handler (one of its enclosing blocks has a handler head);
 *   scrollTop= / scrollLeft= → only in a block that tests transcriptFollows() (false on mount);
 *   autoFocus, scrollTo / scrollBy / window.scroll → never.
 */
export function scrollWriterSites(src: string): WriterSite[] {
  const code = blankComments(src);
  const out: WriterSite[] = [];
  for (const [kind, re] of PATTERNS) {
    for (const m of code.matchAll(re)) {
      const at = m.index ?? 0;
      const line = code.slice(0, at).split("\n").length;
      const blocks = enclosingBraces(code, at);
      let allowed = false;
      let why = "never allowed";
      if (kind === "focus" || kind === "scrollIntoView") {
        const head = blocks.map((b) => code.slice(Math.max(0, b - 200), b)).find((before) => HANDLER_HEADS.some((h) => h.test(before)));
        const refusal = kind === "focus" && blocks.some((b) => /\bisNewRefusal\s*\(/.test(code.slice(b, at)));
        allowed = head !== undefined || refusal;
        why = head !== undefined ? "inside a user event handler" : refusal ? "behind isNewRefusal() (the owner's save was just refused)" : "outside any user event handler (mount, effect, render)";
      } else if (kind === "scrollTop=") {
        const inner = blocks.length ? blocks[blocks.length - 1] : 0;
        allowed = /\btranscriptFollows\s*\(/.test(code.slice(inner, at));
        why = allowed ? "behind transcriptFollows()" : "not behind transcriptFollows()";
      }
      out.push({ kind, line, allowed, why });
    }
  }
  return out.sort((a, b) => a.line - b.line);
}

// ── 1. The pure condition: the transcript follows a NEW line only (never on mount) ──
assert.equal(transcriptFollows(0, 0), false, "mount, no line: no scroll");
assert.equal(transcriptFollows(3, 3), false, "mount / re-render with the same lines: no scroll");
assert.equal(transcriptFollows(3, 4), true, "a new line: the box follows it");
assert.equal(transcriptFollows(4, 0), false, "lines cleared: no scroll");

// ── 2. The classifier, on planted sources (presence AND absence) ──
const verdicts = (src: string) => scrollWriterSites(src).map((s) => `${s.kind}:${s.allowed ? "ok" : "RED"}`);
// RED: what would move a ?tile=voice landing.
assert.deepEqual(verdicts(`useEffect(() => { ref.current?.focus(); }, []);`), ["focus:RED"], "a focus in a mount effect is RED");
assert.deepEqual(verdicts(`useLayoutEffect(() => { el.focus({ preventScroll: true }); }, [x]);`), ["focus:RED"], "any focus outside a handler is RED");
assert.deepEqual(verdicts(`useEffect(() => { card?.scrollIntoView({ block: "start" }); }, [selected]);`), ["scrollIntoView:RED"], "a scrollIntoView on mount is RED");
assert.deepEqual(verdicts(`return <input autoFocus value={v} />;`), ["autoFocus:RED"], "autoFocus is RED");
assert.deepEqual(verdicts(`function f() { window.scrollTo({ top: 0 }); }`), ["scrollTo:RED"], "a window scroll is RED");
assert.deepEqual(verdicts(`useEffect(() => { if (el) el.scrollTop = el.scrollHeight; }, [n]);`), ["scrollTop=:RED"], "an unguarded scrollTop is RED");
const focusInRender = `function Cards() {\n  const ref = useRef(null);\n  ref.current?.focus();\n  return <div onKeyDown={keys} />;\n}`;
assert.deepEqual(verdicts(focusInRender), ["focus:RED"], "a focus in render (beside a handler attribute) is RED");
// ok: inside a user event handler.
const keyHandler = `function keys(ids) {\n  return (e: KeyboardEvent<HTMLElement>) => {\n    e.preventDefault();\n    const group = e.currentTarget;\n    requestAnimationFrame(() => group.querySelector<HTMLElement>(\`[role="radio"][data-id="\${CSS.escape(t)}"]\`)?.focus());\n  };\n}`;
assert.deepEqual(verdicts(keyHandler), ["focus:ok"], "a focus in a key handler (next frame) is allowed");
assert.deepEqual(verdicts(`<button onClick={() => el.scrollIntoView()} />`), ["scrollIntoView:ok"], "an inline click handler is allowed");
assert.deepEqual(verdicts(`<button onClick={(e) => { e.stopPropagation(); input.focus(); }} />`), ["focus:ok"], "a block click handler is allowed");
assert.deepEqual(verdicts(`useEffect(() => { const grew = transcriptFollows(shown.current, count); if (grew && el) el.scrollTop = el.scrollHeight; }, [count]);`), ["scrollTop=:ok"], "the guarded transcript scroll is allowed");
// Q2: the first control in error, behind isNewRefusal() → ok; the same effect without the test → RED.
assert.deepEqual(
  verdicts(`useEffect(() => { if (!isNewRefusal(prev, ids)) return; const f = requestAnimationFrame(() => first(root)?.focus()); }, [ids]);`),
  ["focus:ok"],
  "a focus behind isNewRefusal() is allowed",
);
assert.deepEqual(verdicts(`useEffect(() => { const f = requestAnimationFrame(() => first(root)?.focus()); }, [ids]);`), ["focus:RED"], "the same focus without isNewRefusal() is RED");
assert.deepEqual(verdicts(`useEffect(() => { if (!isNewRefusal(prev, ids)) return; }, [ids]);\nuseEffect(() => { el.focus(); }, []);`), ["focus:RED"], "isNewRefusal() in ANOTHER block does not allow it");
// Comments never count.
assert.deepEqual(verdicts(`// el.focus() on mount would scroll\n/* scrollIntoView() */ const a = 1;`), [], "comments are not call sites");

// ── 3. The module's real sources ──
const ROOTS = ["components/voice-module", "components/voice-module-adapters"];
const scan = scanSources(ROOTS, { ext: /\.tsx?$/ });
assertScanRead(scan, "voice-module scroll-writer scan", {
  minFiles: 10,
  minPerRoot: 2,
  sentinels: ["components/voice-module/VoiceCards.tsx", "components/voice-module/radio-keys.ts", "components/voice-module/TestCard.tsx"],
});
const sites = scan.files.flatMap((f) => scrollWriterSites(scan.text.get(f)!).map((s) => ({ file: f, ...s })));
// The sensor saw the module's known writers: the cards' and the radio groups' focus-follows-key, the transcript box.
const seen = (file: string, kind: WriterKind) => sites.some((s) => s.file === file && s.kind === kind);
assert.ok(seen("components/voice-module/VoiceCards.tsx", "focus"), "sensor: VoiceCards' roving focus was found");
assert.ok(seen("components/voice-module/radio-keys.ts", "focus"), "sensor: radio-keys' focus was found");
assert.ok(seen("components/voice-module/TestCard.tsx", "scrollTop="), "sensor: the transcript box's scrollTop was found");
assert.ok(seen("components/voice-module/VoiceModule.tsx", "focus"), "sensor: the refusal's focus (Q2) was found");
const red = sites.filter((s) => !s.allowed).map((s) => `${s.file}:${s.line} ${s.kind}: ${s.why}`);
assert.deepEqual(red, [], `the voice module moves the page / focus outside a user event:\n${red.join("\n")}`);

console.log(`voice-module scroll writers: ${scan.files.length} files read, ${sites.length} site(s), all inside a user event handler or behind transcriptFollows() / isNewRefusal(); classifier proven on 15 planted sources`);
