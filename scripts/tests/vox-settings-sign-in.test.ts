// « Votre session a expiré. Reconnectez-vous » in the settings, with the way back in beside it, as on the agent's page: a link
// to the sign-in page in a NEW tab, so what was typed stays and only the save is left to do. Both forms are mounted here
// with the real react-dom and get a 401, then another refusal (no link), then a 401 again and a save that goes through.
// Mock data only, no network. Run with:  npx tsx scripts/tests/vox-settings-sign-in.test.ts
import "./lib/voice-order-harness";

import assert from "node:assert/strict";
import Module from "node:module";

import { DOM_ERRORS, fire, installDom, type FakeElement } from "./lib/voice-states-dom";

const doc = installDom();
type Input = FakeElement & { value: string };
const nameOf = (e: FakeElement) => (e as unknown as { name?: string }).name || e.getAttribute("name");

async function main() {
  const req = Module.createRequire(import.meta.url);
  const { act, createElement: h } = req("react") as typeof import("react");
  const { createRoot } = req("react-dom/client") as typeof import("react-dom/client");
  const { AppRouterContext } = req("next/dist/shared/lib/app-router-context.shared-runtime") as typeof import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { VoxIntlProvider } = req("../../components/vox/VoxIntlProvider") as typeof import("../../components/vox/VoxIntlProvider");
  const { voxMessages } = req("../../components/vox/i18n") as typeof import("../../components/vox/i18n");
  const { PasswordChangeForm } = req("../../components/vox/PasswordChangeForm") as typeof import("../../components/vox/PasswordChangeForm");
  const { TimeZonePicker } = req("../../components/vox/TimeZonePicker") as typeof import("../../components/vox/TimeZonePicker");
  const router = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} };

  const real = { FormData: globalThis.FormData, fetch: globalThis.fetch };
  globalThis.FormData = class {
    constructor(private readonly el: FakeElement) {}
    get(name: string) {
      const i = this.el.querySelectorAll("input").find((e) => nameOf(e) === name);
      return i ? (i as Input).value : null;
    }
  } as unknown as typeof FormData;
  let answer: { status: number; body: unknown } = { status: 401, body: {} };
  const sent: string[] = [];
  globalThis.fetch = (async (_u: string, init?: RequestInit) => {
    sent.push(String(init?.body));
    return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  const EXPIRED = { status: 401, body: { error: "unauthorized" } };

  try {
    for (const l of ["fr", "en"] as const) {
      const settings = voxMessages(l).Vox.account.settings;
      const mount = async (node: ReturnType<typeof h>) => {
        const host = doc.createElement("div") as unknown as FakeElement;
        doc.body.appendChild(host as never);
        const root = createRoot(host as never);
        await act(async () => root.render(h(AppRouterContext.Provider, { value: router as never }, h(VoxIntlProvider, { locale: l, messages: voxMessages(l) } as never, node))));
        const links = () => host.querySelectorAll("a").filter((a) => a.getAttribute("data-sign-in-again") !== null);
        const settle = (go: () => void) =>
          act(async () => {
            go();
            await new Promise((r) => setTimeout(r, 20));
          });
        const checkLink = (sentence: string, what: string) => {
          const [a, ...more] = links();
          assert.ok(a && more.length === 0, `${l} ${what}: one link`);
          assert.equal(a.getAttribute("href"), `/${l}/connexion`, `${l} ${what}: nothing of the page in the address`);
          assert.equal(a.getAttribute("target"), "_blank", `${l} ${what}: a new tab, the form stays`);
          assert.ok(a.parentElement?.textContent?.startsWith(sentence), `${l} ${what}: beside its sentence`);
          assert.equal(a.parentElement?.getAttribute("role"), "alert", `${l} ${what}: said aloud`);
        };
        return { host, links, settle, checkLink, end: () => act(async () => root.unmount()) };
      };

      {
        const f = await mount(h(PasswordChangeForm, { locale: l }));
        const input = (n: string) => f.host.querySelectorAll("input").find((e) => nameOf(e) === n) as Input;
        const typed = { current: "mock-current-1", password: "Mock-next-2026!", confirm: "Mock-next-2026!" };
        for (const [n, v] of Object.entries(typed)) input(n).value = v;
        const submit = () => f.settle(() => fire(f.host.querySelectorAll("form")[0], "submit"));
        answer = EXPIRED;
        await submit();
        f.checkLink(settings.password.errors.session, "password");
        for (const [n, v] of Object.entries(typed)) assert.equal(input(n).value, v, `${l} password: ${n} stays typed`);
        answer = { status: 500, body: {} };
        await submit();
        assert.equal(f.links().length, 0, `${l} password: no link after another refusal`);
        assert.equal(sent.at(-1), JSON.stringify({ password: typed.password, currentPassword: typed.current }), `${l} password: the same request goes again`);
        await f.end();
      }
      {
        const f = await mount(h(TimeZonePicker, { locale: l, stored: null, effective: "Europe/Paris", siteDefault: "Europe/Paris", zones: ["America/New_York", "Asia/Tokyo"], initialQuery: "tokyo" }));
        await f.settle(() => fire(f.host.querySelectorAll("li").find((e) => e.getAttribute("data-tz-option") === "Asia/Tokyo")!, "mousedown"));
        const save = () => f.settle(() => fire(f.host.querySelectorAll("button")[0], "click"));
        const query = () => (f.host.querySelectorAll("input")[0] as Input).value;
        answer = EXPIRED;
        await save();
        f.checkLink(settings.timeZone.errors.signed_out, "time zone");
        assert.equal(query(), "Asia/Tokyo", `${l} time zone: the choice stays`);
        answer = { status: 403, body: {} };
        await save();
        assert.equal(f.links().length, 0, `${l} time zone: no link after another refusal`);
        answer = { status: 200, body: { timeZone: "Asia/Tokyo", effective: "Asia/Tokyo" } };
        await save();
        assert.equal(sent.at(-1), JSON.stringify({ timeZone: "Asia/Tokyo" }), `${l} time zone: the kept choice is what is saved`);
        assert.ok(f.host.textContent?.includes(settings.timeZone.saved), `${l} time zone: saved`);
        await f.end();
      }
    }
    assert.deepEqual(DOM_ERRORS, [], "no error while rendering");
  } finally {
    globalThis.FormData = real.FormData;
    globalThis.fetch = real.fetch;
  }
  console.log("✓ settings, expired session: the sign-in link in a new tab, what was typed stays; no link after another refusal");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
