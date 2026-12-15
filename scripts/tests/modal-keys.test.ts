// A modal dialog's keyboard (lib/modal-keys.ts) and its wiring into the
// website scan dialog (app/[locale]/dashboard/website-scan-wizard.tsx):
// Escape closes through the X's path, Tab / Shift+Tab wrap inside, focus
// moves in on open and back to the trigger on close (lib/use-modal-dialog.ts).
// The DOM half (real focus, real keys, fr + he) is the browser suite's job.
// No DB. Run with:  npx tsx scripts/tests/modal-keys.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { MODAL_FIRST_FIELD, MODAL_FOCUSABLE, modalKeyAction } from "../../lib/modal-keys";

const ROOT = path.resolve(__dirname, "..", "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

// ── Escape ───────────────────────────────────────────────────────────────────
assert.deepEqual(modalKeyAction("Escape", false, 3, 1), { kind: "close" }, "Escape closes");
assert.deepEqual(modalKeyAction("Escape", true, 0, -1), { kind: "close" }, "Escape closes with no control and Shift held");

// ── Tab wraps at the ends, and only there ────────────────────────────────────
assert.deepEqual(modalKeyAction("Tab", false, 3, 2), { kind: "focus", index: 0 }, "Tab on the last control wraps to the first");
assert.deepEqual(modalKeyAction("Tab", true, 3, 0), { kind: "focus", index: 2 }, "Shift+Tab on the first control wraps to the last");
assert.deepEqual(modalKeyAction("Tab", false, 3, 0), { kind: "focus", index: 1 }, "Tab from the first goes to the next control (ours, never the browser's: Safari's Tab skips buttons)");
assert.deepEqual(modalKeyAction("Tab", false, 3, 1), { kind: "focus", index: 2 }, "Tab in the middle goes to the next control (ours)");
assert.deepEqual(modalKeyAction("Tab", true, 3, 2), { kind: "focus", index: 1 }, "Shift+Tab from the last goes to the previous control (ours)");
assert.deepEqual(modalKeyAction("Tab", true, 3, 1), { kind: "focus", index: 0 }, "Shift+Tab in the middle goes to the previous control (ours)");
// Every Tab is handled: never null, for any position (the Safari rule, 15/12).
for (let count = 1; count <= 5; count++) for (let cur = -1; cur <= count; cur++) for (const sh of [false, true]) assert.notEqual(modalKeyAction("Tab", sh, count, cur), null, `Tab (shift ${sh}) at ${cur} of ${count} is ours`);
assert.deepEqual(modalKeyAction("Tab", false, 1, 0), { kind: "focus", index: 0 }, "one control: Tab stays on it");
assert.deepEqual(modalKeyAction("Tab", true, 1, 0), { kind: "focus", index: 0 }, "one control: Shift+Tab stays on it");

// ── Focus on none of the controls (the dialog itself, or outside) ────────────
assert.deepEqual(modalKeyAction("Tab", false, 4, -1), { kind: "focus", index: 0 }, "from the dialog itself, Tab goes to the first control");
assert.deepEqual(modalKeyAction("Tab", true, 4, -1), { kind: "focus", index: 3 }, "from the dialog itself, Shift+Tab goes to the last");
assert.deepEqual(modalKeyAction("Tab", false, 2, 7), { kind: "focus", index: 0 }, "a stale index counts as outside");
assert.deepEqual(modalKeyAction("Tab", false, 0, -1), { kind: "hold" }, "no control: focus holds (never leaves the dialog)");
assert.deepEqual(modalKeyAction("Tab", true, 0, -1), { kind: "hold" }, "no control, Shift: focus holds");

// ── Other keys are not ours ──────────────────────────────────────────────────
for (const key of ["Enter", " ", "ArrowDown", "ArrowLeft", "ArrowRight", "a", "Esc"]) {
  assert.equal(modalKeyAction(key, false, 3, 1), null, `${JSON.stringify(key)} is the browser's`);
}

// ── The selectors: a disabled control / hidden input / tabindex=-1 is skipped ─
assert.match(MODAL_FOCUSABLE, /button:not\(\[disabled\]\)/);
assert.match(MODAL_FOCUSABLE, /input:not\(\[disabled\]\):not\(\[type="hidden"\]\)/);
assert.match(MODAL_FOCUSABLE, /\[tabindex\]:not\(\[tabindex="-1"\]\)/, "the dialog's own tabIndex={-1} is not a Tab stop");
assert.doesNotMatch(MODAL_FIRST_FIELD, /button/, "the first FIELD on open, never the X");
assert.match(MODAL_FOCUSABLE, /(^|, )iframe(,|$)/, "an iframe (the billing payment form) is a Tab stop, else the trap would lock the keyboard out of it");

// ── The hook applies the action to the DOM ───────────────────────────────────
const hook = read("lib/use-modal-dialog.ts");
assert.match(hook, /^"use client";/, "a client module");
assert.match(hook, /addEventListener\("keydown", onKeyDown\)/, "listens to keys while open");
assert.match(hook, /removeEventListener\("keydown", onKeyDown\)/, "and stops on close");
assert.match(hook, /if \(action\.kind === "close"\) onCloseRef\.current\(\)/, "Escape goes through the given close path");
assert.match(hook, /e\.defaultPrevented/, "a key an inner control already handled is left alone");
assert.match(hook, /returnTo\?\.isConnected\) returnTo\.focus\(\)/, "focus returns to the trigger on close");
assert.match(hook, /closest\('\[aria-modal="true"\]'\)/, "a control inside a modal is never taken for the trigger");

// ── The scan dialog is wired to it ───────────────────────────────────────────
const wizard = read("app/[locale]/dashboard/website-scan-wizard.tsx");
assert.match(wizard, /useModalDialog\(open, dialogRef, close\);/, "the scan dialog uses the hook with the X's close path");
const xButton = /<button\s+type="button"\s+onClick=\{close\}[\s\S]{0,200}?aria-label=\{t\("close"\)\}/;
assert.match(wizard, xButton, "the X closes through the same `close`");
const dialogTag = wizard.match(/<motion\.div\s+ref=\{dialogRef\}[\s\S]*?>/)?.[0] ?? "";
assert.ok(dialogTag, "the dialog element carries the ref");
assert.match(dialogTag, /role="dialog"/);
assert.match(dialogTag, /aria-modal="true"/);
assert.match(dialogTag, /aria-labelledby=\{titleId\}/, "named by its title");
assert.match(dialogTag, /tabIndex=\{-1\}/, "focusable itself, for a step with no field (the scan running)");
assert.match(wizard, /<h3 id=\{titleId\}[^>]*>\s*\{t\("title"\)\}/, "the id is on the title");
// The hook runs on every render, before the `if (!open) return null`.
assert.ok(wizard.indexOf("useModalDialog(open") < wizard.indexOf("if (!open || typeof document"), "the hook is called before the early return");

console.log("modal-keys: ok");
