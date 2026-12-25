// The agent page (walk-through 25/12, point 19): what a button answered shows beside THAT button. On a phone the one
// line it had was about 2,000 px under the on / off switch and the secret: a failure looked like nothing at all.
// Mock data only, no network.   npx tsx scripts/tests/vox-answer-near-button.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const ROOT = path.resolve(__dirname, "..", "..");
const FAKE = path.join(ROOT, "scripts/tests/lib/vox-refused-store-hook.ts");
const M = Module as unknown as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
const next = M._resolveFilename;
M._resolveFilename = function (req: string, ...rest: unknown[]) {
  return req === "@/lib/connectors/client/use-connector-editor" ? FAKE : next.call(this, req, ...rest);
};

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const dec = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

async function main() {
  const { shown } = await import("./lib/vox-refused-store-hook");
  const { AgentEditor } = await import("../../components/vox/AgentEditor");
  const { voxMessages } = await import("../../components/vox/i18n");
  const { VOX_LOCALES } = await import("../../components/vox/locales");
  const { ToastProvider } = await import("../../components/vox/Toast");
  const { VoxIntlProvider } = await import("../../components/vox/VoxIntlProvider");

  const AGENT = {
    id: "22222222-2222-4222-8222-222222222222", name: "agent-mock", derived: false, number: null, numberLine: "none", mainNumber: null, state: "off", pill: "setup_incomplete",
    setupLine: "no_number", resume: true, unreachable: false, mode: "voice", enabled: true, secretSet: true, deletable: true, deleteReleasesNumber: false, lastCallAt: null, lastTestAt: null, lastTestOk: null,
  };
  const page = (l: "fr" | "en") =>
    renderToStaticMarkup(
      h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale: l, messages: voxMessages(l) }, h(ToastProvider, null,
        h(AgentEditor, { locale: l, timeZone: "Europe/Paris", agent: AGENT, write: true, lastCallText: null, lastTestText: null, savedUrl: "https://agent.example.test/x", voiceChoice: null, allowedPorts: [443, 8443] })))),
    );

  const { createConnectorEditor } = await import("../../lib/connectors/client/connector-editor-store");

  // 1. The store says which button was pressed, and empties the answer on the next try.
  let status = 500;
  const store = createConnectorEditor({
    connector: AGENT as never,
    writable: true,
    fetchImpl: async () => {
      assert.equal(store.get().status, null, "emptied before the request: the same refusal is announced again");
      return new Response("{}", { status });
    },
    saved: { url: "https://agent.example.test/x" },
  });
  const at = () => [store.get().statusAt, store.get().status?.kind ?? null];
  assert.deepEqual(at(), ["save", null]);
  await store.setEnabled(false);
  assert.deepEqual(at(), ["switch", "refused"]);
  await store.setEnabled(false);
  assert.deepEqual(at(), ["switch", "refused"], "again");
  await store.confirmRegenerate();
  assert.deepEqual(at(), ["secret", "refused"]);
  await store.confirmDelete();
  assert.deepEqual(at(), ["delete", "refused"]);
  store.setName("");
  await store.save();
  assert.deepEqual(at(), ["save", "refused"], "a field refused before any request");
  store.setName("agent-mock 2");
  await store.save();
  assert.deepEqual(at(), ["save", "refused"]);
  status = 401;
  await store.setEnabled(false);
  assert.deepEqual([store.get().statusAt, (store.get().status as { refused?: string }).refused], ["switch", "signed_out"]);

  // 2. The page: four lines, always there (a screen reader announces what appears in them); one speaks, the right one.
  for (const l of VOX_LOCALES) {
    const lines = (html: string) =>
      Object.fromEntries([...html.matchAll(/<p class="(vx-editor__status[^"]*)" role="status" data-(status|answer)="([^"]*)"[^>]*>([\s\S]*?)<\/p>/g)].map((m) => [m[2] === "status" ? "save" : m[3], { text: dec(m[4]), error: m[1].includes("--error"), at: m.index }]));
    Object.assign(shown, { url: "https://agent.example.test/x", status: null, at: "save" });
    assert.deepEqual(Object.values(lines(page(l))).map((x) => x.text), ["", "", "", ""], `${l}: silent at rest`);
    const said = (voxMessages(l).Vox as unknown as { account: { agent: { refused: { generic: string } } } }).account.agent.refused.generic;
    for (const where of ["switch", "secret", "save", "delete"] as const) {
      Object.assign(shown, { status: { kind: "refused", refused: "generic" }, at: where });
      const html = page(l);
      const got = lines(html);
      assert.deepEqual(Object.entries(got).filter(([, x]) => x.text).map(([k, x]) => [k, x.text, x.error]), [[where, said, true]], `${l} ${where}: that line only`);
      const [sw, rows, bar, del] = [html.indexOf('role="switch"'), html.indexOf("vx-panel__rows"), html.indexOf("data-save-bar"), html.indexOf("data-delete=")];
      assert.ok(sw < got.switch.at! && got.switch.at! < rows, `${l}: under the switch, before the first field`);
      assert.ok(html.indexOf('data-state="set"') < got.secret.at! && got.secret.at! < bar, `${l}: under the secret`);
      assert.ok(bar < got.save.at! && del < got.delete.at!, `${l}: under « Enregistrer », under the delete`);
    }
    Object.assign(shown, { status: { kind: "refused", refused: "signed_out" }, at: "switch" });
    assert.match(/data-answer="switch"[^>]*>([\s\S]*?)<\/p>/.exec(page(l))![1], /data-sign-in-again/, `${l}: the way back in comes with it`);
  }
  console.log("vox-answer-near-button: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
