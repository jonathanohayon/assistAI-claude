// Step 1 of the add-agent wizard, mounted with the real react-dom: a refused « Continuer » takes the focus to the field
// that is wrong (on a phone it is a screen above the button: nothing seemed to happen, walk-through 25/12), each time it
// is pressed; a refusal about no field keeps it on the button; the one-time secret takes it to its own sentence.
// Mock data only, no network. Run with:  npx tsx scripts/tests/vox-wizard-focus.test.ts
import "./lib/voice-order-harness";

import assert from "node:assert/strict";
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
// The fake DOM's focus() is a no-op: record it as a browser would.
(Object.getPrototypeOf(doc.createElement("div")) as { focus: () => void }).focus = function (this: FakeElement) {
  doc.activeElement = this;
};

async function main() {
  const req = Module.createRequire(import.meta.url);
  const { act, createElement: h } = req("react") as typeof import("react");
  const { createRoot } = req("react-dom/client") as typeof import("react-dom/client");
  const { AppRouterContext } = req("next/dist/shared/lib/app-router-context.shared-runtime") as typeof import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { VoxIntlProvider } = req("../../components/vox/VoxIntlProvider") as typeof import("../../components/vox/VoxIntlProvider");
  const { voxMessages } = req("../../components/vox/i18n") as typeof import("../../components/vox/i18n");
  const { ToastProvider } = req("../../components/vox/Toast") as typeof import("../../components/vox/Toast");
  const { AgentWizard } = req("../../components/vox/AgentWizard") as typeof import("../../components/vox/AgentWizard");

  let answer: { status: number; body: unknown } = { status: 500, body: {} };
  globalThis.fetch = (async () => new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "Content-Type": "application/json" } })) as typeof fetch;

  const host = doc.createElement("div") as unknown as FakeElement;
  doc.body.appendChild(host as never);
  const root = createRoot(host as never);
  const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
  const wizard = h(AgentWizard, { locale: "fr", numbersOpen: false, allowedPorts: [443, 8443], resume: null, supportEmail: null, supportUrl: null, voiceChoice: null });
  await act(async () => root.render(h(AppRouterContext.Provider, { value: router as never }, h(VoxIntlProvider, { locale: "fr", messages: voxMessages("fr") } as never, h(ToastProvider, null as never, wizard)))));

  const field = (end: string) => host.all().find((e) => e.tagName === "input" && (e.getAttribute("id") ?? "").endsWith(end))!;
  const button = () => host.querySelector('[data-next="details"]')!;
  const press = async () => {
    doc.activeElement = button();
    await act(async () => {
      fire(button(), "click");
      await new Promise((r) => setTimeout(r, 10));
    });
  };
  const type = async (e: FakeElement, v: string) => {
    await act(async () => {
      e.value = v;
      fire(e, "input");
    });
  };

  await press();
  assert.equal(doc.activeElement, field("-name"), "no name: the focus is on the name");
  assert.ok((field("-name").getAttribute("aria-describedby") ?? "").includes("-name-err"), "its error is its description: read out with the focus");
  await press();
  assert.equal(doc.activeElement, field("-name"), "pressed again: there again");
  await type(field("-name"), "Atelier");
  assert.equal(doc.activeElement, field("-name"), "typing never moves the focus");
  await press();
  assert.equal(doc.activeElement, field("-url"), "no address: the focus is on the address");
  await type(field("-url"), "https://agent.example.test/x");
  await press();
  assert.equal(doc.activeElement, button(), "a refusal about no field: on the button, under the sentence");
  answer = { status: 201, body: { connector: { id: "11111111-1111-4111-8111-111111111111" }, generatedSecret: "mock-secret" } };
  await press();
  assert.ok((doc.activeElement as FakeElement | null)?.hasAttribute("data-created"), "the secret, shown once: the focus is on its sentence, before « Copier »");
  assert.deepEqual(DOM_ERRORS, [], "no error in the page");
  await act(async () => root.unmount());
  console.log("vox-wizard-focus: all passed");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
