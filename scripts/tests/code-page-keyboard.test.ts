// After a refusal on the sign-up's code page, the keyboard is on the field to correct, or on the button just pressed.
// Reception's form (vox has its own: vox-sign-up-focus), both steps, mounted with the real react-dom. Mock data only, no network.
// Run with:  npx tsx scripts/tests/code-page-keyboard.test.ts
import "./lib/voice-order-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module from "node:module";
import { join } from "node:path";

import { DOM_ERRORS, fire, installDom, type FakeElement } from "./lib/voice-states-dom";

const ROOT = new URL("../../", import.meta.url).pathname;
{
  const M = Module as unknown as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
  const prev = M._resolveFilename;
  M._resolveFilename = function (req: string, ...rest: unknown[]) {
    if (req === "next/link") return join(ROOT, "scripts/tests/lib/fake-next-link.tsx");
    return prev.call(this, req, ...rest);
  };
}
const doc = installDom();
/** React writes an input's name as a property, not always as an attribute. */
const nameOf = (e: FakeElement) => (e as unknown as { name?: string }).name || e.getAttribute("name");

async function main() {
  const req = Module.createRequire(import.meta.url);
  const { act, createElement: h } = req("react") as typeof import("react");
  const { createRoot } = req("react-dom/client") as typeof import("react-dom/client");
  const { checkInboxPageProps } = req("../../lib/auth/check-inbox") as typeof import("../../lib/auth/check-inbox");
  const { NextIntlClientProvider } = req("next-intl") as typeof import("next-intl");
  const { CheckInbox } = req("../../app/[locale]/verify-email/verify-form") as typeof import("../../app/[locale]/verify-email/verify-form");
  const messages = JSON.parse(readFileSync(join(ROOT, "messages/fr.json"), "utf8"));

  // The submitted values, read from the mounted inputs (the fake DOM has no FormData).
  globalThis.FormData = class {
    constructor(private readonly el: FakeElement) {}
    get(name: string) {
      const i = this.el.querySelectorAll("input").find((e) => nameOf(e) === name);
      return i ? (i as unknown as { value: string }).value : null;
    }
  } as unknown as typeof FormData;
  let answer: { status: number; body: unknown } = { status: 200, body: {} };
  globalThis.fetch = (async () => new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "Content-Type": "application/json" } })) as typeof fetch;

  const host = doc.createElement("div") as unknown as FakeElement;
  doc.body.appendChild(host as never);
  const all = () => [...host.querySelectorAll("input"), ...host.querySelectorAll("button")];
  // Where the focus is asked for, and whether it can go there: a disabled control refuses it.
  let at = "";
  const focused = function (this: FakeElement) {
    const off = this.getAttribute("disabled") !== null || (this as unknown as { disabled?: boolean }).disabled;
    at = `${this.getAttribute("id") || this.id || nameOf(this)}${off ? ", disabled" : ""}`;
  };
  Object.assign(Object.getPrototypeOf(host) as object, { focus: focused, select() {}, reportValidity: () => true });
  (doc as unknown as { getElementById: (id: string) => unknown }).getElementById = (id) => all().find((e) => e.id === id || e.getAttribute("id") === id) ?? null;
  const root = createRoot(host as never);
  await act(async () => root.render(h(NextIntlClientProvider, { locale: "fr", messages, timeZone: "UTC" } as never, h(CheckInbox, checkInboxPageProps("reception", "fr", "new@example.test")))));
  const input = (name: string) => host.querySelectorAll("input").find((e) => nameOf(e) === name) as unknown as { value: string };
  const after = async (go: () => void, status: number, body: unknown) => {
    at = "nowhere";
    answer = { status, body };
    await act(async () => {
      go();
      await new Promise((r) => setTimeout(r, 20));
    });
    return at;
  };
  const submit = () => fire(host.querySelectorAll("form")[0], "submit");
  const resend = () => fire(host.querySelectorAll("button").find((b) => b.getAttribute("id") === "signup-resend" || b.id === "signup-resend")!, "click");

  input("code").value = "000000";
  for (const n of ["once", "twice"]) assert.equal(await after(submit, 400, { ok: false, error: "invalid_code" }), "signup-code", `a refused code, ${n}`);
  assert.equal(await after(submit, 429, { ok: false, error: "rate_limited" }), "signup-code-submit", "too many tries");
  assert.equal(await after(resend, 200, { ok: true }), "signup-resend", "a new code asked for");
  assert.equal(await after(submit, 200, { ok: true, setup: "mock-setup-token" }), "password", "the password step opens");
  input("password").value = "court";
  input("confirmation").value = "court";
  assert.equal(await after(submit, 200, {}), "password", "a short password");
  input("password").value = "Mock-password-9!";
  assert.equal(await after(submit, 200, {}), "confirmation", "two different passwords");
  input("confirmation").value = "Mock-password-9!";
  assert.equal(await after(submit, 500, {}), "signup-password-submit", "try later");
  assert.equal(await after(submit, 400, { error: "invalid_setup" }), "signup-resend", "the time is up");
  await act(async () => root.unmount());
  assert.deepEqual(DOM_ERRORS, [], "no error in the page");
  console.log("code-page-keyboard: ok");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
