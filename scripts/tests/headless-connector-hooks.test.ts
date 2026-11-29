// The headless connector hooks (V1): useConnectors, useClientAgentEditor and
// useClientAgentSettings hold ALL the state, effects and requests of the
// connectors list and the "Votre agent IA" editor; ConnectorsPanel and
// ClientAgentBrick only draw them. This file drives the REAL hooks (through
// ./fixtures/headless-hooks/hook-runtime.ts, no DOM) with a fake fetch:
//   1. Every scenario (./fixtures/headless-hooks/scenarios.ts), tenant and
//      admin, sends EXACTLY the requests origin/main sent before the hooks
//      existed (./fixtures/headless-hooks/requests-main.json, captured by a
//      browser clicking the real page of a production build of main, with the
//      same steps and the same mocked answers): URLs, methods, bodies,
//      ?asUserId, order. Plus each request's exact `init` (cache, headers).
//   2. What each scenario leaves on screen, as data: the switched card, the
//      note, the editor, the handed-off secret, the save's state.
//   3. The effects: the #client-agent hash opens and scrolls; the leave-page
//      guard follows the dirty state; a preview makes no request.
//   4. A secret is never written to storage, the URL or a log.
// Mock data only; nothing is reached.
// Run with:  npx tsx scripts/tests/headless-connector-hooks.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { useClientAgentEditor, useClientAgentSettings, type UseClientAgentEditor } from "../../components/bricks/client-agent/use-client-agent-editor";
import { EDITOR_HASH, LEGACY_ID, useConnectors, type UseConnectors } from "../../components/connectors/use-connectors";
import { PREVIEW_CLIENT_AGENT } from "../../lib/preview-samples";
import { createRuntime, settle, type Mounted } from "./fixtures/headless-hooks/hook-runtime";
import {
  MOCK_AS_USER_ID,
  MOCK_EMPTY_USER_ID,
  MOCK_SERVER_GENERATED,
  PAGE_EMPTY,
  PAGE_LEGACY,
  SCENARIOS,
  SERVED_ON,
  mockAnswer,
  normalize,
  type Recorded,
  type Scenario,
} from "./fixtures/headless-hooks/scenarios";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const MAIN = JSON.parse(read("scripts/tests/fixtures/headless-hooks/requests-main.json")) as { scenario: string; who: string; requests: Recorded[] }[];

// ── The browser the hooks see ──────────────────────────────────────────────
type Listener = (e: unknown) => void;
const listeners = new Map<string, Set<Listener>>();
const fakeWindow = {
  location: { hash: "" },
  setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms),
  clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  addEventListener: (type: string, fn: Listener) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type)!.add(fn);
  },
  removeEventListener: (type: string, fn: Listener) => listeners.get(type)?.delete(fn),
};
(globalThis as unknown as { window: typeof fakeWindow }).window = fakeWindow;
// Storage that records any use: a secret must never land there.
const storageTouched: string[] = [];
function spyStorage(name: string) {
  return new Proxy(
    {},
    {
      get(_t, k) {
        storageTouched.push(`${name}.${String(k)}`);
        return () => null;
      },
      set(_t, k) {
        storageTouched.push(`${name}.${String(k)}=`);
        return true;
      },
    },
  );
}
for (const n of ["localStorage", "sessionStorage"]) Object.defineProperty(globalThis, n, { value: spyStorage(n), configurable: true });

// ── The fake fetch ──────────────────────────────────────────────────────────
type Sent = Recorded & { init: Record<string, unknown> };
let sent: Sent[] = [];
let answerFor: (method: string, path: string, body: unknown) => { status: number; json: unknown } = () => ({ status: 500, json: null });
globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
  const url = String(input);
  const method = init.method ?? "GET";
  const headers = (init.headers ?? {}) as Record<string, string>;
  const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
  sent.push({ method, url, contentType: headers["Content-Type"] ?? null, body, init: { ...init } });
  const a = answerFor(method, new URL(url, "http://x").pathname, body);
  return new Response(JSON.stringify(a.json), { status: a.status, headers: { "content-type": "application/json" } });
}) as typeof fetch;

// ── The page as ConnectorsPanel + ClientAgentBrick compose the hooks ─────────
type Tree = {
  panel: Mounted<UseConnectors>;
  editor: () => Mounted<UseClientAgentEditor> | null;
  settings: () => Mounted<ReturnType<typeof useClientAgentSettings>> | null;
  scrolled: () => number;
};

function mountPage(page: typeof PAGE_LEGACY, asUserId: string | null): Tree {
  let editor: (Mounted<UseClientAgentEditor> & { render: () => void }) | null = null;
  let settings: (Mounted<ReturnType<typeof useClientAgentSettings>> & { render: () => void }) | null = null;
  let editorKey = -1;
  let scrolled = 0;
  const element = { scrollIntoView: () => scrolled++ };
  const rt = createRuntime(() => {
    panel.render();
    reconcile();
  });
  // The editor: mounted while open, remounted when its key changes (ConnectorsPanel's
  // `{editorOpen && <div ref={editorRef}><ClientAgentBrick key={editorKey} …/></div>}`).
  const reconcile = () => {
    const p = panel.result;
    p.editorRef.current = p.editorOpen ? (element as unknown as HTMLDivElement) : null;
    if (p.editorOpen && editor && editorKey === p.editorKey) editor.render();
    else if (p.editorOpen) {
      settings?.unmount();
      editor?.unmount();
      settings = null;
      editorKey = p.editorKey;
      editor = rt.mount(useClientAgentEditor, () => ({ asUserId, onSaved: panel.result.onSaved, initialGenerated: panel.result.handoff }));
    } else if (editor) {
      settings?.unmount();
      editor.unmount();
      editor = settings = null;
    }
    // The row's settings: drawn once the brick has loaded and the server says it shows.
    const e = editor?.result;
    if (e && e.served && e.tools && e.base && e.visible) {
      if (settings) settings.render();
      else
        settings = rt.mount(useClientAgentSettings, () => {
          const r = editor!.result;
          return {
            tools: r.tools!,
            storedUrl: r.served!.tools.clientAgent?.url ?? "",
            onChange: r.change,
            asUserId,
            sampleTest: undefined,
            generated: r.generated,
            onGeneratedDone: r.clearGenerated,
          };
        });
    } else if (settings) {
      settings.unmount();
      settings = null;
    }
  };
  const panel = rt.mount(useConnectors, () => ({ page, asUserId, initialEditorOpen: false }));
  reconcile();
  return { panel, editor: () => editor, settings: () => settings, scrolled: () => scrolled };
}

async function run(s: Scenario, who: "tenant" | "admin") {
  const asUserId = who === "admin" ? (s.start === "empty" ? MOCK_EMPTY_USER_ID : MOCK_AS_USER_ID) : null;
  sent = [];
  answerFor = (m, p, b) => mockAnswer(s, m, p, b);
  const tree = mountPage(s.start === "empty" ? PAGE_EMPTY : PAGE_LEGACY, asUserId);
  await settle();
  const P = () => tree.panel.result;
  const E = () => tree.editor()!.result;
  const S = () => {
    const st = tree.settings();
    assert.ok(st, `${s.name}: the editor's settings are drawn`);
    return st.result;
  };
  for (const step of s.steps) {
    if (step === "toggleOff") void P().toggle(LEGACY_ID, false);
    else if (step === "toggleOn") void P().toggle(LEGACY_ID, true);
    else if (step === "cardTest") void P().test(LEGACY_ID);
    else if (step === "edit") P().edit(LEGACY_ID);
    else if (step === "add") P().openEditor();
    else if (step === "close") P().closeEditor();
    else if (step.startsWith("url:")) S().setUrl(step.slice(4));
    else if (step.startsWith("mode:")) S().setMode(step.slice(5) as "lead" | "voice");
    else if (step === "regenerate") S().requestSecret();
    else if (step === "confirmYes") {
      assert.ok(S().confirming, `${s.name}: the confirmation is open`);
      S().generate();
    } else if (step === "remove") S().removeSecret();
    // The markup's "Annuler": the removal's (keep the stored secret) or the new box's.
    else if (step === "undo") (S().secret === "removing" ? S().keepStoredSecret : S().undoNew)();
    else if (step === "brickTest") {
      assert.ok(!S().testBlocked && S().test !== "running", `${s.name}: the test button is enabled`);
      void S().runTest();
    } else if (step === "save") {
      assert.ok(E().dirty && !E().saving, `${s.name}: the save button is enabled`);
      void E().save();
    } else throw new Error(`unknown step ${step}`);
    await settle();
  }
  return { tree, asUserId };
}

const INIT = {
  connectors: { cache: "no-store" },
  toolsGet: ["signal", "cache"],
  json: (method: string, body: string) => ({ method, headers: { "Content-Type": "application/json" }, body }),
};

const main = async () => {
  // ── 1. The request sequences, as origin/main sent them ───────────────────
  assert.equal(MAIN.length, SCENARIOS.length * 2, "the capture covers every scenario, tenant and admin");
  for (const s of SCENARIOS) {
    for (const who of ["tenant", "admin"] as const) {
      const { tree } = await run(s, who);
      const want = MAIN.find((m) => m.scenario === s.name && m.who === who);
      assert.ok(want, `${s.name} ${who}: captured on main`);
      assert.deepEqual(
        sent.map((r) => normalize({ method: r.method, url: r.url, contentType: r.contentType, body: r.body })),
        want.requests,
        `${s.name} ${who}: the same requests, bodies and order as origin/main`,
      );
      // The exact init of every request (what a browser capture cannot see).
      for (const r of sent) {
        const path = new URL(r.url, "http://x").pathname;
        if (path === "/api/dashboard/connectors") assert.deepEqual(r.init, INIT.connectors, `${s.name}: connectors GET init`);
        else if (r.method === "GET") {
          assert.deepEqual(Object.keys(r.init), INIT.toolsGet, `${s.name}: tools GET init`);
          assert.equal(r.init.cache, "no-store");
          assert.ok(r.init.signal instanceof AbortSignal);
        } else assert.deepEqual(r.init, INIT.json(r.method, r.init.body as string), `${s.name}: ${r.method} init`);
      }
      // ── 2. What it leaves on screen, as data ──────────────────────────────
      const p = tree.panel.result;
      const card = p.page.connectors.find((c) => c.id === LEGACY_ID);
      const ed = tree.editor()?.result;
      if (s.name === "switch-off") {
        assert.deepEqual([card?.enabled, card?.state], [false, "off"], "OFF: the switched card stays (no read)");
        assert.equal(p.busy, false);
        assert.equal(p.note, null);
        assert.equal(p.editorOpen, false);
      }
      if (s.name === "switch-off-on" || s.name === "switch-on-generated") {
        assert.deepEqual(p.page, JSON.parse(JSON.stringify(PAGE_LEGACY)), "ON: the server's page (re-read)");
        assert.equal(p.busy, false);
      }
      if (s.name === "switch-off-on") {
        assert.equal(p.handoff, null);
        assert.equal(p.editorOpen, false, "no secret: the editor stays closed");
        assert.equal(p.editorKey, 2, "each switch remounts the editor");
      }
      if (s.name === "switch-on-generated") {
        assert.equal(p.handoff, MOCK_SERVER_GENERATED, "handed to the editor");
        assert.equal(p.editorOpen, true, "the editor opens on a generated secret");
        assert.equal(tree.scrolled(), 1, "and scrolls to it");
        assert.equal(ed?.generated, MOCK_SERVER_GENERATED, "the editor's one-time box has it");
        assert.equal(tree.settings()?.result.shown, MOCK_SERVER_GENERATED, "shown");
        assert.ok(!JSON.stringify(ed?.served).includes(MOCK_SERVER_GENERATED), "never kept in served");
        tree.settings()!.result.copiedDone();
        await settle();
        assert.equal(tree.editor()?.result.generated, null, "C'est copié: gone");
        assert.equal(tree.settings()?.result.shown, null);
        tree.panel.result.closeEditor();
        await settle();
        assert.deepEqual([tree.panel.result.editorOpen, tree.panel.result.handoff], [false, null], "closing forgets it");
      }
      if (s.name === "switch-refused") {
        assert.deepEqual(p.note, { kind: "switch", refused: "disabled" });
        assert.deepEqual([card?.enabled, card?.state], [true, "online"], "refused: the card is unchanged");
        assert.equal(p.busy, false);
      }
      if (s.name === "card-test") assert.deepEqual(p.note, { kind: "test", words: { key: "ok", ms: 42 } });
      if (s.name === "edit-save" || s.name === "edit-remove-save" || s.name === "empty-add-save" || s.name === "edit-regenerate-test-save") {
        assert.equal(ed?.dirty, false);
        assert.equal(ed?.error, null);
        assert.ok(ed?.savedAt instanceof Date, "saved: the time");
        assert.deepEqual(ed?.tools, SERVED_ON.tools, "the server's answer");
        assert.deepEqual(p.page, JSON.parse(JSON.stringify(s.start === "empty" ? PAGE_EMPTY : PAGE_LEGACY)), "onSaved: the list re-read");
      }
      if (s.name === "edit-regenerate-test-save") {
        const st = tree.settings()!.result;
        assert.deepEqual(st.test, { key: "ok", ms: 42 });
        assert.ok(st.shown && /^[A-Za-z0-9_-]{43}$/.test(st.shown), "the box keeps the new secret after the save, until copied");
      }
      if (s.name === "edit-save-generated") {
        assert.equal(ed?.generated, MOCK_SERVER_GENERATED, "the save's answer: the server's secret, once");
        assert.equal(tree.settings()?.result.shown, MOCK_SERVER_GENERATED, "in the one-time box");
        assert.ok(!JSON.stringify(ed?.served).includes(MOCK_SERVER_GENERATED), "never kept in served");
        assert.equal(ed?.dirty, false);
      }
      if (s.name === "edit-test") assert.deepEqual(tree.settings()?.result.test, { key: "ok", ms: 42 });
      if (s.name === "edit-save-refused") {
        assert.deepEqual([ed?.error, ed?.refused, ed?.dirty, ed?.savedAt], ["saveError", "unsafeUrl", true, null], "refused: the draft stays");
        assert.equal(ed?.tools?.clientAgent.url, "https://agent.example.test/v3");
      }
      if (s.name === "edit-close-reopen") assert.equal(p.editorOpen, true);
      tree.editor()?.unmount();
      tree.panel.unmount();
    }
  }
  console.log(`ok: ${SCENARIOS.length * 2} scenario runs send exactly origin/main's requests`);

  // ── 3a. A toggle while busy is ignored (one PUT); a card that is not the legacy one has no route
  {
    sent = [];
    const s = SCENARIOS.find((x) => x.name === "switch-off-on")!;
    answerFor = (m, p, b) => mockAnswer(s, m, p, b);
    const tree = mountPage(PAGE_LEGACY, null);
    void tree.panel.result.toggle(LEGACY_ID, false);
    await Promise.resolve();
    tree.panel.result.toggle(LEGACY_ID, false); // still busy: the same render's callback
    void tree.panel.result.toggle("c-1", true);
    void tree.panel.result.test("c-1");
    tree.panel.result.edit("c-1");
    await settle();
    assert.equal(sent.length, 1, "busy: one PUT; other cards: nothing");
    assert.equal(tree.panel.result.editorOpen, false);
    assert.equal(tree.panel.result.cardMode({ id: LEGACY_ID, derived: true }), "live");
    assert.equal(tree.panel.result.cardMode({ id: LEGACY_ID, derived: false }), "soon");
    assert.equal(tree.panel.result.cardMode({ id: "c-1", derived: true }), "soon");
    tree.panel.unmount();
  }

  // ── 3b. The editor's anchor opens and scrolls; the leave-page guard follows dirty
  {
    sent = [];
    answerFor = (m, p, b) => mockAnswer(SCENARIOS[0], m, p, b);
    fakeWindow.location.hash = EDITOR_HASH;
    const tree = mountPage(PAGE_LEGACY, null);
    assert.equal(tree.panel.result.editorOpen, false, "not in the first render (server and browser agree)");
    await settle();
    fakeWindow.location.hash = "";
    assert.equal(tree.panel.result.editorOpen, true, "#client-agent opens the editor");
    assert.equal(tree.scrolled(), 1, "and scrolls to it once");
    assert.deepEqual(sent.map((r) => `${r.method} ${r.url}`), ["GET /api/dashboard/tools"], "the editor loads");
    assert.equal(listeners.get("beforeunload")?.size ?? 0, 0, "clean: no guard");
    tree.settings()!.result.setMode("voice");
    await settle();
    assert.equal(listeners.get("beforeunload")?.size, 1, "dirty: the guard");
    const ev = { prevented: false, returnValue: "x", preventDefault() { this.prevented = true; } };
    for (const l of listeners.get("beforeunload")!) l(ev);
    assert.deepEqual([ev.prevented, ev.returnValue], [true, ""]);
    void tree.editor()!.result.save();
    await settle();
    assert.equal(listeners.get("beforeunload")?.size ?? 0, 0, "saved: the guard is gone");
    tree.editor()!.unmount();
    tree.panel.unmount();
  }

  // ── 3c. A preview makes no request: no load, no save, no test
  {
    sent = [];
    const rt = createRuntime(() => {
      ed.render();
      st.render();
    });
    const ed = rt.mount(useClientAgentEditor, () => ({ sample: { served: PREVIEW_CLIENT_AGENT, test: { key: "ok" as const, ms: 412 } } }));
    const st = rt.mount(useClientAgentSettings, () => ({
      tools: ed.result.tools!,
      storedUrl: ed.result.served!.tools.clientAgent.url,
      onChange: ed.result.change,
      sampleTest: { key: "ok" as const, ms: 412 },
      generated: null,
    }));
    await settle();
    assert.equal(ed.result.preview, true);
    assert.equal(ed.result.visible, true);
    assert.deepEqual(st.result.test, { key: "ok", ms: 412 }, "the sample line");
    st.result.setUrl("https://agent.example.test/preview");
    await settle();
    void ed.result.save();
    void st.result.runTest();
    await settle();
    assert.equal(sent.length, 0, "preview: no request at all");
    ed.unmount();
    st.unmount();
  }

  // ── 3d. Nothing to test: said without a request
  {
    sent = [];
    const tools = { ...SERVED_ON.tools, clientAgent: { ...SERVED_ON.tools.clientAgent, url: "  " } };
    const rt = createRuntime(() => st.render());
    const st = rt.mount(useClientAgentSettings, () => ({ tools, storedUrl: "", onChange() {}, generated: null }));
    await st.result.runTest();
    await settle();
    assert.deepEqual(st.result.test, { key: "no_agent_url" });
    assert.equal(sent.length, 0);
    st.unmount();
  }

  // ── 4. Secrets: never storage, the URL or a log ───────────────────────────
  assert.deepEqual(storageTouched, [], "no storage was touched at run time");
  for (const f of ["components/connectors/use-connectors.ts", "components/bricks/client-agent/use-client-agent-editor.ts"]) {
    const src = read(f);
    assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB|document\.cookie|caches\./, `${f}: no storage`);
    assert.doesNotMatch(src, /history\.(push|replace)State|location\.(hash|search|href)\s*=|router\.(push|replace)|useRouter|useSearchParams|URLSearchParams/, `${f}: no URL write`);
    assert.doesNotMatch(src, /console\./, `${f}: never logged`);
    // Headless: no markup, no copy (a .ts file: no JSX can hide in it).
    assert.ok(f.endsWith(".ts"), `${f}: no JSX`);
    assert.doesNotMatch(src, /createElement|className|useTranslations|getTranslations|from "next-intl"/, `${f}: no markup, no copy`);
  }
  // The components only draw: no request, no state of their own beyond markup ids.
  for (const f of ["components/connectors/ConnectorsPanel.tsx", "components/bricks/client-agent/ClientAgentBrick.tsx"]) {
    const src = read(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(src, /\bfetch\(|useState|useEffect|useMemo|useRef|connectorActions\(/, `${f}: markup only`);
  }
  console.log("ok: effects, preview, secrets");
};

main().then(
  () => console.log("headless-connector-hooks: OK"),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
