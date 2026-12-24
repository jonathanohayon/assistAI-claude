// The sign-up's two steps are two forms at the same place on the page. Without a key each, React keeps the code step's
// input and turns it into the password one: a TYPED code (not one set by a script's fill) stays inside, as dots, in front of the
// password. Both sites' forms are mounted here with the real react-dom, driven past a right code, and the password step
// must hold NEW, empty inputs; going back to the code step after an expired setup too.
// Mock data only, no network. Run with:  npx tsx scripts/tests/signup-code-not-in-password.test.ts
import "./lib/voice-order-harness";

import assert from "node:assert/strict";
import Module from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactElement } from "react";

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
const CODE = "123456";
/** React writes an input's name as a property, not always as an attribute. */
const nameOf = (e: FakeElement) => (e as unknown as { name?: string }).name || e.getAttribute("name");

async function main() {
  const req = Module.createRequire(import.meta.url);
  const { act, createElement: h } = req("react") as typeof import("react");
  const { createRoot } = req("react-dom/client") as typeof import("react-dom/client");
  const { NextIntlClientProvider } = req("next-intl") as typeof import("next-intl");
  const { checkInboxPageProps } = req("../../lib/auth/check-inbox") as typeof import("../../lib/auth/check-inbox");
  const { VoxIntlProvider } = req("../../components/vox/VoxIntlProvider") as typeof import("../../components/vox/VoxIntlProvider");
  const { voxMessages } = req("../../components/vox/i18n") as typeof import("../../components/vox/i18n");
  const { VerifyEmailForm } = req("../../components/vox/VerifyEmailForm") as typeof import("../../components/vox/VerifyEmailForm");
  const { CheckInbox } = req("../../app/[locale]/verify-email/verify-form") as typeof import("../../app/[locale]/verify-email/verify-form");
  const messages = JSON.parse(readFileSync(join(ROOT, "messages/fr.json"), "utf8"));

  const cases: [string, ReactElement][] = [
    ["vox", h(VoxIntlProvider, { locale: "fr", messages: voxMessages("fr") } as never, h(VerifyEmailForm, checkInboxPageProps("vox", "fr", "new@example.test")))],
    ["reception", h(NextIntlClientProvider, { locale: "fr", messages, timeZone: "Europe/Paris" } as never, h(CheckInbox, checkInboxPageProps("reception", "fr", "new@example.test")))],
  ];

  const real = { FormData: globalThis.FormData, fetch: globalThis.fetch };
  // The submitted values, read from the mounted inputs (the fake DOM has no FormData).
  globalThis.FormData = class {
    constructor(private readonly el: FakeElement) {}
    get(name: string) {
      const i = this.el.querySelectorAll("input").find((e) => nameOf(e) === name);
      return i ? (i as unknown as { value: string }).value : null;
    }
  } as unknown as typeof FormData;
  let expired = false;
  globalThis.fetch = (async () =>
    expired
      ? new Response(JSON.stringify({ error: "invalid_setup" }), { status: 400, headers: { "Content-Type": "application/json" } })
      : new Response(JSON.stringify({ ok: true, setup: "mock-setup-token" }), { status: 200, headers: { "Content-Type": "application/json" } })) as typeof fetch;

  try {
    for (const [site, node] of cases) {
      expired = false;
      const host = doc.createElement("div") as unknown as FakeElement;
      doc.body.appendChild(host as never);
      const root = createRoot(host as never);
      await act(async () => root.render(node));
      const input = (name: string) => host.querySelectorAll("input").find((e) => nameOf(e) === name) as unknown as (FakeElement & { value: string }) | undefined;
      const submit = async () => {
        await act(async () => {
          fire(host.querySelectorAll("form")[0], "submit");
          await new Promise((r) => setTimeout(r, 20));
        });
      };

      const code = input("code");
      assert.ok(code && !input("password"), `${site}: starts on the code step`);
      code.value = CODE;
      await submit();
      const password = input("password");
      assert.ok(password && !input("code"), `${site}: the password step is open`);
      assert.notEqual(password, code, `${site}: the password input is a NEW one, not the code's`);
      assert.notEqual(input("confirmation"), code, `${site}: nor is the confirmation`);
      assert.ok(!password.value, `${site}: the password starts empty`);

      // An expired setup goes back to the code step: the chosen password must not become the code.
      const chosen = "Mock-password-9!";
      password.value = chosen;
      input("confirmation")!.value = chosen;
      expired = true;
      await submit();
      const again = input("code");
      assert.ok(again && !input("password"), `${site}: back on the code step`);
      assert.ok(again !== password && again.value !== chosen, `${site}: the password is not left in the code field, in clear`);
      await act(async () => root.unmount());
      assert.deepEqual(DOM_ERRORS, [], `${site}: no error in the page`);
      console.log(`  ✓ ${site}: each step has its own empty inputs`);
    }
  } finally {
    globalThis.FormData = real.FormData;
    globalThis.fetch = real.fetch;
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
