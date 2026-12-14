// J2: the vox motion layer (components/vox/motion).
//   1. pure timelines, built from data (the contract's limits, the hooks,
//      the motion tokens), never from wall time;
//   2. the engine on the REAL server markup of "/" and "/fonctionnement"
//      (a mini DOM, scripts/tests/lib/vox-mini-dom.ts):
//        - reduced motion → zero animations, zero observers, nothing drawn;
//          a live switch to reduce cancels everything;
//        - on screen at start → final frame kept (no entry animation);
//          below the fold → the start state only once about to enter;
//        - loops paused off-screen and while document.hidden;
//        - stop() cancels every animation, puts back the meeting's speaker,
//          removes every listener;
//        - every keyframe is transform / opacity only;
//        - the canvas: one, drawn deterministically;
//   3. the server HTML is the final frame: VoxMotion renders nothing on the
//      server, and no start state (opacity / transform) is in the markup;
//   4. source rules: no layout property in a keyframe, element.animate only
//      through vxAnimate, no style writes, one canvas, no animation library,
//      no eval / worker / blob, no size literal, tokens defined;
//   5. mutation proofs for each rule.
// Mock data only, no DB. Run with:  npx tsx scripts/tests/vox-motion.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import HowPage from "../../app/vox-site/[locale]/fonctionnement/page";
import VoxRootLayout from "../../app/vox-site/[locale]/layout";
import HomePage from "../../app/vox-site/[locale]/page";
import { VOX_CONTRACT, VOX_LIMITS, voxRequestExample } from "../../components/vox/contract-facts";
import { VOX_MESSAGES } from "../../components/vox/i18n";
import { startVoxMotion, type MotionWindow } from "../../components/vox/motion/engine";
import { PhoneScene } from "../../components/vox/PhoneScene";
import { HowSection, MeetingSection } from "../../components/vox/sections";
import {
  barMotion,
  cursorAt,
  cursorFrames,
  DRAW_X,
  DRAW_Y,
  FADE_IN,
  frameOffenders,
  holdFrames,
  limitPlan,
  MOTION_TOKENS,
  parseMs,
  pathPlan,
  pulseFrames,
  pulseShare,
  railProgress,
  readMotionTokens,
  revealPlan,
  riseFrames,
  scrollProgress,
  tickFrames,
  turnOrder,
  typingPlan,
  vxAnimate,
  waveAmp,
  waveColumns,
  waveFrame,
  wavePitch,
} from "../../components/vox/motion/plan";
import { VoxMotion } from "../../components/vox/motion/VoxMotion";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { voxSources } from "./lib/vox-import-guard";
import { FakeIO, fakeWindow, MiniDom, type FakeAnimation } from "./lib/vox-mini-dom";
import { tokenBlock } from "./lib/vox-source-rules";
import { setRequestHeaders } from "./lib/site-render-harness";

const ROOT = path.resolve(__dirname, "..", "..");
const css = readFileSync(path.join(ROOT, "app/vox-site/vox.css"), "utf8");
const TOKENS = tokenBlock(css, ":root");
const params = (locale: string) => Promise.resolve({ locale });
type Page = (p: { params: Promise<{ locale: string }> }) => Promise<unknown>;
const renderPage = async (page: Page, locale: string) =>
  renderToStaticMarkup((await VoxRootLayout({ children: (await page({ params: params(locale) })) as ReactElement, params: params(locale) })) as ReactElement);
const rel = (f: string) => path.relative(ROOT, f);

// ── Source rules (pure over (file, source), mutation-tested below) ──────────
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'\\])\/\/.*$/gm, "$1");
const LAYOUT_KEY = /\b(width|height|top|left|right|bottom|margin\w*|padding\w*|inset\w*|fontSize|lineHeight|letterSpacing|flex\w*|grid\w*|display|position|clipPath|border\w*)\s*:/;
/** In the motion sources: keyframe-ish object keys that are layout properties. */
export function layoutKeyOffenders(files: readonly { file: string; src: string }[]): string[] {
  const out: string[] = [];
  for (const { file, src } of files) {
    strip(src)
      .split("\n")
      .forEach((line, i) => {
        if (LAYOUT_KEY.test(line)) out.push(`${file}:${i + 1}: ${line.trim()}`);
      });
  }
  return out;
}
/** Motion sources: element.animate only inside vxAnimate (plan.ts), no style writes. */
export function directAnimateOffenders(files: readonly { file: string; src: string }[]): string[] {
  const out: string[] = [];
  for (const { file, src } of files) {
    const code = strip(src);
    const calls = [...code.matchAll(/\.animate\(/g)].length;
    const allowed = /motion\/plan\.ts$/.test(file) ? 1 : 0;
    if (calls > allowed) out.push(`${file}: element.animate outside vxAnimate`);
    if (/\.style\b|setProperty\(|\.className\s*=|classList\./.test(code)) out.push(`${file}: writes style`);
    if (/\d(?:px|em|rem|vh|vw)\b|#[0-9a-f]{3,8}\b|rgba?\(/i.test(code)) out.push(`${file}: size or colour literal`);
  }
  return out;
}
const LIBS = /(?:from\s*|import\s*\(?\s*|require\s*\(\s*)["'](?:motion(?:\/[^"']*)?|framer-motion|gsap|animejs|anime\.js|@react-spring\/[^"']+|react-spring|lottie-web|lottie-react|popmotion|velocity-animate)["']/;
/** No animation library anywhere in the vox tree. */
export function libraryOffenders(files: readonly { file: string; src: string }[]): string[] {
  return files.filter((f) => LIBS.test(f.src)).map((f) => f.file);
}
/** Canvas count over the vox TSX, and no canvas / worker / eval made at runtime. */
export function canvasCount(files: readonly { file: string; src: string }[]): number {
  return files.filter((f) => /\.tsx$/.test(f.file)).reduce((n, f) => n + (strip(f.src).match(/<canvas\b/g) ?? []).length, 0);
}
export function runtimeOffenders(files: readonly { file: string; src: string }[]): string[] {
  const out: string[] = [];
  for (const { file, src } of files) {
    const code = strip(src);
    if (/createElement\(\s*["']canvas["']|OffscreenCanvas|new Worker\b|new SharedWorker\b|\beval\(|new Function\(|URL\.createObjectURL|\bblob:/.test(code)) out.push(file);
  }
  return out;
}

const T = readMotionTokens((n) => TOKENS[n] ?? "")!;

async function main() {
  // ── 1. Tokens and pure timelines ──────────────────────────────────────────
  assert.ok(T, "every --vx-motion-* token is defined in :root");
  for (const name of Object.values(MOTION_TOKENS)) assert.ok(TOKENS[name], `${name} defined`);
  assert.equal(parseMs("560ms"), 560);
  assert.equal(parseMs("0.5s"), 500);
  assert.equal(parseMs("fast"), null);
  // The production CSS is minified (seen in the browser): ".56s", "3.2s", ".07s" must read as the tokens.
  assert.equal(parseMs(".56s"), 560);
  assert.equal(parseMs("3.2s"), 3200);
  assert.equal(parseMs(".07s"), 70);
  assert.equal(parseMs("."), null);
  const minified = (n: string) => {
    const v = TOKENS[n] ?? "";
    const ms = /^\d+ms$/.test(v) ? Number(v.slice(0, -2)) : null;
    return ms !== null && ms % 10 === 0 && ms >= 100 ? `${String(ms / 1000).replace(/^0\./, ".")}s` : v.replace(/(^|[ (,])0\./g, "$1.");
  };
  const fromMin = readMotionTokens(minified);
  assert.ok(fromMin, "the minified stylesheet still gives motion");
  for (const k of ["reveal", "stagger", "draw", "step", "rest", "sweep", "turn", "bar", "type"] as const) assert.equal(fromMin![k], T[k], `${k} read the same once minified`);
  assert.equal(readMotionTokens((n) => (n === MOTION_TOKENS.sweep ? "" : (TOKENS[n] ?? ""))), null, "a missing token = no motion");
  assert.equal(readMotionTokens((n) => (n === MOTION_TOKENS.reveal ? "0ms" : (TOKENS[n] ?? ""))), null, "a zero duration = no motion");

  assert.deepEqual(revealPlan(3, { reveal: 500, stagger: 100 }), [
    { index: 0, delay: 0, duration: 500 },
    { index: 1, delay: 100, duration: 500 },
    { index: 2, delay: 200, duration: 500 },
  ]);
  assert.deepEqual(riseFrames("0.5em"), [{ opacity: 0, transform: "translateY(0.5em)" }, { opacity: 1, transform: "translateY(0)" }]);

  // the contract request types itself: the signature header LAST, after the body
  const req = voxRequestExample("fr", VOX_MESSAGES.fr.Vox.contract.example).split("\n");
  const typing = typingPlan(req, VOX_CONTRACT.header, T);
  const sigIndex = req.findIndex((l) => l.startsWith(`${VOX_CONTRACT.header}:`));
  assert.ok(sigIndex > 0, "the request has the signature header");
  assert.equal(typing.length, req.length, "every line typed once");
  assert.deepEqual(new Set(typing.map((s) => s.index)).size, req.length);
  assert.equal(typing[typing.length - 1].index, sigIndex, "signature last");
  assert.ok(typing[typing.length - 1].delay > Math.max(...typing.slice(0, -1).map((s) => s.delay)) + T.type, "after one more beat");
  assert.deepEqual(typing.slice(0, -1).map((s) => s.index), req.map((_, i) => i).filter((i) => i !== sigIndex), "body in order");
  // no header line → plain order
  assert.deepEqual(typingPlan(["a", "b"], "X-Sig", T).map((s) => s.index), [0, 1]);

  // the signal path: contiguous windows, one shared cycle
  const p6 = pathPlan(6, { step: 1000, rest: 2000 });
  assert.equal(p6.cycle, 8000);
  assert.deepEqual(p6.windows[0], { start: 0, end: 0.125 });
  for (let i = 1; i < 6; i++) assert.equal(p6.windows[i].start, p6.windows[i - 1].end, "windows follow each other");
  assert.equal(p6.windows[5].end, 0.75, "then the rest");
  for (const w of p6.windows) {
    for (const dir of [1, -1] as const) {
      const f = pulseFrames(w, dir);
      const offs = f.map((x) => x.offset!);
      assert.deepEqual([...offs].sort((a, b) => a - b), offs, "offsets in order");
      assert.equal(offs[0], 0);
      assert.equal(offs[offs.length - 1], 1);
      assert.equal(f[0].opacity === 0 || w.start === 0, true);
      assert.equal(f[f.length - 1].opacity, 0, "the pulse ends invisible (the server frame)");
      assert.ok(f.some((x) => x.transform === `translateX(${dir * 400}%)`), "travels the whole wire, in the page's direction");
    }
  }
  // The pulse's width is the CSS token: it leaves the wire fully, whatever its share (VP note: longer, thicker pulse).
  assert.equal(pulseShare(TOKENS["--vx-pulse-w"]), 0.4, "--vx-pulse-w = 40%");
  assert.equal(pulseShare(".4%"), 0.004);
  for (const bad of ["", "0%", "140%", "40px", "auto"]) assert.equal(pulseShare(bad), null, `unusable pulse width: ${bad}`);
  assert.ok(pulseFrames(p6.windows[0], 1, 0.4).some((x) => x.transform === "translateX(250%)"), "a 40% pulse travels to 250% of itself");
  assert.ok(pulseFrames(p6.windows[0], -1, 0.4).some((x) => x.transform === "translateX(-250%)"));
  // its look: a soft tail to a bright head, thicker than the rule, all tokens; the head follows the direction
  assert.match(css, /\.vx-path__pulse \{[^}]*background: var\(--vx-pulse-tail\);/);
  assert.match(css, /\.vx-path__wire \{[^}]*height: var\(--vx-pulse-h\);/);
  assert.match(TOKENS["--vx-pulse-tail"], /^linear-gradient\(to right, transparent, var\(--vx-signal\)/);
  assert.match(tokenBlock(css, ":root:dir(rtl)")["--vx-pulse-tail"], /^linear-gradient\(to left, transparent, var\(--vx-signal\)/);
  assert.ok(parseFloat(TOKENS["--vx-pulse-h"]) > parseFloat(TOKENS["--vx-border-heavy-w"]), "thicker than the heavy rule");
  const tick = tickFrames(0.5, 0.1, "scaleY");
  assert.deepEqual(tick.map((x) => x.offset), [0, 0.4, 0.5, 0.6, 1]);
  assert.equal(tick[2].transform, "scaleY(1.3)");
  assert.equal(tick[0].transform, "scaleY(1)");

  // the limits: offsets are the contract's limits, scaled into the sweep
  const marks = [
    { kind: "hold", at: VOX_LIMITS.holdSeconds },
    { kind: "voice", at: VOX_LIMITS.voiceSeconds },
    { kind: "lead", at: VOX_LIMITS.leadSeconds },
  ];
  const lp = limitPlan(marks, { sweep: 3000, rest: 1000 });
  assert.equal(lp.cycle, 4000);
  assert.equal(lp.sweepEnd, 0.75);
  assert.deepEqual(lp.hits.map((h) => h.kind), ["hold", "voice", "lead"]);
  assert.deepEqual(lp.hits.map((h) => Math.round(h.offset * 1e6) / 1e6), [0.45, 0.6, 0.75], "1.5 / 2 / 2.5 of 2.5, × the sweep share");
  assert.deepEqual(limitPlan([{ kind: "start", at: 0 }, ...marks], { sweep: 1, rest: 1 }).hits[0].offset, 0, "the POST is hit at 0");
  const cf = cursorFrames(lp.sweepEnd);
  assert.equal(cf[0].transform, "translateX(0%)");
  assert.equal(cf[1].offset, 0.75);
  assert.equal(cf[1].transform, "translateX(100%)");
  assert.equal(cf[cf.length - 1].opacity, 0, "the cursor ends invisible (the server frame)");
  assert.equal(cursorAt(0, 4000, 0.75), 0);
  assert.equal(cursorAt(1500, 4000, 0.75), 0.5);
  assert.equal(cursorAt(3500, 4000, 0.75), 1, "parked at the last limit during the rest");
  assert.equal(cursorAt(5500, 4000, 0.75), 0.5, "loops");
  assert.deepEqual(holdFrames(0.45, 0.4).map((f) => f.opacity), [0.4, 0.4, 1, 1]);

  // the meeting's turns, the bars, the waveform: deterministic
  assert.deepEqual(turnOrder(["you", "sales", "support", "finance"], "support"), ["finance", "you", "sales", "support"]);
  assert.deepEqual(turnOrder(["a", "b"], "z"), ["b", "a"], "unknown speaker → from the first");
  for (let i = 0; i < 20; i++) {
    const m = barMotion(3, i);
    assert.deepEqual(m, barMotion(3, i), "same seed, same bar");
    assert.ok(m.low > 0 && m.low < m.high && m.high <= 1 && m.phase >= 0 && m.phase < 1);
    const a = waveAmp(3, i, 7);
    assert.equal(a, waveAmp(3, i, 7));
    assert.ok(a > 0 && a <= 1);
  }
  assert.notDeepEqual([0, 1, 2, 3].map((k) => waveAmp(3, k, 0)), [0, 1, 2, 3].map((k) => waveAmp(3, k, 1)), "the wave moves frame to frame");
  assert.deepEqual(waveColumns(10, 22, 4), [10, 14, 18]);
  assert.equal(waveFrame(699, 70), 9);
  assert.deepEqual(wavePitch(TOKENS["--vx-bar-w"], TOKENS["--vx-border-hair-w"]), { bar: 3, pitch: 4 }, "bar geometry = the size tokens");
  assert.deepEqual(wavePitch("", "1px"), { bar: 0, pitch: 0 });

  // scroll-linked
  assert.equal(scrollProgress(0, 3000, 1000), 0);
  assert.equal(scrollProgress(1000, 3000, 1000), 0.5);
  assert.equal(scrollProgress(9999, 3000, 1000), 1);
  assert.equal(scrollProgress(10, 900, 1000), 0, "a page shorter than the viewport");
  assert.equal(railProgress(900, 600, 900), 0, "below the reading line");
  assert.equal(railProgress(0, 600, 900), 1);
  assert.equal(railProgress(300, 600, 900), 0.5);

  // every frame list the plans build is transform / opacity only
  const allFrames = [
    riseFrames(T.rise), DRAW_X, DRAW_Y, FADE_IN, tickFrames(0.3, 0.05), tickFrames(0.3, 0.05, "scaleY"), cursorFrames(0.7), holdFrames(0.4, 0.5),
    ...p6.windows.map((w) => pulseFrames(w, 1)),
  ];
  for (const f of allFrames) assert.deepEqual(frameOffenders(f), [], "transform / opacity only");
  console.log("  ✓ pure timelines (tokens, reveals, typing, path, limits, turns, bars, wave, scroll)");

  // ── 2. The engine on the real server markup ───────────────────────────────
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  const homeHtml = await renderPage(HomePage as Page, "fr");
  const howHtml = await renderPage(HowPage as Page, "fr");
  // Direction C (14/12) moved J1's phone scene, meeting and steps off the
  // landing (they stay in the code: the skin slot's swap back). The engine
  // still drives them, so the on-screen / below-the-fold checks run on the
  // landing WITH those J1 blocks put back into its <main> (the server markup
  // of each, as the old landing rendered them). The new home's own loops:
  // scripts/tests/vox-home-c.test.ts.
  const j1Blocks = renderToStaticMarkup(
    createElement(
      "div",
      null,
      createElement(PhoneScene, { locale: "fr", fig: 1 }),
      createElement(MeetingSection, { locale: "fr", n: 7 }),
      createElement(HowSection, { locale: "fr", n: 8 }),
    ),
  );
  const j1Html = homeHtml.replace("</main>", `${j1Blocks}</main>`);
  const body = (html: string) => html.slice(html.indexOf("<body"), html.indexOf("</body>") + 7);
  type Env = ReturnType<typeof fakeWindow>;
  const session = (html: string, reduced: boolean, layout?: (dom: MiniDom) => void) => {
    const dom = new MiniDom(body(html));
    layout?.(dom);
    const env: Env = fakeWindow(dom, { reduced, tokens: TOKENS });
    const stop = startVoxMotion(env.win as unknown as MotionWindow);
    return { dom, env, stop };
  };
  const isLoop = (a: FakeAnimation) => a.call.options.iterations === Infinity;
  const allKeyframesOk = (anims: readonly FakeAnimation[]) => anims.every((a) => frameOffenders(a.call.frames).length === 0);

  // reduced motion: NOTHING
  for (const html of [homeHtml, howHtml]) {
    const { dom, env, stop } = session(html, true);
    assert.equal(dom.animations.length, 0, "reduced motion: zero animations");
    assert.equal(FakeIO.all.length, 0, "reduced motion: zero observers");
    assert.equal(env.pendingFrames(), 0, "reduced motion: no frame requested");
    assert.ok(dom.all("canvas").every((c) => c.ctx === null), "reduced motion: the canvas is never touched");
    stop();
    assert.equal(env.listenerCount(), 0, "stop() removes the media listener");
  }
  console.log("  ✓ reduced motion → zero animations, zero observers, canvas untouched");

  // the landing, everything on screen at start: final frame kept, loops paused until seen
  {
    const { dom, env, stop } = session(j1Html, false);
    assert.ok(dom.animations.length > 0, "motion allowed: the loops are built");
    assert.ok(dom.animations.every(isLoop), "on screen at start: no entry animation (the server frame stays)");
    assert.ok(allKeyframesOk(dom.animations), "every keyframe: transform / opacity only");
    assert.ok(dom.animations.every((a) => a.playState === "paused"), "paused until the observer sees them");
    assert.equal(FakeIO.all[2].targets.size, 0, "on screen at start: no entry is even armed (no start state can ever apply)");
    const loopIO = FakeIO.all[0];
    const meeting = dom.all('[data-vx-scene="meeting"]')[0];
    const path_ = dom.all("[data-vx-path]")[0];
    assert.ok(loopIO.targets.has(meeting) && loopIO.targets.has(path_), "the meeting and the path are watched");
    const inPath = (a: FakeAnimation) => !!a.call.el.closest("[data-vx-path]");
    loopIO.fire([path_], true);
    assert.ok(dom.animations.filter(inPath).every((a) => a.playState === "running"), "on screen → plays");
    assert.equal(dom.animations.filter(inPath).length, 12, "six pulses + six number ticks");
    loopIO.fire([path_], false);
    assert.ok(dom.animations.filter(inPath).every((a) => a.playState === "paused"), "off screen → paused");
    loopIO.fire([path_], true);
    env.setHidden(true);
    assert.ok(dom.animations.filter((a) => !a.cancelled).every((a) => a.playState === "paused"), "document.hidden → everything paused");
    env.setHidden(false);
    assert.ok(dom.animations.filter(inPath).every((a) => a.playState === "running"), "visible again → the seen ones play");
    // the only bars that move are the speakers': the live contact, the hands-free agent, the meeting's speaker
    const barOwners = new Set(dom.animations.filter((a) => a.call.el.parentElement?.hasAttribute("data-vx-bars")).map((a) => a.call.el.parentElement!));
    const live = dom.all("[data-vx-bars]").filter((b) => b.closest("[data-vx-state]")?.getAttribute("data-vx-state") === "live");
    assert.equal(live.length, 1);
    assert.ok(barOwners.has(live[0]), "the live contact's bars");
    for (const idle of dom.all('[data-vx-state="idle"]')) assert.equal(idle.querySelectorAll("[data-vx-bars]").filter((b) => barOwners.has(b)).length, 0);
    const meetBars = [...barOwners].filter((b) => b.closest("[data-vx-speaker]"));
    assert.equal(meetBars.length, 1, "one speaking tile at a time");
    assert.ok(meetBars[0].closest("[data-vx-speaker]")!.hasAttribute("data-vx-on"));
    // turn taking: the timer passes the turn on; stop() puts the render back
    loopIO.fire([meeting], true);
    await new Promise((r) => setTimeout(r, T.turn + 30));
    const on = () => dom.all("[data-vx-speaker][data-vx-on]").map((e) => e.dataset.vxSpeaker);
    assert.deepEqual(on(), ["finance"], "the next agent speaks");
    assert.deepEqual(dom.all("[data-vx-turn][data-vx-on]").map((e) => e.dataset.vxTurn), ["finance"], "its transcript line too");
    loopIO.fire([meeting], false);
    await new Promise((r) => setTimeout(r, T.turn + 30));
    assert.deepEqual(on(), ["finance"], "off screen: the turns stop");
    // scroll progress: the rule is client-only (not in this server markup)
    assert.equal(dom.all("[data-vx-progress]").length, 0);
    stop();
    assert.ok(dom.animations.every((a) => a.cancelled), "stop(): every animation cancelled");
    assert.deepEqual(on(), ["support"], "stop(): the server render's speaker is back");
    assert.deepEqual(dom.all("[data-vx-turn][data-vx-on]").map((e) => e.dataset.vxTurn), ["support"]);
    assert.ok(FakeIO.all.every((io) => io.disconnected), "stop(): observers disconnected");
    assert.equal(env.listenerCount(), 0, "stop(): no listener left");
  }
  console.log("  ✓ landing on screen: final frame kept, loops paused until seen, off-screen / hidden → paused, stop() restores");

  // below the fold: start state only when about to enter, then plays, then back to the CSS
  {
    const { dom, env, stop } = session(j1Html, false, (d) => d.all("*").forEach((e) => (e.rectTop = 5000)));
    const entries = () => dom.animations.filter((a) => !isLoop(a));
    assert.equal(entries().length, 0, "nothing applied while far below");
    const [, inView, near] = FakeIO.all;
    assert.equal(near.options.rootMargin, "0% 0% 25% 0%", "armed a little before the viewport");
    const h2s = dom.all("[data-vx-reveal]");
    assert.ok(h2s.length >= 4 && h2s.every((h) => near.targets.has(h)), "section headings armed");
    near.fire([h2s[0]], true);
    assert.equal(entries().length, 1);
    const a = entries()[0];
    assert.equal(a.playState, "paused", "start state held (fill backwards), not playing yet");
    assert.equal(a.call.options.fill, "backwards", "after the end: the CSS (= the server frame) again");
    assert.deepEqual(a.call.frames, riseFrames(TOKENS["--vx-motion-rise"]));
    inView.fire([h2s[0]], true);
    assert.equal(a.playState, "running", "enters → plays");
    env.setHidden(true);
    assert.equal(a.playState, "paused", "hidden → paused");
    env.setHidden(false);
    assert.equal(a.playState, "running");
    a.finish();
    await Promise.resolve();
    await Promise.resolve();
    assert.ok(a.cancelled, "finished → removed: back to the server render");
    // the hero's lines, the hairlines, the contacts, the steps' rail
    const lines = dom.all("[data-vx-line]");
    near.fire([lines[0].parentElement!], true);
    const lineAnims = entries().filter((x) => x.call.el.hasAttribute("data-vx-line"));
    assert.deepEqual(lineAnims.map((x) => x.call.options.delay), [0, T.stagger, 2 * T.stagger], "line by line");
    const hair = dom.all("[data-vx-hair]");
    assert.ok(hair.length >= 2);
    near.fire(hair, true);
    assert.ok(entries().filter((x) => x.call.options.pseudoElement === "::before").length >= 2, "figure rules draw themselves (::before)");
    const contacts = dom.all("[data-vx-contact]");
    near.fire([contacts[0].parentElement!], true);
    assert.equal(entries().filter((x) => x.call.el.hasAttribute("data-vx-contact")).length, 3, "the three contacts appear");
    const rail = dom.all("[data-vx-rail]")[0];
    near.fire([rail.parentElement!.parentElement!], true);
    const railAnim = dom.animations.find((x) => x.call.el === rail)!;
    assert.equal(railAnim.playState, "paused", "the rail follows the scroll, never plays");
    assert.equal(railAnim.currentTime, 0, "below the reading line: not drawn yet");
    assert.ok(allKeyframesOk(dom.animations));
    stop();
    assert.ok(dom.animations.every((x) => x.cancelled), "stop(): every entry cancelled too");
  }
  console.log("  ✓ below the fold: start state only when about to enter; plays in view; ends on the server frame");

  // /fonctionnement: the live limits, the ONE canvas, the typed request
  {
    const { dom, env, stop } = session(howHtml, false);
    const canvases = dom.all("canvas");
    assert.equal(canvases.length, 1, "one canvas on the page");
    assert.equal(canvases[0].getAttribute("aria-hidden") ?? canvases[0].parentElement!.closest("[aria-hidden]")?.getAttribute("aria-hidden"), "true", "aria-hidden");
    const rule = dom.all("[data-vx-limits]")[0];
    const ruleAnims = dom.animations.filter((a) => a.call.el.closest("[data-vx-limits]") === rule);
    assert.equal(ruleAnims.length, 5, "cursor + hold zone + three marks");
    assert.ok(ruleAnims.every((a) => a.call.options.duration === T.sweep + T.rest), "one shared cycle");
    const loopIO = FakeIO.all[0];
    loopIO.fire([rule], true);
    assert.ok(ruleAnims.every((a) => a.playState === "running"));
    // the canvas: drawn at the cursor's time, deterministically, in the token colour
    ruleAnims[0].currentTime = (T.sweep + T.rest) * 0.7;
    env.tick();
    const ctx = canvases[0].ctx!;
    const draw1 = ctx.calls.filter((c) => c.startsWith("fillRect"));
    assert.ok(draw1.length > 0, "the waveform is drawn");
    assert.ok(draw1.every((c) => c.endsWith(`|${TOKENS["--vx-on-signal"]})`)), `in the role token's colour: ${draw1[0]}`);
    assert.ok(ctx.calls.some((c) => c === "setTransform(2,0,0,2,0,0)"), "devicePixelRatio-aware");
    assert.equal(canvases[0].width, 800, "bitmap = box × dpr");
    ctx.calls = [];
    env.tick();
    assert.deepEqual(ctx.calls.filter((c) => c.startsWith("fillRect")), draw1, "same time → same picture (seeded)");
    const firstX = Number(draw1[0].slice(9).split(",")[0]);
    assert.ok(Math.abs(firstX - 0.6 * canvases[0].clientWidth) < 1, "drawn from the hold limit on");
    loopIO.fire([rule], false);
    assert.equal(env.pendingFrames(), 0, "off screen: no frame requested");
    // the request types itself, signature last
    const pre = dom.all("[data-vx-code]")[0];
    assert.equal(pre.getAttribute("data-vx-code"), VOX_CONTRACT.header);
    const preLines = pre.querySelectorAll("[data-vx-code-line]");
    assert.equal(preLines.map((l) => l.textContent).join(""), req.join("\n"), "same text as the sample, line by line");
    // the live switch to reduced motion cancels everything
    env.mq.set(true);
    assert.ok(dom.animations.every((a) => a.cancelled), "reduce, live → every animation cancelled");
    assert.ok(ctx.calls.some((c) => c.startsWith("clearRect")), "the canvas is cleared (transparent: the server frame)");
    const before = dom.animations.length;
    env.mq.set(false);
    assert.ok(dom.animations.length > before, "no-preference, live → the motion starts again");
    stop();
    assert.ok(dom.animations.every((a) => a.cancelled));
    assert.equal(env.listenerCount(), 0);
  }
  console.log("  ✓ /fonctionnement: live limits on one cycle, ONE canvas (dpr, token colour, seeded, paused off-screen), typed request; live reduce cancels");

  // ── 3. The server HTML is the final frame ─────────────────────────────────
  assert.equal(renderToStaticMarkup(createElement(VoxMotion)), "", "VoxMotion renders nothing on the server");
  for (const html of [homeHtml, howHtml]) {
    const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
    assert.doesNotMatch(main, /style="[^"]*(?:opacity|transform|visibility|clip-path)/, "no start state in the server markup");
    assert.doesNotMatch(html, /data-vx-progress|vx-progress/, "the progress rule is client-only");
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>[^<]+<\/script>/i, "no inline script of our own");
  }
  assert.equal((homeHtml.match(/<canvas/g) ?? []).length, 0, "no canvas on the landing");
  assert.equal((howHtml.match(/<canvas/g) ?? []).length, 1);
  // the hooks the engine reads are in the static markup
  for (const hook of ["data-vx-line", "data-vx-reveal", "data-vx-hair", "data-vx-path", "data-vx-pulse", "data-vx-cards", "data-vx-card", "data-vx-convo", "data-vx-bubble", "data-vx-dot"]) {
    assert.ok(homeHtml.includes(`${hook}=`), `landing: ${hook}`);
  }
  for (const hook of ["data-vx-contact", "data-vx-speaker", "data-vx-turn", "data-vx-rail"]) assert.ok(j1Blocks.includes(`${hook}=`), `J1 blocks: ${hook}`);
  for (const hook of ["data-vx-limits", "data-vx-cursor", "data-vx-wave", "data-vx-code", "data-vx-code-line"]) assert.ok(howHtml.includes(`${hook}=`), `how: ${hook}`);
  // CLS: every moving piece is laid over a box the CSS reserves
  for (const sel of [".vx-rule__wave", ".vx-rule__cur", ".vx-path__wire", ".vx-path__pulse", ".vx-steps__rail", ".vx-progress"]) {
    assert.match(css, new RegExp(`\\${sel} \\{[^}]*position: (?:absolute|fixed);`), `${sel} is out of the flow`);
  }
  assert.match(css, /\.vx-fig::before \{[^}]*position: absolute;/);
  assert.match(css, /\.vx-fig \{[^}]*border-block-start: var\(--vx-border-heavy-w\) solid transparent;/, "the figure keeps its border box");
  assert.match(css, /\.vx-path__pulse \{[^}]*opacity: 0;/, "pulse invisible at rest");
  assert.match(css, /\.vx-rule__cur \{[^}]*opacity: 0;/, "cursor invisible at rest");
  console.log("  ✓ the server HTML is the final frame (nothing from VoxMotion, no start state, no inline script, hooks present, sizes reserved)");

  // ── 4. Source rules ───────────────────────────────────────────────────────
  const sources = voxSources(ROOT);
  const motion = sources.filter((s) => /components\/vox\/motion\//.test(s.file));
  assert.equal(motion.length, 3, "plan.ts, engine.ts, VoxMotion.tsx");
  assert.deepEqual(layoutKeyOffenders(motion), [], "no layout property in the motion code");
  assert.deepEqual(directAnimateOffenders(motion), [], "animate only through vxAnimate; no style writes; no literal");
  assert.deepEqual(libraryOffenders(sources), [], "no animation library in the vox tree");
  assert.equal(canvasCount(sources), 1, "one canvas in the vox tree (LimitRule)");
  assert.deepEqual(runtimeOffenders(sources), [], "no runtime canvas / worker / eval / blob");
  const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as { dependencies?: Record<string, string> };
  for (const s of motion) {
    for (const m of s.src.matchAll(/from\s+["']([^"'.@][^"']*)["']/g)) assert.equal(m[1], "react", `${rel(s.file)} imports only react (got ${m[1]})`);
  }
  assert.ok(pkg.dependencies, "package.json read");
  assert.match(readFileSync(path.join(ROOT, "components/vox/motion/VoxMotion.tsx"), "utf8"), /^"use client";/);
  assert.doesNotMatch(css, /@keyframes|animation:|transition:/, "no CSS animation: WAAPI only");
  // the engine never reaches the server-only contract module (node:crypto)
  for (const s of motion) assert.doesNotMatch(s.src, /contract-facts|client-agent|node:/, `${rel(s.file)} is client-safe`);
  console.log("  ✓ source rules: no layout keyframe, vxAnimate only, no style write, one canvas, no library, no eval/worker/blob");

  // ── 5. Mutation proofs ────────────────────────────────────────────────────
  for (const bad of [{ width: "10px" }, { height: 0 }, { top: "1px" }, { marginInlineStart: "2px" }, { left: 0 }, { clipPath: "inset(0)" }, { backgroundColor: "red" }]) {
    assert.equal(frameOffenders([{ opacity: 1 }, bad]).length, 1, `frame mutant caught: ${Object.keys(bad)[0]}`);
  }
  assert.deepEqual(frameOffenders([{ offset: 0, easing: "linear", composite: "replace", transform: "none", opacity: 0, strokeDashoffset: 3 }]), []);
  const fake = { calls: 0, animate() { this.calls++; return {} as Animation; } };
  assert.throws(() => vxAnimate(fake, [{ opacity: 0 }, { width: "1px" } as never], {}), /not a transform\/opacity keyframe: width/);
  assert.equal(fake.calls, 0, "refused before reaching element.animate");
  vxAnimate(fake, [{ opacity: 0 }, { opacity: 1 }], {});
  assert.equal(fake.calls, 1);
  const M = (src: string, file = "components/vox/motion/engine.ts") => [{ file, src }];
  assert.equal(layoutKeyOffenders(M(`vxAnimate(el, [{ height: "0" }], o)`)).length, 1);
  assert.equal(layoutKeyOffenders(M(`const o = { insetInlineStart: 3 }`)).length, 1);
  assert.deepEqual(layoutKeyOffenders(M(`new IO(cb, { rootMargin: "0px" })`)), [], "rootMargin is not a layout key");
  assert.equal(directAnimateOffenders(M(`el.animate([{opacity:0}], 1)`)).length, 1, "direct animate caught");
  assert.equal(directAnimateOffenders(M(`el.style.opacity = "0"`)).length, 1, "style write caught");
  assert.equal(directAnimateOffenders(M(`el.classList.add("x")`)).length, 1, "class write caught");
  assert.equal(directAnimateOffenders(M(`const d = "12px"`)).length, 1, "size literal caught");
  assert.equal(directAnimateOffenders(M(`ctx.fillStyle = "#ffd60a"`)).length, 1, "colour literal caught");
  assert.deepEqual(directAnimateOffenders(M(`return el.animate(frames, options);`, "components/vox/motion/plan.ts")), [], "plan.ts holds the one call");
  for (const lib of ["motion/react", "framer-motion", "gsap", "animejs", "@react-spring/web", "lottie-web"]) {
    assert.equal(libraryOffenders(M(`import { x } from "${lib}";`)).length, 1, `library mutant caught: ${lib}`);
  }
  assert.deepEqual(libraryOffenders(M(`import { motionAllowed } from "./motion-x";`)), []);
  assert.equal(canvasCount([...sources, { file: "components/vox/X.tsx", src: "<canvas />" }]), 2, "a second canvas is counted");
  for (const bad of [`document.createElement("canvas")`, `new Worker(url)`, `eval("1")`, `new Function("x")`, `URL.createObjectURL(b)`]) {
    assert.equal(runtimeOffenders(M(bad)).length, 1, `runtime mutant caught: ${bad}`);
  }
  // engine mutants: a missing token → no motion at all; no IntersectionObserver → no motion
  {
    const dom = new MiniDom(body(howHtml));
    const env = fakeWindow(dom, { reduced: false, tokens: { ...TOKENS, "--vx-motion-step": "" } });
    const stop = startVoxMotion(env.win as unknown as MotionWindow);
    assert.equal(dom.animations.length, 0, "missing token → nothing");
    stop();
    const dom2 = new MiniDom(body(howHtml));
    const env2 = fakeWindow(dom2, { reduced: false, tokens: TOKENS });
    const stop2 = startVoxMotion({ ...env2.win, IntersectionObserver: undefined } as unknown as MotionWindow);
    assert.equal(dom2.animations.length, 0, "no IntersectionObserver → nothing (the server frame)");
    stop2();
  }
  console.log("  ✓ mutation proofs");
  console.log("vox-motion: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
