// Direction C (Jonathan, 13/12): the vox kit's visual pass, PR 1 (tokens +
// Button / Panel / Field / choice rows / account nav / wizard markers / code).
//   1. the new motion is the engine's (components/vox/motion), never CSS:
//        - hover lifts (startVoxHover): transform only, --vx-motion-hover long,
//          --vx-lift-sm / --vx-lift-card high; touch, disabled, the ghost
//          button and a selected row never lift; pressing brings it back;
//          reduced motion → no listener, no animation; a live switch to reduce
//          cancels everything; stop() removes every listener;
//        - the drawn check (drawCheck): stroke-dashoffset 1 → 0 over
//          --vx-motion-draw; reduced motion → nothing; the glyph is drawn in
//          full at rest (CSS);
//   2. Field: the soft ring is :hover only; focus = the kit's existing ring
//      ALONE (the base :focus-visible rule, untouched); mutants caught;
//   3. buttons: the focus ring is set again over the new rest shadows.
// Source only + a mini DOM: no browser, no DB, no network. Mock data only.
// Run with:  npx tsx scripts/tests/vox-visual-c.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { Button } from "../../components/vox/Button";
import { DrawnCheck } from "../../components/vox/DrawnCheck";
import { drawCheck, startVoxHover, type HoverWindow } from "../../components/vox/motion/engine";
import { CHECK_DRAW, frameOffenders, LIFT_TOKENS, liftFrames, parseMs, readLiftTokens } from "../../components/vox/motion/plan";
import { VoxHover } from "../../components/vox/VoxHover";
import { fakeWindow, MiniDom, type FakeAnimation, type FakeEl } from "./lib/vox-mini-dom";
import { tokenBlock } from "./lib/vox-source-rules";

const ROOT = path.resolve(__dirname, "..", "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const css = read("app/vox-site/vox.css");
const TOKENS = tokenBlock(css, ":root");

async function main() {
  // ── 1. Tokens ───────────────────────────────────────────────────────────────
  {
    const hover = parseMs(TOKENS["--vx-motion-hover"] ?? "");
    assert.ok(hover !== null && hover >= 180 && hover <= 220, `hover lift 180–220 ms (got ${TOKENS["--vx-motion-hover"]})`);
    assert.equal(TOKENS["--vx-lift-sm"], "2px", "buttons and rows lift 2 px");
    assert.equal(TOKENS["--vx-lift-card"], "4px", "a card that is a link lifts 4 px");
    const lift = readLiftTokens((n) => TOKENS[n] ?? "");
    assert.deepEqual(lift, { hover, sm: "2px", card: "4px", ease: TOKENS["--vx-motion-ease"] });
    for (const k of Object.values(LIFT_TOKENS)) {
      assert.equal(readLiftTokens((n) => (n === k ? "" : (TOKENS[n] ?? ""))), null, `missing ${k} → no lift`);
    }
    assert.equal(readLiftTokens((n) => (n === LIFT_TOKENS.hover ? "0s" : (TOKENS[n] ?? ""))), null, "a zero duration → no lift");
    // the minified form the browser gets (".2s") still parses
    assert.equal(readLiftTokens((n) => (n === LIFT_TOKENS.hover ? ".2s" : (TOKENS[n] ?? "")))?.hover, 200);
    assert.deepEqual(frameOffenders(liftFrames("2px", "up")), [], "lift frames: transform only");
    assert.deepEqual(frameOffenders(liftFrames("2px", "down")), []);
    assert.deepEqual(frameOffenders(CHECK_DRAW), [], "check frames: stroke-dashoffset only");
    assert.deepEqual(liftFrames("2px", "up").at(-1), { transform: "translateY(calc(-1 * 2px))" });
    assert.deepEqual(liftFrames("2px", "down").at(-1), { transform: "translateY(0)" });
    console.log("  ✓ 1. lift / hover tokens pinned; a missing one drops the lifts only; frames transform / stroke-dashoffset only");
  }

  // ── 2. Hover lifts on a mini DOM ────────────────────────────────────────────
  const MARKUP =
    "<body><main>" +
    renderToStaticMarkup(h(Button, { variant: "primary" }, h("span", null, "Créer"))) +
    renderToStaticMarkup(h(Button, { variant: "ghost" }, "Plus tard")) +
    renderToStaticMarkup(h(Button, { variant: "secondary", disabled: true }, "Indisponible")) +
    '<ul class="vx-agents"><li class="vx-agent" data-agent="a1"><div class="vx-agent__head"><h3><a class="vx-agent__link" href="#">Agent exemple</a></h3></div>' +
    renderToStaticMarkup(h(Button, { variant: "secondary", size: "sm" }, "Écouter")) +
    "</li></ul>" +
    '<div class="vx-voices"><div class="vx-voices__row" data-voice="1"><label class="vx-voices__choice"><input type="radio" name="v"/>Voix 1</label></div>' +
    '<div class="vx-voices__row" data-voice="2"><label class="vx-voices__choice"><input type="radio" name="v"/>Voix 2</label></div></div>' +
    "</main></body>";

  type Env = ReturnType<typeof fakeWindow>;
  const hoverSession = (reduced: boolean, tokens: Record<string, string> = TOKENS) => {
    const dom = new MiniDom(MARKUP);
    const env: Env = fakeWindow(dom, { reduced, tokens });
    const stop = startVoxHover(env.win as unknown as HoverWindow);
    const q = (sel: string) => dom.all(sel)[0] as FakeEl;
    const ev = (target: FakeEl, extra: Record<string, unknown> = {}) => ({ target, relatedTarget: null, pointerType: "mouse", ...extra });
    return { dom, env, stop, q, ev };
  };
  const live = (anims: readonly FakeAnimation[]) => anims.filter((a) => !a.cancelled);

  {
    // reduced motion: NOTHING (no listener, so no event can start a lift)
    const { dom, env, stop, q, ev } = hoverSession(true);
    assert.equal(env.docListenerCount("pointerover"), 0, "reduced motion: no hover listener");
    env.fire("pointerover", ev(q('[class~="vx-btn--primary"]')));
    assert.equal(dom.animations.length, 0, "reduced motion: zero animations");
    stop();
    assert.equal(env.listenerCount(), 0, "stop() removes the media listener");
    console.log("  ✓ 2a. reduced motion → no hover listener, no lift");
  }
  {
    const { dom, env, stop, q, ev } = hoverSession(false);
    const hover = parseMs(TOKENS["--vx-motion-hover"])!;
    const primary = q('[class~="vx-btn--primary"]');
    const label = primary.children[0];
    // over a child of the button: the BUTTON lifts, by --vx-lift-sm
    env.fire("pointerover", ev(label));
    assert.equal(dom.animations.length, 1, "one lift");
    const lift = dom.animations[0];
    assert.equal(lift.call.el, primary, "the button itself lifts");
    assert.deepEqual(lift.call.frames, liftFrames("2px", "up"));
    assert.equal(lift.call.options.duration, hover, "--vx-motion-hover long");
    assert.equal(lift.call.options.easing, TOKENS["--vx-motion-ease"]);
    assert.equal(lift.call.options.fill, "forwards", "it holds while hovered");
    assert.notEqual(lift.call.options.iterations, Infinity, "a lift is not a loop");
    env.fire("pointerover", ev(primary));
    assert.equal(dom.animations.length, 1, "already up: no second lift");
    // leaving for a child of its own: stays up
    env.fire("pointerout", ev(primary, { relatedTarget: label }));
    assert.equal(live(dom.animations).length, 1, "moving inside: still up");
    // leaving it: the lift is cancelled and a return runs, then hands back to the CSS
    env.fire("pointerout", ev(label, { relatedTarget: q("main") }));
    assert.ok(lift.cancelled, "the lift is cancelled");
    const back = dom.animations[1];
    assert.deepEqual(back.call.frames, liftFrames("2px", "down"), "it returns");
    assert.equal(back.call.options.duration, hover);
    back.finish();
    await Promise.resolve();
    await Promise.resolve();
    assert.ok(back.cancelled, "the return ends on the CSS (no fill left)");
    // pressing brings it back down (active returns)
    env.fire("pointerover", ev(primary));
    env.fire("pointerdown", ev(primary));
    assert.ok(dom.animations[2].cancelled && dom.animations[3].call.frames.at(-1)?.transform === "translateY(0)", "active returns");
    const n = dom.animations.length;
    // touch never lifts; the ghost button (a text link) and a disabled button never lift
    env.fire("pointerover", ev(primary, { pointerType: "touch" }));
    env.fire("pointerover", ev(q('[class~="vx-btn--ghost"]')));
    env.fire("pointerover", ev(q("[disabled]")));
    assert.equal(dom.animations.length, n, "touch, ghost, disabled: no lift");
    // a button inside a card lifts alone; the card (a link) lifts by --vx-lift-card
    const card = q('[class~="vx-agent"]');
    const inner = dom.all('[class~="vx-btn--secondary"]').find((b) => card.contains(b))!;
    env.fire("pointerover", ev(inner));
    assert.equal(dom.animations.at(-1)!.call.el, inner, "the inner button lifts, not its card");
    env.fire("pointerover", ev(q('[class~="vx-agent__link"]')));
    const cardLift = dom.animations.at(-1)!;
    assert.equal(cardLift.call.el, card);
    assert.deepEqual(cardLift.call.frames, liftFrames("4px", "up"), "a card lifts 4 px");
    // a choice row lifts; a SELECTED one is already lifted by its CSS: no engine lift
    const [row1, row2] = dom.all('[class~="vx-voices__row"]');
    env.fire("pointerover", ev(row1));
    assert.equal(dom.animations.at(-1)!.call.el, row1, "a row lifts 2 px");
    Object.assign(row2.querySelector("input")!, { checked: true });
    const m = dom.animations.length;
    env.fire("pointerover", ev(row2));
    assert.equal(dom.animations.length, m, "a selected row: no engine lift (its CSS holds it)");
    // every keyframe: transform only
    assert.ok(dom.animations.every((a) => frameOffenders(a.call.frames).length === 0), "transform only");
    // a live switch to reduce cancels everything and drops the listeners
    env.mq.set(true);
    assert.ok(dom.animations.every((a) => a.cancelled), "reduce, live → every lift cancelled");
    assert.equal(env.docListenerCount("pointerover"), 0, "reduce, live → no hover listener");
    env.fire("pointerover", ev(primary));
    assert.ok(dom.animations.every((a) => a.cancelled), "reduce, live → no new lift");
    env.mq.set(false);
    assert.equal(env.docListenerCount("pointerover"), 1, "no-preference, live → the lifts come back");
    stop();
    assert.equal(env.listenerCount(), 0, "stop(): no listener left");
    console.log("  ✓ 2b. hover lifts: the engine's, transform only, tokens' duration and heights; touch / ghost / disabled / selected never lift; active returns; live reduce cancels; stop() cleans up");
  }
  {
    // a missing token → nothing at all
    const { dom, env, stop, q, ev } = hoverSession(false, { ...TOKENS, "--vx-lift-sm": "" });
    env.fire("pointerover", ev(q('[class~="vx-btn--primary"]')));
    assert.equal(dom.animations.length, 0, "missing token → no lift");
    assert.equal(env.docListenerCount("pointerover"), 0);
    stop();
    console.log("  ✓ 2c. a missing lift token → no lift, no listener");
  }

  // ── 3. The drawn check ──────────────────────────────────────────────────────
  {
    const html = renderToStaticMarkup(h(DrawnCheck));
    assert.match(html, /^<svg class="vx-check" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="[^"]+" pathLength="1" data-vx-check=""><\/path><\/svg>$/, "one stroke, decorative");
    // at rest the glyph is drawn in full: the server HTML (and reduced motion) is the final frame
    const rest = css.slice(css.indexOf(".vx-check path {"), css.indexOf("}", css.indexOf(".vx-check path {")));
    assert.match(rest, /stroke-dasharray: 1;/);
    assert.match(rest, /stroke-dashoffset: 0;/, "drawn at rest");
    assert.match(rest, /stroke: currentColor;/, "the marker's colour (ultramarine), never green");
    const dom = new MiniDom(`<body>${html}</body>`);
    const pathEl = dom.all("[data-vx-check]")[0];
    // reduced motion → nothing
    const reduced = fakeWindow(dom, { reduced: true, tokens: TOKENS });
    assert.equal(drawCheck(reduced.win as unknown as HoverWindow, pathEl as unknown as Element), null);
    assert.equal(dom.animations.length, 0, "reduced motion: the check does not draw");
    // a missing token → nothing
    const noDraw = fakeWindow(dom, { reduced: false, tokens: { ...TOKENS, "--vx-motion-draw": "" } });
    assert.equal(drawCheck(noDraw.win as unknown as HoverWindow, pathEl as unknown as Element), null);
    assert.equal(dom.animations.length, 0);
    // allowed: stroke-dashoffset 1 → 0 over --vx-motion-draw, once, then back to the CSS
    const allowed = fakeWindow(dom, { reduced: false, tokens: TOKENS });
    const cancel = drawCheck(allowed.win as unknown as HoverWindow, pathEl as unknown as Element);
    assert.equal(dom.animations.length, 1);
    const a = dom.animations[0];
    assert.deepEqual(a.call.frames, CHECK_DRAW);
    assert.equal(a.call.options.duration, parseMs(TOKENS["--vx-motion-draw"]));
    assert.notEqual(a.call.options.iterations, Infinity, "drawn once");
    a.finish();
    await Promise.resolve();
    await Promise.resolve();
    assert.ok(a.cancelled, "the CSS takes over (drawn in full)");
    cancel?.();
    // the wizard marks a done step with it, armed only after its first paint
    const wizard = read("components/vox/AgentWizard.tsx");
    assert.match(wizard, /\{done \? <DrawnCheck armed=\{settled\} \/> : i \+ 1\}/);
    assert.match(wizard, /const settled = useRef\(false\);\s*useEffect\(\(\) => \{\s*settled\.current = true;\s*\}, \[\]\);/);
    console.log("  ✓ 3. the drawn check: stroke-dashoffset once over --vx-motion-draw; reduced motion / missing token → still, drawn in full");
  }

  // ── 4. Field: the soft ring on hover only; focus = the existing ring alone ─
  /** Every rule (selector → body) of a stylesheet, comments stripped, nested blocks flattened. */
  const rules = (src: string) =>
    [...src.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim().replace(/\s+/g, " "), body: m[2] }));
  const FIELD = /\.vx-input|\.vx-select select/;
  function fieldRingOffenders(src: string): string[] {
    const out: string[] = [];
    for (const r of rules(src)) {
      for (const sel of r.sel.split(",").map((s) => s.trim())) {
        if (!FIELD.test(sel)) continue;
        const soft = /var\(--vx-shadow-field-hover\)/.test(r.body);
        if (soft && !(/:hover/.test(sel) && /:not\(:focus-visible\)/.test(sel))) out.push(`soft ring outside :hover:not(:focus-visible): ${sel}`);
        if (/:focus/.test(sel) && !/:not\(:focus/.test(sel) && /box-shadow|border-color/.test(r.body)) out.push(`a field focus rule of its own: ${sel}`);
      }
    }
    // the soft ring is used by the fields only (a use is var(...): the :root definition is not one)
    for (const r of rules(src)) if (/var\(--vx-shadow-field-hover\)/.test(r.body) && !r.sel.split(",").every((s) => FIELD.test(s))) out.push(`soft ring off a field: ${r.sel}`);
    return out;
  }
  {
    assert.deepEqual(fieldRingOffenders(css), [], "fields: soft ring on :hover only, no focus rule of their own");
    assert.match(css, /\.vx-input:hover:not\(:focus-visible\)[^{]*\{\s*border-color: var\(--vx-accent\);\s*box-shadow: var\(--vx-shadow-field-hover\);/, "hover = ultramarine border + the soft ring");
    assert.match(TOKENS["--vx-shadow-field-hover"], /^0 0 0 4px rgba\(26, 31, 194, 0\.08\)$/, "a 4 px soft ultramarine ring");
    // the base focus rule is the one a field gets (sheet 1.5, unchanged)
    assert.match(css, /:focus-visible \{\s*outline: var\(--vx-focus-w\) solid var\(--vx-focus-outline\);\s*outline-offset: var\(--vx-focus-offset\);\s*box-shadow: 0 0 0 var\(--vx-focus-w\) var\(--vx-focus-ring\);/);
    // mutants
    for (const bad of [
      ".vx-input:focus-visible { box-shadow: var(--vx-shadow-field-hover); }",
      ".vx-input:hover { box-shadow: var(--vx-shadow-field-hover); }",
      ".vx-select select:focus { border-color: var(--vx-accent); }",
      ".vx-btn:hover { box-shadow: var(--vx-shadow-field-hover); }",
    ]) {
      assert.ok(fieldRingOffenders(`${css}\n${bad}\n`).length > 0, `field mutant caught: ${bad}`);
    }
    console.log("  ✓ 4. Field: soft ring on :hover only, focus = the existing ring alone (mutants caught)");
  }

  // ── 5. Buttons: the focus ring over the new rest shadows ────────────────────
  {
    assert.match(css, /\.vx-btn:focus-visible \{\s*box-shadow: 0 0 0 var\(--vx-focus-w\) var\(--vx-focus-ring\);/, "the ring is set again over the rest shadow");
    assert.match(css, /\[data-ground="accent"\] \.vx-btn:focus-visible,\s*\[data-ground="inverse"\] \.vx-btn:focus-visible \{\s*box-shadow: 0 0 0 var\(--vx-focus-w\) var\(--vx-focus-outline\);/);
    assert.match(css, /\[data-ground="signal"\] \.vx-btn:focus-visible \{\s*box-shadow: none;/);
    assert.match(css, /\.vx-btn--primary \{\s*background: var\(--vx-accent\);\s*color: var\(--vx-on-accent\);\s*box-shadow: var\(--vx-shadow-primary\);/);
    assert.match(css, /\.vx-btn--signal \{\s*background: var\(--vx-signal\);\s*color: var\(--vx-on-signal\);\s*box-shadow: var\(--vx-shadow-on-accent\);/, "yellow = a fill with ink text");
    assert.match(css, /\.vx-btn \{[^}]*min-height: 48px;[^}]*border-radius: var\(--vx-radius-pill\);/, "a 48 px pill");
    console.log("  ✓ 5. buttons: pills, soft shadows, the focus ring set again per ground");
  }

  // ── 6. No CSS motion; the islands render nothing and write no style ─────────
  {
    assert.doesNotMatch(css, /@keyframes|animation:|transition:/, "no CSS motion (the engine's WAAPI only, nothing under reduce)");
    assert.equal(renderToStaticMarkup(h(VoxHover)), "", "VoxHover renders nothing on the server");
    assert.match(read("app/vox-site/[locale]/layout.tsx"), /<VoxHover \/>/, "every vox page gets the lifts");
    for (const f of ["components/vox/VoxHover.tsx", "components/vox/DrawnCheck.tsx"]) {
      const src = read(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'\\])\/\/.*$/gm, "$1");
      assert.doesNotMatch(src, /\.animate\(|\.style\b|setProperty\(|classList\.|repeat:\s*Infinity|iterations/, `${f}: motion only through the engine`);
    }
    console.log("  ✓ 6. no CSS motion; VoxHover / DrawnCheck go through the engine and render no start state");
  }

  console.log("vox-visual-c: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
