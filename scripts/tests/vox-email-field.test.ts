// The e-mail field's own sentence: the browser's bubble is replaced by ours, under the field, in the page's language; the
// keyboard goes to the field; typing takes the sentence away. The four forms use it. Mounted with the real react-dom.
// Run with:  npx tsx scripts/tests/vox-email-field.test.ts
import "./lib/voice-order-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module from "node:module";
import { join } from "node:path";

import { DOM_ERRORS, installDom, type FakeElement } from "./lib/voice-states-dom";

const ROOT = new URL("../../", import.meta.url).pathname;
const doc = installDom();

async function main() {
  const req = Module.createRequire(import.meta.url);
  const { act, createElement: h } = req("react") as typeof import("react");
  const { createRoot } = req("react-dom/client") as typeof import("react-dom/client");
  const { VoxIntlProvider } = req("../../components/vox/VoxIntlProvider") as typeof import("../../components/vox/VoxIntlProvider");
  const { voxMessages, VOX_MESSAGES } = req("../../components/vox/i18n") as typeof import("../../components/vox/i18n");
  const { EmailField } = req("../../components/vox/EmailField") as typeof import("../../components/vox/EmailField");

  for (const l of ["fr", "en"] as const) {
    const OURS = VOX_MESSAGES[l].Vox.auth.fields.emailInvalid;
    const host = doc.createElement("div") as unknown as FakeElement;
    doc.body.appendChild(host as never);
    let focused = 0;
    (doc as unknown as { getElementById: (id: string) => unknown }).getElementById = (id) => (id === "mail" ? { focus: () => void focused++ } : null);
    const root = createRoot(host as never);
    await act(async () => root.render(h(VoxIntlProvider, { locale: l, messages: voxMessages(l) } as never, h(EmailField, { id: "mail" }))));
    // React keeps an element's props on it: the browser's own « invalid » event is given to the handler directly.
    const input = () => host.querySelectorAll("input")[0];
    const props = () => {
      const e = input() as unknown as Record<string, Record<string, (ev: unknown) => void>>;
      return e[Object.keys(e).find((k) => k.startsWith("__reactProps$"))!];
    };
    const said = () => host.querySelectorAll("p").map((p) => p.textContent);
    assert.deepEqual(said(), [], `${l}: nothing said at first`);
    for (const n of [1, 2]) {
      let bubble = true;
      await act(async () => props().onInvalid({ preventDefault: () => void (bubble = false) }));
      await new Promise((r) => setTimeout(r, 5));
      assert.equal(bubble, false, `${l}: the browser's bubble is not shown`);
      assert.deepEqual(said(), [OURS], `${l}: our sentence, once`);
      assert.equal(focused, n, `${l}: the keyboard on the field, each time`);
    }
    assert.equal(input().getAttribute("aria-describedby"), "mail-error", `${l}: read with the field`);
    await act(async () => props().onChange({ target: { value: "a" } }));
    assert.deepEqual(said(), [], `${l}: gone at the first key`);
    await act(async () => root.unmount());
  }
  for (const f of ["SignInForm", "SignUpForm", "VerifyEmailForm", "ForgotPasswordForm"]) {
    const src = readFileSync(join(ROOT, `components/vox/${f}.tsx`), "utf8");
    assert.ok(src.includes("<EmailField ") && !/name="email"/.test(src), `${f}: the shared field`);
  }
  assert.deepEqual(DOM_ERRORS, [], "no error in the page");
  console.log("vox-email-field: ok");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
