// What is typed on an agent's page, or in the set-up before its agent exists, and not saved is still there after Back (npx tsx scripts/tests/vox-unsaved-memory.test.ts).
// The page (AgentEditor + « Voix et style ») is mounted with the real react-dom, left (unmounted, as the app does on Back)
// and mounted again. The line and « Les annuler »; nothing put back over a newer saved version, for another account, after
// a save, « Quitter » or a sign-out; the one-time secret never kept; no browser storage. Mock data only, no network.
import "./lib/voice-order-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module from "node:module";
import { join } from "node:path";

import type { BrowserVoiceView } from "../../lib/voice/connector-voice-view";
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
(Object.getPrototypeOf(doc.createElement("div")) as { focus: () => void }).focus = function (this: FakeElement) {
  doc.activeElement = this;
};
Object.assign(Object.getPrototypeOf(doc.createElement("div")), {
  reset() {},
  showModal(this: { open: boolean }) {
    this.open = true;
  },
  close(this: { open: boolean }) {
    this.open = false;
  },
});
(globalThis as Record<string, unknown>).HTMLDialogElement = class {};
(globalThis as Record<string, unknown>).FormData = class {};
// The page's own window listeners: « Quitter » is pressed through the guard's.
const onWindow: Record<string, Set<(e: unknown) => void>> = {};
const g = globalThis as unknown as Record<string, unknown>;
g.addEventListener = (t: string, f: (e: unknown) => void) => (onWindow[t] ??= new Set()).add(f);
g.removeEventListener = (t: string, f: (e: unknown) => void) => onWindow[t]?.delete(f);

const SECRET = "mock-one-time-value";
const VIEW = {
  profile: { voiceId: "liat" },
  engineTag: "mock-tag",
  display: { controls: [], languages: [{ code: "fr", isDefault: true }, { code: "en", isDefault: false }] },
} as unknown as BrowserVoiceView;
const CHOICE = {
  current: "liat",
  options: [
    { slug: "liat", label: "Liat", gender: "f" as const, recommended: true },
    { slug: "noam", label: "Noam", gender: "m" as const, recommended: true },
  ],
};

async function main() {
  const req = Module.createRequire(import.meta.url);
  const { act, createElement: h } = req("react") as typeof import("react");
  const { createRoot } = req("react-dom/client") as typeof import("react-dom/client");
  const { AppRouterContext } = req("next/dist/shared/lib/app-router-context.shared-runtime") as typeof import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { VoxIntlProvider } = req("../../components/vox/VoxIntlProvider") as typeof import("../../components/vox/VoxIntlProvider");
  const { voxMessages } = req("../../components/vox/i18n") as typeof import("../../components/vox/i18n");
  const { ToastProvider } = req("../../components/vox/Toast") as typeof import("../../components/vox/Toast");
  const { AgentEditor } = req("../../components/vox/AgentEditor") as typeof import("../../components/vox/AgentEditor");
  const { AgentWizard } = req("../../components/vox/AgentWizard") as typeof import("../../components/vox/AgentWizard");
  const { SignOutForm } = req("../../components/vox/SignOutForm") as typeof import("../../components/vox/SignOutForm");
  const { VoxVoiceSection } = req("../../components/voice-module-adapters/VoxVoiceSection") as typeof import("../../components/voice-module-adapters/VoxVoiceSection");
  const memory = req("../../components/vox/unsaved-memory") as typeof import("../../components/vox/unsaved-memory");

  // ── 1. The memory alone ──
  const k = (account: string | null, of = "agent:1") => ({ account, of });
  memory.keepUnsaved(k("a"), "v1", { x: 1 });
  assert.deepEqual(memory.unsavedFor(k("a"), "v1"), { x: 1 });
  assert.equal(memory.unsavedFor(k("a", "agent:2"), "v1"), null, "another agent");
  assert.equal(memory.unsavedFor(k("b"), "v1"), null, "another account");
  assert.equal(memory.unsavedFor(k("a"), "v2"), null, "another saved version");
  assert.equal(memory.unsavedFor(k("a"), "v1"), null, "…and the outdated entry is gone for good");
  memory.keepUnsaved(k("a"), "v1", 1);
  memory.keepUnsaved(k("b"), "v1", 2);
  assert.ok(!memory.unsavedText().includes('"a"'), "another account keeps something: the first one's is emptied");
  memory.forgetAllUnsaved();
  memory.keepUnsaved(k(null), "v1", 3);
  assert.equal(memory.unsavedText(), "[]", "no known account: nothing kept");
  for (const f of ["components/vox/unsaved-memory.ts", "components/vox/UnsavedKept.tsx", "components/vox/SignOutForm.tsx"])
    assert.doesNotMatch(readFileSync(join(ROOT, f), "utf8"), /localStorage|sessionStorage|indexedDB|document\.cookie|fetch\(/, `${f}: this page's memory only`);
  for (const f of ["components/vox/AppShell.tsx", "components/vox/Shell.tsx"]) {
    const src = readFileSync(join(ROOT, f), "utf8");
    assert.ok(src.includes("<SignOutForm ") && !/<form action=\{(p\.)?signOutAction\}/.test(src), `${f}: every sign-out empties it`);
  }

  // ── 2. The page ──
  const AGENT = { id: "agent-1", name: "atelier", derived: false, number: "+33199000001", numberLine: "own", mainNumber: null, state: "online", pill: "online", setupLine: null, resume: false, unreachable: false, mode: "lead", enabled: true, secretSet: true, deletable: true, deleteReleasesNumber: false, lastCallAt: null, lastTestAt: null, lastTestOk: null };
  const view = (ifMatch: string): BrowserVoiceView => ({ ...VIEW, ifMatch });
  const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
  let answer: () => Response = () => new Response("{}", { status: 500 });
  const sent: string[] = [];
  globalThis.fetch = (async (_u: string, init?: RequestInit) => {
    sent.push(String(init?.body ?? ""));
    return answer();
  }) as unknown as typeof fetch;

  for (const l of ["fr", "en"] as const) {
    const words = voxMessages(l).Vox.account.agent.unsavedKept;
    const open = async (o: { name?: string; ifMatch?: string; account?: string; write?: boolean } = {}) => {
      const accountId = o.account ?? "account-a", write = o.write ?? true;
      const host = doc.createElement("div") as unknown as FakeElement;
      doc.body.appendChild(host as never);
      const root = createRoot(host as never);
      const section = h(VoxVoiceSection, { locale: l, connectorId: "agent-1", accountId, target: { viewer: "tenant" }, view: view(o.ifMatch ?? "voice-v1"), voiceChoice: CHOICE, samples: {}, write } as never);
      const page = h(AgentEditor, { locale: l, timeZone: "Europe/Paris", agent: { ...AGENT, name: o.name ?? "atelier" }, write, accountId, lastCallText: null, lastTestText: null, savedUrl: "https://agent.example.test/x", voiceChoice: null, voiceStyle: section } as never);
      await act(async () => root.render(h(AppRouterContext.Provider, { value: router as never }, h(VoxIntlProvider, { locale: l, messages: voxMessages(l) } as never, h(ToastProvider, null as never, page)))));
      const one = (s: string) => host.querySelector(s);
      const settle = (go: () => void) =>
        act(async () => {
          go();
          await new Promise((r) => setTimeout(r, 15));
        });
      const nameField = () => host.all().find((e) => e.tagName === "input" && (e.getAttribute("id") ?? "").endsWith("-name")) as FakeElement & { value: string };
      const cards = () => host.querySelectorAll("button").filter((b) => b.getAttribute("role") === "radio" && b.closest?.("[data-voice-card]"));
      return {
        host,
        name: () => nameField().value,
        type: (v: string) =>
          settle(() => {
            nameField().value = v;
            fire(nameField(), "input");
          }),
        voice: () => cards().findIndex((b) => b.getAttribute("aria-checked") === "true"),
        pick: (i: number) => settle(() => fire(cards()[i], "click")),
        line: () => one("[data-unsaved-kept]"),
        savable: () => one("[data-save-all]")!.getAttribute("aria-disabled") !== "true",
        press: (s: string) => settle(() => fire(one(s)!, "click")),
        settle,
        leave: () =>
          act(async () => {
            root.unmount();
            (host as unknown as { parentNode: { removeChild(n: unknown): void } }).parentNode.removeChild(host);
          }),
      };
    };
    const none = async (o: Parameters<typeof open>[0], name: string, why: string) => {
      const p = await open(o);
      assert.ok(p.name() === name && !p.line() && !p.savable(), `${l}: ${why}`);
      await p.leave();
    };

    let p = await open();
    const v0 = p.voice(), v1 = v0 === 0 ? 1 : 0;
    await p.type("atelier 2");
    await p.pick(v1);
    assert.equal(p.voice(), v1, `${l}: a voice picked`);
    assert.equal(p.line(), null, `${l}: no line while still on the page`);
    await p.leave();
    p = await open();
    assert.deepEqual([p.name(), p.voice(), p.savable()], ["atelier 2", v1, true], `${l}: both halves put back, unsaved`);
    assert.ok(p.line()!.textContent!.includes(words.line) && p.line()!.textContent!.includes(words.discard), `${l}: said`);
    await p.press("[data-unsaved-discard]");
    assert.deepEqual([p.name(), p.voice(), p.savable(), p.line()], ["atelier", v0, false, null], `${l}: « ${words.discard} »: the saved values, no line`);
    assert.equal((doc.activeElement as FakeElement).tagName, "h1", `${l}: the keyboard's place on the agent's name`);
    assert.equal(memory.unsavedText(), "[]", `${l}: nothing kept any more`);
    await p.leave();
    await none({}, "atelier", "cancelled: nothing comes back");

    // The voice alone, put back, is really what a save sends.
    p = await open();
    await p.pick(v1);
    await p.leave();
    p = await open();
    assert.ok(p.savable() && p.line(), `${l}: the voice alone: put back, can be saved`);
    sent.length = 0;
    await p.press("[data-save-all]");
    assert.deepEqual(sent.map((b) => JSON.parse(b).profile), [{ voiceId: CHOICE.options[v1].slug }], `${l}: …and the save sends it`);
    assert.ok(p.line(), `${l}: refused: still unsaved, still said`);
    await p.leave();
    memory.forgetAllUnsaved();

    // Its saved version moved, or the agent's: only what still fits is put back.
    p = await open();
    await p.type("atelier 3");
    await p.pick(v1);
    await p.leave();
    p = await open({ ifMatch: "voice-v2" });
    assert.deepEqual([p.name(), p.voice(), !!p.line()], ["atelier 3", v0, true], `${l}: the voice changed elsewhere: only the name is put back`);
    await p.leave();
    await none({ name: "ailleurs", ifMatch: "voice-v2" }, "ailleurs", "the agent changed elsewhere: nothing, no line");
    await none({ ifMatch: "voice-v2" }, "atelier", "…and not later either");

    // Another account, a page that may not write, a sign-out.
    p = await open();
    await p.type("atelier 4");
    await p.leave();
    await none({ account: "account-b" }, "atelier", "another account");
    p = await open({ write: false });
    assert.equal(p.line(), null, `${l}: read only: no line`);
    await p.leave();
    p = await open();
    await p.leave();
    memory.forgetAllUnsaved();
    p = await open();
    await p.type("atelier 5");
    await p.leave();
    const out = doc.createElement("div") as unknown as FakeElement;
    doc.body.appendChild(out as never);
    const outRoot = createRoot(out as never);
    await act(async () => outRoot.render(h(SignOutForm, { action: async () => {}, className: "x", children: null })));
    await act(async () => fire(out.querySelectorAll("form")[0], "submit"));
    await act(async () => outRoot.unmount());
    await none({}, "atelier", "signed out");

    // « Quitter »: given up. The click on a leaving button is the guard's, as on the page.
    p = await open();
    await p.type("atelier 5b");
    const leaving = { ...{ click() {} }, hasAttribute: (n: string) => n === "data-leaves-page", closest: () => leaving } as never as { click(): void };
    await p.settle(() => onWindow.click.forEach((f) => f({ target: leaving, button: 0, preventDefault() {}, stopPropagation() {} })));
    assert.ok(memory.unsavedText().includes("atelier 5b"), `${l}: asked, not answered yet: still kept`);
    await p.press("[data-leave-go]");
    assert.equal(memory.unsavedText(), "[]", `${l}: « Quitter »: nothing kept`);
    await p.leave();
    await none({}, "atelier", "given up");

    // A save, then a one-time secret: neither is kept.
    p = await open();
    await p.type("atelier 6");
    answer = () => new Response(JSON.stringify({ connector: { ...AGENT, name: "atelier 6" }, generatedSecret: SECRET }), { status: 200 });
    await p.press("[data-save-all]");
    assert.equal(memory.unsavedText(), "[]", `${l}: saved: nothing kept`);
    await p.type("atelier 7");
    await p.settle(() => fire(p.host.querySelectorAll("button").find((b) => b.textContent === voxMessages(l).Vox.kit.regenerate)!, "click"));
    await p.press("[data-regenerate-confirm]");
    assert.ok(p.host.querySelector('[data-state="revealed"]')?.textContent?.includes(SECRET), `${l}: the new secret is on screen`);
    assert.ok(memory.unsavedText().includes("atelier 7") && !memory.unsavedText().includes(SECRET), `${l}: the draft is kept, the secret never is`);
    await p.leave();
    memory.forgetAllUnsaved();
  }

  // ── 3. The set-up, before its agent exists ──
  const OWN = "https://agent.example.test/own";
  for (const l of ["fr", "en"] as const) {
    const words = voxMessages(l).Vox.account.agent.unsavedKept;
    const open = async (o: { account?: string; voices?: typeof CHOICE; resume?: object } = {}) => {
      const host = doc.createElement("div") as unknown as FakeElement;
      doc.body.appendChild(host as never);
      const root = createRoot(host as never);
      const wizard = h(AgentWizard, { locale: l, numbersOpen: false, allowedPorts: [443], resume: null, supportEmail: null, supportUrl: null, voiceChoice: CHOICE, sampleAgent: true, accountId: "account-a", ...(o.account ? { accountId: o.account } : {}), ...(o.voices ? { voiceChoice: o.voices } : {}), ...(o.resume ? { resume: o.resume } : {}) } as never);
      await act(async () => root.render(h(AppRouterContext.Provider, { value: router as never }, h(VoxIntlProvider, { locale: l, messages: voxMessages(l) } as never, h(ToastProvider, null as never, wizard)))));
      const settle = (go: () => void) =>
        act(async () => {
          go();
          await new Promise((r) => setTimeout(r, 15));
        });
      const field = (end: string) => host.all().find((e) => e.tagName === "input" && (e.getAttribute("id") ?? "").endsWith(end)) as (FakeElement & { value: string }) | undefined;
      const radio = (v: string) => host.all().find((e) => e.tagName === "input" && (e.getAttribute("value") === v || e.value === v)) as FakeElement & { checked: boolean };
      return {
        name: () => field("-name")?.value,
        url: () => field("-url")?.value,
        type: (end: string, v: string) =>
          settle(() => {
            field(end)!.value = v;
            fire(field(end)!, "input");
          }),
        choose: (v: string) =>
          settle(() => {
            radio(v).checked = true;
            fire(radio(v), "click");
          }),
        line: () => host.querySelector("[data-unsaved-kept]"),
        step: () => host.querySelector("[data-step]")!.getAttribute("data-step"),
        press: (s: string) => settle(() => fire(host.querySelector(s)!, "click")),
        leave: () => act(async () => root.unmount()),
      };
    };
    let p = await open();
    await p.leave();
    assert.equal(memory.unsavedText(), "[]", `${l} set-up: nothing typed, nothing kept`);
    p = await open();
    await p.type("-name", "accueil");
    await p.choose("own");
    await p.type("-url", OWN);
    assert.equal(p.line(), null, `${l} set-up: no line while still there`);
    await p.leave();
    p = await open();
    assert.deepEqual([p.name(), p.url()], ["accueil", OWN], `${l} set-up: the name, the choice and the address put back`);
    assert.ok(p.line()!.textContent!.includes(words.line), `${l} set-up: said`);
    await p.press("[data-unsaved-discard]");
    assert.deepEqual([p.name(), p.url(), p.line()], ["", undefined, null], `${l} set-up: the empty form, the demo chosen as on arrival`);
    assert.equal((doc.activeElement as FakeElement).tagName, "h2", `${l} set-up: the keyboard's place on the step's title`);
    await p.leave();
    for (const [o, why] of [[{ account: "account-b" }, "another account"], [{ voices: { ...CHOICE, options: [CHOICE.options[0]] } }, "other voices offered since"]] as const) {
      p = await open();
      await p.type("-name", "accueil");
      await p.leave();
      p = await open(o as never);
      assert.ok(p.name() === "" && !p.line(), `${l} set-up: ${why}: the empty form`);
      await p.leave();
      memory.forgetAllUnsaved();
    }
    // Refused: kept. Created: nothing is, the secret least of all.
    p = await open();
    await p.type("-name", "accueil");
    await p.choose("own");
    await p.type("-url", OWN);
    answer = () => new Response("{}", { status: 500 });
    await p.press('[data-next="details"]');
    assert.ok(memory.unsavedText().includes("accueil"), `${l} set-up: refused: still kept`);
    answer = () => new Response(JSON.stringify({ connector: { ...AGENT, id: "agent-9", name: "accueil" }, generatedSecret: SECRET }), { status: 201 });
    await p.press('[data-next="details"]');
    assert.equal(memory.unsavedText(), "[]", `${l} set-up: created: nothing kept`);
    await p.type("-name", "accueil 2");
    assert.equal(memory.unsavedText(), "[]", `${l} set-up: once the agent exists, not kept here any more`);
    await p.leave();
    p = await open();
    assert.ok(p.name() === "" && !p.line(), `${l} set-up: the next one starts empty`);
    await p.leave();
  }
  assert.deepEqual(DOM_ERRORS, [], "no error while rendering");
  console.log("vox-unsaved-memory: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
