// Work that must not be lost on vox (walk-through 25/12, points 5, 6, 7): what is typed while a save runs stays typed
// and unsaved; a failed save keeps everything; an expired session says so, with a way to sign in that keeps the page;
// every agent request names the account of its page; a click that leaves with unsaved changes is held, no other.
// Mock data only, no network.   npx tsx scripts/tests/vox-lost-work.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { VOX_LOCALES } from "../../components/vox/locales";
import { voxMessages } from "../../components/vox/i18n";
import { leavingTarget } from "../../components/vox/LeaveGuard";
import { mountLeaveWarning, setLeaving } from "../../components/vox/leave-warning";
import { passwordChangeOutcome, passwordErrorField } from "../../components/vox/settings-client";
import { SignInAgain } from "../../components/vox/SignInAgain";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { connectorRefusal } from "../../lib/connectors/client/connector-requests";
import { createConnectorEditor, type EditableConnector } from "../../lib/connectors/client/connector-editor-store";
import { CLAIM_RETRY_SAME_KEY, claimRefusal, createRefusal, proposeRefusal } from "../../lib/connectors/client/wizard-requests";
import { createWizard } from "../../lib/connectors/client/wizard-store";
import { accountChanged, accountFetch, EXPECTED_ACCOUNT_HEADER } from "../../lib/connectors/expected-account";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const AGENT: EditableConnector = { id: "00000000-0000-4000-8000-000000000001", name: "avant", mode: "lead", enabled: true, derived: false, secretSet: true, state: "online", lastTestAt: null, lastTestOk: null };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A server whose answers wait for `answer`: what happens on the page meanwhile is the subject. */
function slowServer() {
  const waiting: ((r: Response) => void)[] = [];
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  const fetchImpl = (url: string, init?: RequestInit) => {
    sent.push({ url, body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {} });
    return new Promise<Response>((r) => waiting.push(r));
  };
  return { fetchImpl, sent, answer: (r: Response) => waiting.shift()!(r) };
}
const stored = (over: object) => ({ connector: { ...AGENT, ...over }, page: null });

async function main() {
  // ── 1. Typed while the save runs: kept, unsaved, sent by the next save ──
  {
    const s = slowServer();
    const ed = createConnectorEditor({ connector: AGENT, writable: true, fetchImpl: s.fetchImpl, saved: { url: "https://a.example.test/x" } });
    ed.setName("premier");
    const saving = ed.save();
    ed.setName("premier et la suite");
    ed.setUrl("https://b.example.test/x");
    ed.setAvatar("a1");
    ed.setMode("voice");
    s.answer(json(200, stored({ name: "premier" })));
    await saving;
    assert.deepEqual(s.sent[0].body, { name: "premier" });
    const g = ed.get();
    assert.deepEqual([g.draft.name, g.draft.url, g.draft.avatar, g.draft.mode], ["premier et la suite", "https://b.example.test/x", "a1", "voice"], "what was typed meanwhile is still there");
    assert.equal(g.base.name, "premier", "only what was sent counts as saved");
    assert.deepEqual([g.dirty, g.status], [true, null], "and the page says it is not saved, never « saved » beside it");
    const again = ed.save();
    s.answer(json(200, stored({ name: "premier et la suite", mode: "voice", avatar: "a1" })));
    await again;
    assert.deepEqual(s.sent[1].body, { name: "premier et la suite", avatar: "a1", url: "https://b.example.test/x", mode: "voice" }, "the next save sends it");
    assert.equal(ed.get().dirty, false);

    // Untouched fields take the server's word (a trimmed name), as before.
    ed.setName("  espace  ");
    const third = ed.save();
    s.answer(json(200, stored({ name: "espace", mode: "voice", avatar: "a1" })));
    await third;
    assert.deepEqual([ed.get().draft.name, ed.get().dirty], ["espace", false]);
    console.log("  ✓ typed while a save runs: name, address, picture, role kept and unsaved; the next save sends them");
  }

  // ── 2. A new secret: shown, and what is typed around it stays ──
  {
    const s = slowServer();
    const ed = createConnectorEditor({ connector: AGENT, writable: true, fetchImpl: s.fetchImpl });
    const rotating = ed.confirmRegenerate();
    ed.setName("pendant le secret");
    s.answer(json(200, { ...stored({}), generatedSecret: "mock-secret" }));
    await rotating;
    assert.deepEqual([ed.get().revealed, ed.get().draft.name, ed.get().dirty], ["mock-secret", "pendant le secret", true]);
    // The session ends, then comes back: the secret and the text are both still on the page, and the save works.
    const refused = ed.save();
    s.answer(json(401, { error: "Unauthorized" }));
    await refused;
    assert.deepEqual([ed.get().status, ed.get().draft.name, ed.get().revealed, ed.get().dirty], [{ kind: "refused", refused: "signed_out" }, "pendant le secret", "mock-secret", true]);
    const other = ed.save();
    s.answer(json(409, { error: "account_changed" }));
    await other;
    assert.deepEqual([ed.get().status, ed.get().draft.name], [{ kind: "refused", refused: "account_changed" }, "pendant le secret"]);
    assert.equal(s.sent.length, 3, "nothing is sent again by itself");
    const back = ed.save();
    s.answer(json(200, stored({ name: "pendant le secret" })));
    await back;
    assert.deepEqual([ed.get().dirty, ed.get().revealed], [false, "mock-secret"]);
    console.log("  ✓ an expired session, another account: nothing typed is lost, the new secret included; the save works after signing in again");
  }

  // ── 3. The set-up: the same, and every request names the page's account ──
  {
    const heads: (string | undefined)[] = [];
    const answers = [json(401, { error: "Unauthorized" }), json(409, { error: "account_changed" })];
    const w = createWizard({
      writable: true,
      numbersOpen: true,
      allowedPorts: [443],
      voiceIds: [],
      initialVoiceId: null,
      fetchImpl: accountFetch("compte-1", async (_u, init) => {
        heads.push((init?.headers as Record<string, string>)[EXPECTED_ACCOUNT_HEADER]);
        return answers.shift()!;
      }),
    });
    w.setName("mon agent");
    w.setUrl("https://a.example.test/x");
    for (const reason of ["signed_out", "account_changed"]) {
      await w.submitDetails();
      assert.deepEqual([w.get().problem, w.get().step, w.get().draft.name, w.get().draft.url, w.get().busy], [{ field: "form", reason }, "details", "mon agent", "https://a.example.test/x", false]);
    }
    assert.deepEqual(heads, ["compte-1", "compte-1"]);
    let init: RequestInit | undefined;
    const spy = async (_u: string, i?: RequestInit) => ((init = i), json(200, {}));
    await accountFetch("c", spy)("/x", { method: "PATCH", headers: { "content-type": "application/json" }, body: "{}" });
    assert.deepEqual(init, { method: "PATCH", headers: { "content-type": "application/json", [EXPECTED_ACCOUNT_HEADER]: "c" }, body: "{}" }, "the rest of the request is unchanged");
    await accountFetch(null, spy)("/x", { method: "GET" });
    assert.deepEqual(init, { method: "GET" }, "no account known: exactly today's request");
    assert.deepEqual([accountChanged(null, "a"), accountChanged("a", "a"), accountChanged("b", "a"), accountChanged("", "a")], [false, false, true, true]);
    console.log("  ✓ the set-up keeps its step and its text, and names its account");
  }

  // ── 4. The kinds and their sentences ──
  for (const f of [connectorRefusal, createRefusal, proposeRefusal, claimRefusal]) {
    assert.equal(f(401, { error: "Unauthorized" }), "signed_out");
    assert.equal(f(409, { error: "account_changed" }), "account_changed");
  }
  assert.ok(CLAIM_RETRY_SAME_KEY.includes("signed_out") && CLAIM_RETRY_SAME_KEY.includes("account_changed"), "nothing was bought: the same request may go again");
  assert.deepEqual([passwordChangeOutcome(401, { error: "unauthorized" }), passwordErrorField("session")], ["session", null]);
  for (const l of VOX_LOCALES) {
    const link = (refused: string | null) => renderToStaticMarkup(h(VoxIntlProvider, { locale: l, messages: voxMessages(l) }, h(SignInAgain, { locale: l, refused })));
    assert.equal(link(null) + link("generic"), "", `${l}: no link after any other refusal`);
    assert.match(link("signed_out"), new RegExp(`href="/${l}/connexion" target="_blank" rel="noopener noreferrer"`), `${l}: a new tab, and nothing of the page in the address`);
    assert.match(link("account_changed"), new RegExp(`href="/${l}/connexion\\?switch=1" target="_blank"`), `${l}: the form, not the other account`);
  }
  console.log("  ✓ expired / another account: their own kinds, the sign-in link in a new tab, nothing typed in it");

  // ── 5. Which clicks leave the page ──
  {
    const here = { origin: "https://vox.example.test", pathname: "/fr/compte/agents/1", search: "" };
    const el = (o: { href?: string; target?: string; download?: boolean; leaves?: boolean }) => {
      const a = { href: o.href ?? "", target: o.target ?? "", hasAttribute: (n: string) => (n === "download" ? !!o.download : n === "data-leaves-page" ? !!o.leaves : false) };
      return { ...a, closest: () => a };
    };
    const click = (target: unknown, over: object = {}) => leavingTarget({ target, button: 0, defaultPrevented: false, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...over } as unknown as MouseEvent, here) !== null;
    const other = el({ href: "https://vox.example.test/fr/compte/appels" });
    assert.ok(click(other), "a link to another page");
    assert.ok(click(el({ href: "https://vox.example.test/en/compte/agents/1" })), "the language switch");
    assert.ok(click(el({ leaves: true })), "sign out");
    for (const [what, t, over] of [
      ["a new tab", el({ href: other.href, target: "_blank" }), {}],
      ["⌘ click", other, { metaKey: true }],
      ["Ctrl click", other, { ctrlKey: true }],
      ["the middle button", other, { button: 1 }],
      ["a place on this page", el({ href: "https://vox.example.test/fr/compte/agents/1#test" }), {}],
      ["another site (the browser's own warning)", el({ href: "https://wa.example.test/1" }), {}],
      ["a mail address", el({ href: "mailto:a@example.test" }), {}],
      ["a download", el({ href: other.href, download: true }), {}],
      ["a click already handled", other, { defaultPrevented: true }],
      ["no link at all", { closest: () => null }, {}],
    ] as const) assert.ok(!click(t, over), `${what}: not held`);

    // « Quitter » chosen in the page's window: the browser does not ask a second time.
    let onLeave: ((e: { preventDefault(): void; returnValue?: string }) => void) | null = null;
    const off = mountLeaveWarning({ addEventListener: (_t: string, f: never) => (onLeave = f), removeEventListener: () => {} } as unknown as Window, true);
    let asked = 0;
    const fire = () => onLeave!({ preventDefault: () => void asked++ });
    fire();
    setLeaving(true);
    fire();
    setLeaving(false);
    fire();
    off();
    assert.equal(asked, 2);
    console.log("  ✓ held: another page, the language, sign out; never a new tab, this page, another site; « Quitter » asks once");
  }
  // ── 6. After a save the page is read again by the menu's own action, never by a router refresh ──
  {
    const { voxRailRefresher } = await import("../../components/vox/rail-refresh");
    const asked: unknown[][] = [];
    const run = voxRailRefresher(async (...a: unknown[]) => (asked.push(a), null), () => {});
    await run(true);
    await run();
    assert.deepEqual(asked, [[true], []], "the page is asked for by the agent's page only");
    const src = (f: string) => readFileSync(path.join(__dirname, "../..", f), "utf8");
    const editor = src("components/vox/AgentEditor.tsx");
    assert.doesNotMatch(editor, /router\.refresh\(/, "router.refresh() reloads the page on a network cut: what is typed would be lost");
    assert.match(editor, /refreshRail\(!converted\.current\)/);
    assert.match(editor, /const answer = await v\.save\(\);[\s\S]{0,260}if \(answer\?\.kind === "saved"\) refreshRail\(true\)/);
    // While the set-up is open a write refreshes the side menu only (its page would lose its step); the page's own re-read
    // (true) is asked once, as it closes.
    const wizard = src("components/vox/AgentWizard.tsx");
    assert.match(wizard, /const onChanged = \(\) => \{\s*wrote\.current = true;\s*refreshRail\(\);\s*\};/, "the set-up never asks for its page while open");
    assert.match(wizard, /useWizard\(\{[^}]*\bonChanged, /);
    assert.deepEqual(wizard.match(/refreshRail\([^)]*\)/g), ["refreshRail(true)", "refreshRail()"], "one page re-read (on close), one menu refresh (on a write)");
    assert.match(src("components/vox/AppShell.tsx"), /\(page\?: boolean\) => void run\(page\)/, "the shell passes it on");
    console.log("  ✓ after a save: the page and the menu re-read in one safe request");
  }
  // ── 7. The set-up: what is typed and not saved yet is held too ──
  {
    const { wizardUnsaved } = await import("../../lib/connectors/client/wizard-store");
    const DEMO = "https://demo.example.test/x";
    const made = async (over: object = {}) => {
      const s = slowServer();
      const w = createWizard({ writable: true, numbersOpen: true, allowedPorts: [443], voiceIds: ["v1", "v2"], initialVoiceId: "v1", initialUrl: DEMO, demoUrl: DEMO, fetchImpl: s.fetchImpl, ...over });
      return { s, w, held: () => wizardUnsaved(w.get(), DEMO) };
    };
    const { s, w, held } = await made();
    assert.equal(held(), false, "opened, nothing typed: leaves freely");
    w.setUrl("");
    assert.equal(held(), false, "« my own agent » chosen, nothing typed: still nothing to lose");
    w.setUrl("https://a.example.test/x");
    assert.equal(held(), true, "an address typed");
    w.setUrl(DEMO);
    w.setName("Mon agent");
    assert.equal(held(), true, "a name typed");
    const creating = w.submitDetails();
    assert.equal(held(), true, "while it is being created");
    s.answer(json(200, { connector: { ...AGENT, name: "Mon agent" }, generatedSecret: "mock" }));
    await creating;
    assert.deepEqual([w.get().step, held()], ["test", false], "created: nothing to lose any more");
    w.back();
    assert.equal(held(), false);
    w.setMode("voice");
    assert.equal(held(), true, "changed again on the way back: held until saved");
    const resumed = await made({ initialUrl: undefined, resume: { id: AGENT.id, name: "avant", mode: "lead" } });
    assert.equal(resumed.held(), false, "a resumed agent, untouched");

    const src = readFileSync(path.join(__dirname, "../..", "components/vox/AgentWizard.tsx"), "utf8");
    assert.match(src, /const unsaved = wizardUnsaved\(w, SAMPLE_AGENT_URL\);\s+useLeaveWarning\(unsaved\);/);
    assert.match(src, /<LeaveGuard active=\{unsaved\} fresh=\{!w\.connector\} onLeave=/);
    console.log("  ✓ the set-up: typed and not saved = held; nothing typed, or saved = free");
  }
  console.log("vox-lost-work: all passed");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
