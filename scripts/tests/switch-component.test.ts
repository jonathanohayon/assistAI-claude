// The one Switch (components/bricks/Switch.tsx + its look, switch-ui.ts):
// markup (role, aria-checked, its name, disabled / busy), the toggle handler,
// geometry (the knob stays inside the track, a 44 px touch target), RTL
// (the knob mirrors), and the focus sign on the track.
// Space / Enter: a native <button type="button"> fires its click on both
// (no key handler of ours, never a form submit); the browser suite
// 92-switches presses them for real.
// No DB. Run with:  npx tsx scripts/tests/switch-component.test.ts
import assert from "node:assert/strict";

import { createElement, isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { Switch, type SwitchProps } from "../../components/bricks/Switch";
import { KNOB_OFF, KNOB_ON, SWITCH_GEOMETRY, SWITCH_OFF, SWITCH_TONE_ON, switchClasses } from "../../components/bricks/switch-ui";

const html = (p: SwitchProps) => renderToStaticMarkup(createElement(Switch, p));
const noop = () => {};

// 1. Markup: a type=button, role=switch, aria-checked, named; attribute order kept.
{
  const on = html({ checked: true, onCheckedChange: noop, "aria-label": "Activer WhatsApp" });
  assert.match(on, /^<button type="button" role="switch" aria-checked="true" aria-label="Activer WhatsApp" class="/, "on: button, role, state, name, in order");
  const off = html({ checked: false, onCheckedChange: noop, "aria-labelledby": "lbl", "aria-describedby": "hint" });
  assert.match(off, /role="switch" aria-checked="false" aria-labelledby="lbl" aria-describedby="hint" class="/, "off: labelled by its visible label + described by its hint");
  assert.doesNotMatch(off, /aria-label=/, "aria-labelledby only: no aria-label");
  assert.doesNotMatch(on, / disabled=""| aria-busy=/, "enabled, not busy: no disabled / aria-busy");
  assert.match(on, /<span aria-hidden="true" data-switch-knob="" class="[^"]*"><\/span><\/button>$/, "the knob: hidden from assistive tech, the only child");
  const dis = html({ checked: false, onCheckedChange: noop, "aria-label": "x", disabled: true });
  assert.match(dis, / disabled=""/, "disabled → the native disabled attribute (no click, no Space / Enter, out of the Tab order)");
  assert.match(dis, /disabled:opacity-50/, "disabled → dimmed");
  const busy = html({ checked: true, onCheckedChange: noop, "aria-label": "x", disabled: true, busy: true });
  assert.match(busy, /aria-busy="true"/, "busy → aria-busy");
  assert.match(busy, /\bcursor-wait\b/, "busy → a wait cursor");
  assert.doesNotMatch(busy, /disabled:cursor-not-allowed/, "busy → not the not-allowed cursor");
  assert.match(html({ checked: true, onCheckedChange: noop, "aria-label": "x", className: "my-2", id: "s1" }), /class="[^"]* my-2" id="s1" data-switch-track=""/, "layout class appended, id passed");
  console.log("ok: markup: <button type=button role=switch aria-checked> named by aria-label or aria-labelledby, described, disabled / busy, the knob aria-hidden");
}

// 2. The handler: a click (and so Space / Enter on the native button) → onCheckedChange(!checked).
{
  for (const checked of [true, false]) {
    const got: boolean[] = [];
    const el = Switch({ checked, onCheckedChange: (n) => got.push(n), "aria-label": "x" }) as ReactElement<{ onClick: () => void; type: string }>;
    assert.ok(isValidElement(el) && el.type === "button", "a native button");
    assert.equal(el.props.type, "button", "type=button: Enter never submits a form");
    el.props.onClick();
    assert.deepEqual(got, [!checked], `checked=${checked}: one call with the next state`);
  }
  console.log("ok: a click (Space / Enter on the native button) calls onCheckedChange(!checked) once");
}

// 3. Geometry: the knob's travel lands it at the track's end; a 44 px touch target.
{
  const px = (cls: string, prefix: string) => Number(new RegExp(`(?:^|\\s)${prefix}-(\\d+(?:\\.\\d+)?)(?:\\s|$)`).exec(cls)?.[1]) * 4;
  for (const size of ["md", "lg"] as const) {
    const g = SWITCH_GEOMETRY[size];
    const { track, knob } = switchClasses({ checked: true, size, tone: "brand" });
    assert.equal(px(track, "h"), g.trackH, `${size}: track height`);
    assert.equal(px(track, "w"), g.trackW, `${size}: track width`);
    assert.equal(px(knob, "h"), g.knob, `${size}: knob size`);
    assert.match(track, /\bp-0\.5\b/, `${size}: 2 px padding`);
    assert.equal(px(KNOB_ON.split(" ")[0], "translate-x"), g.trackW - g.knob - 2 * g.pad, `${size}: the knob's travel ends inside the track`);
    assert.match(track, /\bbefore:h-11\b/, `${size}: 44 px tall touch target`);
    assert.ok(g.trackW >= 44, `${size}: the touch target is as wide as the track (${g.trackW} px >= 44)`);
    assert.match(track, /\bbefore:absolute\b.*\bbefore:inset-x-0\b/, `${size}: the target is a ::before over the track, out of the layout`);
    assert.match(track, /\brelative\b/, `${size}: the ::before is positioned on the track`);
  }
  console.log("ok: geometry: md 24 × 44, lg 28 × 48; the knob travels 20 px (to the track's end); a 44 px touch target");
}

// 4. RTL: the knob starts at the inline start and mirrors its travel in RTL.
{
  assert.equal(KNOB_OFF, "translate-x-0", "off: the knob at the inline start (flex start: left in LTR, right in RTL)");
  assert.equal(KNOB_ON, "translate-x-5 rtl:-translate-x-5", "on: +20 px in LTR, -20 px in RTL (towards the inline end)");
  for (const checked of [true, false]) {
    const { knob } = switchClasses({ checked, size: "lg", tone: "teal" });
    assert.ok(knob.includes(checked ? KNOB_ON : KNOB_OFF), `checked=${checked}: the knob class`);
  }
  assert.doesNotMatch(html({ checked: true, onCheckedChange: noop, "aria-label": "x" }), /translateX|dir="ltr"/, "no physical inline transform, no forced dir (the old knob left the track in he)");
  console.log("ok: RTL: the knob starts at the inline start and slides to the inline end (rtl:-translate-x-5), no physical transform");
}

// 5. Tones, states, and the focus sign on the track.
{
  for (const tone of ["brand", "teal", "green"] as const) {
    const on = switchClasses({ checked: true, size: "md", tone }).track;
    const off = switchClasses({ checked: false, size: "md", tone }).track;
    assert.ok(on.includes(SWITCH_TONE_ON[tone]) && !on.includes(SWITCH_OFF), `${tone}: on colour`);
    assert.ok(off.includes(SWITCH_OFF) && !off.includes(SWITCH_TONE_ON[tone]), `${tone}: off colour`);
    for (const t of [on, off]) {
      assert.ok(t.split(" ").includes("focus-visible:focus-ring"), `${tone}: the one focus definition on the track`);
      assert.doesNotMatch(t, /#22d3ee\]?\s*$|ring-\[#22d3ee\]/, `${tone}: no cyan focus ring`);
    }
  }
  console.log("ok: tones brand / teal / green on, slate off; the track carries focus-visible:focus-ring in every state (no cyan ring)");
}
