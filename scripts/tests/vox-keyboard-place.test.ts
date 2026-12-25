// A button that works keeps the keyboard's place (walk-through 25/12, point 24): `disabled` on the focused button sends
// the focus back to the top of the page. The browser part is replayed by hand (PR).   npx tsx scripts/tests/vox-keyboard-place.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import type { ReactElement } from "react";

import { Button } from "../../components/vox/Button";

type P = { disabled?: boolean; "aria-disabled"?: boolean; waiting?: unknown; onClick?: (ev: { preventDefault(): void }) => void };
let pressed = 0;
let stopped = 0;
const press = (waiting: boolean) => {
  const p = (Button({ children: "x", type: "submit", waiting, onClick: () => void pressed++ }) as ReactElement<P>).props;
  assert.equal(p.disabled, undefined, "never `disabled`: it would drop the focus");
  assert.ok(!("waiting" in p), "not an HTML attribute");
  p.onClick?.({ preventDefault: () => void stopped++ });
  return p["aria-disabled"];
};
assert.equal(press(false), undefined);
assert.deepEqual([pressed, stopped], [1, 0]);
assert.equal(press(true), true);
assert.deepEqual([pressed, stopped], [1, 1], "waiting: no second action, no form sent");

// The buttons whose own action switches them off.
const src = (f: string) => readFileSync(path.join(__dirname, "../..", "components/vox", f), "utf8");
for (const [f, marks] of [
  ["AgentEditor.tsx", ["e.requestSecret", "e.runTest(locale)"]],
  ["AgentWizard.tsx", ["data-run-test", 'data-next="details"']],
  ["NumberList.tsx", ["data-another", "data-claim"]],
  ["PasswordChangeForm.tsx", ['type="submit"']],
  ["TimeZonePicker.tsx", ["onSave()"]],
] as const)
  for (const m of marks) {
    const tag = src(f).split("<Button").find((b) => b.slice(0, 260).includes(m))!.slice(0, 260);
    assert.match(tag, /waiting=\{/, `${f} ${m}`);
    assert.doesNotMatch(tag.split(">\n")[0], /\bdisabled=\{/, `${f} ${m}`);
  }
assert.match(src("AgentEditor.tsx"), /checked=\{c\.enabled\}\s+waiting=\{e\.busy\}/, "the on / off switch");
console.log("vox-keyboard-place: all passed");
