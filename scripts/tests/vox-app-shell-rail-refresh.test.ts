// #725 follow-up: the app shell's rail re-reads after EVERY agent mutation, and
// carries the fr / en switch (the shell has no public footer).
//   1. the stores call onChanged once after each SUCCESSFUL write, never after a
//      refusal: the agent editor (lib/connectors/client/connector-editor-store.ts):
//      a save (rename), on / off, the secret, the delete, a stored test; the
//      wizard (wizard-store.ts): the create (« Continuer »), a step-1 change
//      (PATCH), a stored test, a number claimed;
//   2. mutants: each store with ONE of its onChanged calls removed (a copy of
//      the real source, in a temp dir) → that path reads as « no refresh » → RED;
//   3. the call sites: AgentEditor and AgentWizard hand the shell's refresh
//      (components/vox/rail-refresh.ts, the context VoxAppShell provides) to
//      their store; outside the shell the context is a no-op (sensor: rendered
//      without the provider, the call-site check is RED);
//   4. the shell: VoxAppShell provides a refresh that calls ITS railAction
//      (the layout's server action); the refresher keeps the LATEST answer,
//      drops a failed one;
//   5. the fr / en switch: ON, in the rail's account block AND in the drawer's
//      body (the same LanguageSwitch, a named group, so the page keeps ONE
//      <nav>), the same page in the other locale, none in the collapsed rail;
//      OFF unchanged (no rail; the footer's switch stays a <nav>, byte for
//      byte); mutants: the switch dropped, the switch as a second <nav> → RED.
// Mock data only (example.test, +33 1 00 00 00 0x), no DB, no network.
// Run with:  npx tsx scripts/tests/vox-app-shell-rail-refresh.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import Module from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { AppRouterContext, LayoutRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const ROOT = path.resolve(__dirname, "..", "..");
const CAPTURE = path.join(ROOT, "scripts/tests/lib/vox-capture-store-hooks.ts");
// The two store bindings resolve to the capturing fake, however the import is written.
const M = Module as unknown as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
const resolveNext = M._resolveFilename;
M._resolveFilename = function (req: string, ...rest: unknown[]) {
  if (req === "@/lib/connectors/client/use-connector-editor" || req === "@/lib/connectors/client/use-wizard") return CAPTURE;
  const file = resolveNext.call(this, req, ...rest);
  return /[\\/]lib[\\/]connectors[\\/]client[\\/]use-(connector-editor|wizard)\.tsx?$/.test(file) ? CAPTURE : file;
};

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ok = (m: string) => console.log(`  ✓ ${m}`);
const count = (html: string, re: RegExp) => [...html.matchAll(re)].length;
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const AT = "2026-12-01T10:00:00.000Z";
const ID = "22222222-2222-4222-8222-222222222222";

type FetchLike = (u: string, i?: RequestInit) => Promise<Response>;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
/** Every connectors route answering a success (mock bodies, the routes' shapes). */
const okFetch: FetchLike = async (u, i) => {
  const method = i?.method ?? "GET";
  if (u === "/api/dashboard/connectors" && method === "POST") return json(201, { connector: { id: ID, name: "agent-mock", mode: "lead" }, generatedSecret: "whsec_mock_unit_only" });
  if (u.startsWith("/api/dashboard/connectors/numbers/propose")) return json(200, { numbers: [{ e164: "+33100000001" }], offerToken: "mock-offer" });
  if (u === "/api/dashboard/connectors/numbers/claim") return json(200, { e164: "+33100000001" });
  if (u.endsWith("/test")) return json(200, { ok: true, ms: 420, mode: "lead", budgetMs: 4000, lastTestAt: AT });
  if (method === "DELETE") return json(200, { numberKept: true });
  if (method === "PATCH") return json(200, { connector: { id: ID, name: "agent-renamed", mode: "lead", enabled: false, derived: false, secretSet: true, state: "off", setupIssue: null, lastTestAt: null, lastTestOk: null }, generatedSecret: "whsec_mock_unit_only" });
  return json(500, {});
};
const refusedFetch: FetchLike = async () => json(500, { error: "generic" });

type EditorFactory = typeof import("../../lib/connectors/client/connector-editor-store").createConnectorEditor;
type WizardFactory = typeof import("../../lib/connectors/client/wizard-store").createWizard;
const EDITABLE = { id: ID, name: "agent-mock", mode: "lead" as const, enabled: true, derived: false, secretSet: true, state: "online" as const, lastTestAt: null, lastTestOk: null };

/** Each editor path → how many times onChanged ran (want 1 each; a refusal: 0). */
async function editorPaths(create: EditorFactory, fetchImpl: FetchLike): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const run = async (what: string, act: (s: ReturnType<EditorFactory>) => Promise<void> | void) => {
    let n = 0;
    const s = create({ connector: { ...EDITABLE }, writable: true, fetchImpl, onChanged: () => n++ });
    await act(s);
    out[what] = n;
  };
  await run("save (rename)", async (s) => {
    s.setName("agent-renamed");
    await s.save();
  });
  await run("on / off", (s) => s.setEnabled(false));
  await run("secret", async (s) => {
    s.requestSecret();
    await s.confirmRegenerate();
  });
  await run("delete", async (s) => {
    s.askDelete();
    await s.confirmDelete();
  });
  await run("test (stored)", (s) => s.runTest());
  return out;
}

/** Each wizard path → how many times onChanged ran. */
async function wizardPaths(create: WizardFactory, fetchImpl: FetchLike): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const base = { writable: true, numbersOpen: true, allowedPorts: [443], voiceIds: [] as string[], fetchImpl, newKey: () => "mock-key", retryDelayMs: 0 };
  let n = 0;
  const w = create({ ...base, onChanged: () => n++ });
  w.setName("agent-mock");
  w.setUrl("https://agent.example.test/vox");
  await w.submitDetails();
  out["create (« Continuer »)"] = n;
  n = 0;
  w.setName("agent-mock-2");
  await w.submitDetails();
  out["step-1 change (PATCH)"] = n;
  n = 0;
  await w.runTest();
  out["test (stored)"] = n;
  let m = 0;
  const r = create({ ...base, resume: { id: ID, name: "agent-mock", mode: "lead" }, onChanged: () => m++ });
  await r.propose();
  out["propose (no write)"] = m;
  await r.claim();
  out["number claimed"] = m;
  return out;
}

/** The paths that did not refresh exactly once (want []). */
const missing = (paths: Record<string, number>, noWrite: string[] = []) =>
  Object.entries(paths)
    .filter(([k, v]) => (noWrite.includes(k) ? v !== 0 : v !== 1))
    .map(([k, v]) => `${k}: ${v}`);

/** A copy of a store's source with its N-th refresh call removed, importable from a temp dir. */
async function mutantStore<T>(dir: string, file: string, call: RegExp, nth: number, exportName: string): Promise<T> {
  const src = readFileSync(path.join(ROOT, file), "utf8");
  const lines = src.split("\n");
  const at = lines.map((l, i) => (call.test(l) ? i : -1)).filter((i) => i >= 0);
  assert.ok(nth < at.length, `${file}: refresh call ${nth} exists`);
  lines.splice(at[nth], 1);
  const here = path.dirname(path.join(ROOT, file));
  const out = lines
    .join("\n")
    .replace(/from "\.\/([^"]+)"/g, (_, p) => `from "${path.join(here, p)}"`)
    .replace(/from "\.\.\/([^"]+)"/g, (_, p) => `from "${path.join(here, "..", p)}"`);
  const target = path.join(dir, `${path.basename(file, ".ts")}-mutant-${nth}.ts`);
  writeFileSync(target, out);
  return (await import(pathToFileURL(target).href))[exportName] as T;
}
const callsIn = (file: string, call: RegExp) => readFileSync(path.join(ROOT, file), "utf8").split("\n").filter((l) => call.test(l)).length;

async function main() {
  const { createConnectorEditor } = await import("../../lib/connectors/client/connector-editor-store");
  const { createWizard } = await import("../../lib/connectors/client/wizard-store");
  const { captured } = await import("./lib/vox-capture-store-hooks");
  const { AgentEditor } = await import("../../components/vox/AgentEditor");
  const { AgentWizard } = await import("../../components/vox/AgentWizard");
  const { VoxAppShell, VoxAppShellView, VoxRailBody, voxRailShown } = await import("../../components/vox/AppShell");
  const { LanguageSwitch } = await import("../../components/vox/LanguageSwitch");
  const { VoxRailRefreshContext, useVoxRailRefresh, voxRailRefresher } = await import("../../components/vox/rail-refresh");
  const { voxMessages, voxT } = await import("../../components/vox/i18n");
  const { ToastProvider } = await import("../../components/vox/Toast");
  const { VoxIntlProvider } = await import("../../components/vox/VoxIntlProvider");
  const { voxAccountBody } = await import("../../app/vox-site/[locale]/compte/account-frame");
  const { loadVoxShellRail, voxShellProps } = await import("../../app/vox-site/[locale]/compte/shell-source");
  type VoxLocale = import("../../components/vox/locales").VoxLocale;
  type VoxShellAgent = import("../../components/vox/AppShell").VoxShellAgent;
  type VoxShellRail = import("../../components/vox/rail-refresh").VoxShellRail;

  const wrap = (l: VoxLocale, node: ReactNode, pathname = `/${l}/compte/agents`) =>
    renderToStaticMarkup(
      h(
        AppRouterContext.Provider,
        { value: ROUTER },
        h(PathnameContext.Provider, { value: pathname }, h(VoxIntlProvider, { locale: l, messages: voxMessages(l), timeZone: "Europe/Paris" }, h(ToastProvider, null, node))),
      ),
    );

  // ── 1. Every store path refreshes once after a success, never after a refusal ──
  const ed = await editorPaths(createConnectorEditor, okFetch);
  assert.deepEqual(missing(ed), [], `the editor's writes each refresh the rail once: ${JSON.stringify(ed)}`);
  const edRefused = await editorPaths(createConnectorEditor, refusedFetch);
  assert.deepEqual(Object.values(edRefused).filter((v) => v !== 0), [], `a refused editor write never refreshes: ${JSON.stringify(edRefused)}`);
  ok(`editor store: ${Object.keys(ed).join(", ")} → onChanged once each; refused → never`);
  const wz = await wizardPaths(createWizard, okFetch);
  assert.deepEqual(missing(wz, ["propose (no write)"]), [], `the wizard's writes each refresh the rail once: ${JSON.stringify(wz)}`);
  const wzRefused = await wizardPaths(createWizard, refusedFetch);
  assert.deepEqual(Object.values(wzRefused).filter((v) => v !== 0), [], `a refused wizard write never refreshes: ${JSON.stringify(wzRefused)}`);
  ok(`wizard store: ${Object.keys(wz).filter((k) => !k.startsWith("propose")).join(", ")} → onChanged once each; a proposal (no write) and every refusal → never`);

  // ── 1b. The re-read's state reaches the page's own copy (25/12): the header follows a stored test ──
  {
    let heard = 0;
    const s = createConnectorEditor({ connector: { ...EDITABLE }, writable: true, fetchImpl: okFetch });
    s.subscribe(() => heard++);
    s.setName("typed, not saved");
    heard = 0;
    s.adoptState({ enabled: true, state: "unreachable" });
    assert.deepEqual([s.get().connector.state, s.get().draft.name, s.get().dirty, heard], ["unreachable", "typed, not saved", true, 1], "failed after passed: the server's state, what is typed stays");
    s.adoptState({ enabled: true, state: "unreachable" });
    assert.equal(heard, 1, "the same state: nothing to draw");
    s.adoptState({ enabled: true, state: "online" });
    assert.equal(s.get().connector.state, "online", "passed after failed");
    const off = createConnectorEditor({ connector: { ...EDITABLE, enabled: false, state: "off" }, writable: true, fetchImpl: okFetch });
    off.adoptState({ enabled: true, state: "online" });
    assert.equal(off.get().connector.state, "off", "a read older than the switch: a switched-off agent stays off");
    ok("editor store: the page's re-read moves the state both ways, keeps what is typed, never wakes a switched-off agent");
  }

  // ── 2. Mutants: one refresh call removed → its path reads RED ─────────────
  const dir = mkdtempSync(path.join(tmpdir(), "vox-rail-refresh-"));
  try {
    const EDITOR_FILE = "lib/connectors/client/connector-editor-store.ts";
    const WIZARD_FILE = "lib/connectors/client/wizard-store.ts";
    const EDITOR_CALL = /^\s*(if \(r\.stored\) )?handlers\.onChanged\?\.\(\);\s*$/;
    const WIZARD_CALL = /^\s*(if \(r\.stored\) )?input\.onChanged\?\.\(\);\s*$/;
    const nEd = callsIn(EDITOR_FILE, EDITOR_CALL);
    const nWz = callsIn(WIZARD_FILE, WIZARD_CALL);
    assert.equal(nEd, 3, "the editor store's refresh calls: after a PATCH (save, on / off, secret), the delete, a stored test");
    assert.equal(nWz, 4, "the wizard store's refresh calls: the create, the PATCH, a stored test, the claim");
    const reds: string[] = [];
    for (let i = 0; i < nEd; i++) {
      const f = await mutantStore<EditorFactory>(dir, EDITOR_FILE, EDITOR_CALL, i, "createConnectorEditor");
      const miss = missing(await editorPaths(f, okFetch));
      assert.ok(miss.length > 0, `mutant: the editor store without refresh call ${i} must read RED`);
      reds.push(`editor −${i}: ${miss.join(" / ")}`);
    }
    for (let i = 0; i < nWz; i++) {
      const f = await mutantStore<WizardFactory>(dir, WIZARD_FILE, WIZARD_CALL, i, "createWizard");
      const miss = missing(await wizardPaths(f, okFetch), ["propose (no write)"]);
      assert.ok(miss.length > 0, `mutant: the wizard store without refresh call ${i} must read RED`);
      reds.push(`wizard −${i}: ${miss.join(" / ")}`);
    }
    ok(`mutants (one refresh call removed each) → RED: ${reds.join("; ")}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // ── 3. The call sites hand the shell's refresh to their store ─────────────
  const AGENT = {
    id: ID,
    name: "agent-mock",
    derived: false,
    number: "+33100000001",
    numberLine: "own",
    mainNumber: null,
    state: "online",
    pill: "online",
    setupLine: null,
    resume: false,
    unreachable: false,
    mode: "lead",
    enabled: true,
    secretSet: true,
    deletable: true,
    deleteReleasesNumber: false,
    lastCallAt: null,
    lastTestAt: null,
    lastTestOk: null,
  } as unknown as import("../../components/vox/agents").VoxAgent;
  const editorEl = h(AgentEditor, { locale: "fr", timeZone: "Europe/Paris", agent: AGENT, write: true, lastCallText: null, lastTestText: null, savedUrl: "https://agent.example.test/vox", voiceChoice: null });
  const wizardEl = h(AgentWizard, { locale: "fr", numbersOpen: true, allowedPorts: [443], resume: null, supportEmail: null, supportUrl: null, voiceChoice: null });
  let calls = 0;
  const spy = () => void calls++;
  /** The call-site problems: each component's store must get the shell's refresh as onChanged. */
  const callSiteProblems = (provided: boolean): string[] => {
    const p: string[] = [];
    for (const [what, el, key] of [
      ["AgentEditor", editorEl, "editor"],
      ["AgentWizard", wizardEl, "wizard"],
    ] as const) {
      captured[key] = null;
      wrap("fr", provided ? h(VoxRailRefreshContext.Provider, { value: spy }, el) : el);
      const got = captured[key] as { onChanged?: () => void } | null;
      // The editor's own function also reads the page again (Back): what counts is that the shell's refresh is called, once.
      calls = 0;
      got?.onChanged?.();
      if (calls !== 1) p.push(`${what}: its store's onChanged is not the shell's refresh`);
    }
    return p;
  };
  assert.deepEqual(callSiteProblems(true), [], "inside the shell, both call sites pass the shell's refresh");
  assert.equal(callSiteProblems(false).length, 2, "sensor: outside the provider (the shell off), neither gets it → RED");
  // The set-up asks for the other pages (the agents list, on Back) only when it CLOSES: while open, reading its page
  // again would turn it into « limit reached » (seen on Back in Chromium and WebKit; the browser walk replays it).
  const wizardSrc = readFileSync(path.join(ROOT, "components/vox/AgentWizard.tsx"), "utf8");
  assert.equal(wizardSrc.split("refreshRail(true)").length - 1, 1, "one full re-read");
  assert.match(wizardSrc, /close\.current = \(\) => \{\s*if \(wrote\.current\) refreshRail\(true\);/);
  assert.match(wizardSrc, /useEffect\(\(\) => \(\) => close\.current\(\), \[\]\);/, "on close only");
  // Outside the shell the context's default does nothing (no request): call it.
  let outside: (() => void) | null = null;
  const Probe = () => {
    outside = useVoxRailRefresh();
    return null;
  };
  wrap("fr", h(Probe));
  assert.equal(typeof outside, "function");
  (outside as unknown as () => void)();
  ok("AgentEditor + AgentWizard hand the shell's refresh to their store (sensor: without the provider → RED); outside the shell it is a no-op");

  // ── 4. The shell provides the refresh; the refresher keeps the latest answer ──
  const t = voxT("fr");
  const rail = (name: string): VoxShellRail => ({ agents: [{ id: ID, name, href: `/fr/compte/agents/${ID}`, state: "off", stateLabel: t("kit.pill.off") }], plan: "Essai · 9 jours" });
  const props = (l: VoxLocale, agents: VoxShellAgent[] = rail("agent-mock").agents) => ({ ...voxShellProps(l, agents, { email: "camille@example.test", plan: "Essai · 9 jours" }), signOutAction: async () => {} });
  {
    let reads = 0;
    let fromShell: (() => void) | null = null;
    const Grab = () => {
      fromShell = useVoxRailRefresh();
      return h("h1", null, "Mes agents");
    };
    const tree = { parentTree: ["compte", { children: ["agents", { children: ["__PAGE__", {}] }] }] };
    wrap("fr", h(LayoutRouterContext.Provider, { value: tree }, h(VoxAppShell, { ...props("fr"), railAction: async () => (reads++, rail("agent-renamed")) }, h(Grab))));
    assert.equal(typeof fromShell, "function", "the page under the shell gets a refresh");
    (fromShell as unknown as () => void)();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(reads, 1, "the shell's refresh calls its railAction (the layout's server action) once");
  }
  {
    const applied: string[] = [];
    let release: ((r: VoxShellRail) => void)[] = [];
    const r = voxRailRefresher(() => new Promise<VoxShellRail>((res) => release.push(res)), (x) => applied.push(x.agents[0].name));
    const first = r();
    const second = r();
    release[1](rail("newer"));
    release[0](rail("older"));
    await Promise.all([first, second]);
    assert.deepEqual(applied, ["newer"], "the latest call wins; an older answer arriving later is dropped");
    release = [];
    const failing = voxRailRefresher(async () => Promise.reject(new Error("action failed")), (x) => applied.push(x.agents[0].name));
    await failing();
    const empty = voxRailRefresher(async () => null, (x) => applied.push(x.agents[0].name));
    await empty();
    await voxRailRefresher(undefined, (x) => applied.push(x.agents[0].name))();
    assert.deepEqual(applied, ["newer"], "a failed / empty / absent read keeps the rail as it is");
    const p = props("fr");
    assert.equal(voxRailShown(p, rail("fresh")).agents[0].name, "fresh", "a re-read is shown");
    assert.deepEqual(voxRailShown(p, null), { agents: p.agents, plan: "Essai · 9 jours" }, "none yet: the layout's props");
  }
  {
    // The re-read is the layout's own reads (shell-source.ts loadVoxShellRail), fail-open.
    const page = { connectors: [{ id: ID, name: "agent-renamed", numberE164: "+33100000001", numberLabel: null, mode: "lead", enabled: false, derived: false, state: "off", lastCallAt: null, lastTestAt: null, lastTestOk: null, secretSet: true, deletable: true }] } as never;
    const planDeps = async () => ({ userId: async () => "user-mock", loadAccount: async () => ({ subscriptionStatus: "active", trialEndsAt: null, role: "user" }), trialSecondsUsed: async () => 0, now: () => new Date(AT) });
    const fresh = await loadVoxShellRail("fr", async () => ({ userId: async () => "user-mock", loadPage: async () => page }), planDeps);
    assert.deepEqual(fresh.agents.map((a) => [a.name, a.state]), [["agent-renamed", "off"]], "the re-read's agents: the « Mes agents » reader's view");
    const down = await loadVoxShellRail("fr", async () => ({ userId: async () => "user-mock", loadPage: async () => Promise.reject(new Error("db down")) }), planDeps);
    assert.deepEqual(down, { agents: [], plan: null }, "fail-open");
    const actionSrc = readFileSync(path.join(ROOT, "app/vox-site/[locale]/compte/shell-actions.ts"), "utf8");
    assert.match(actionSrc, /^"use server";/, "the re-read is a server action");
    assert.match(actionSrc, /if \(!VOX_APP_SHELL_SERVED\) return null;\s*const l = await requireVox\(locale\);/, "off (or off vox) it reads nothing");
  }
  ok("VoxAppShell provides a refresh that calls its railAction; latest answer wins, a failed / empty one keeps the rail; the action = the layout's reads, fail-open, nothing when off");

  // ── 5. The fr / en switch in the rail and the drawer ──────────────────────
  const langProblems = (html: string, l: VoxLocale, want: boolean): string[] => {
    const p: string[] = [];
    const label = voxT(l)("shell.footer.langLabel");
    const group = new RegExp(`<div role="group" aria-label="${label}" class="vx-foot__lang vx-app__lang" data-lang-switch="">([\\s\\S]*?)</div>`).exec(html);
    if (!want) return group || /vx-app__lang/.test(html) ? ["a language switch in the rail"] : [];
    if (!group) return ["no language switch group in the account block"];
    const account = /<div class="vx-app__account"[\s\S]*$/.exec(html)?.[0] ?? "";
    if (!account.includes('data-lang-switch=""')) p.push("the switch is not inside the account block");
    const other = l === "fr" ? "en" : "fr";
    const links = [...group[1].matchAll(/<a ([^>]*)>/g)].map((m) => Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map((x) => [x[1], x[2]])));
    const to = (x: string) => links.find((a) => a.lang === x && a.hrefLang === x);
    if (to(other)?.href !== `/${other}/compte/agents` || to(other)?.["aria-current"]) p.push(`no link to the same page in ${other}`);
    if (to(l)?.href !== `/${l}/compte/agents` || to(l)?.["aria-current"] !== "true") p.push(`the current locale (${l}) not marked`);
    if (count(html, /<nav\b/g) !== 1) p.push(`${count(html, /<nav\b/g)} <nav> landmarks, want 1`);
    return p;
  };
  for (const l of ["fr", "en"] as VoxLocale[]) {
    const place = { section: "agents" as const, agentId: null };
    const railHtml = wrap(l, h(VoxAppShellView, { ...props(l), ...place, icons: false }, h("h1", null, "x")));
    assert.deepEqual(langProblems(railHtml, l, true), [], `${l}: the rail's account block holds the switch`);
    // The drawer renders the SAME body (VoxRailBody, icons off, onNavigate = close) while open.
    const drawerHtml = wrap(l, h(VoxRailBody, { p: props(l), ...place, icons: false, onNavigate: () => {} }));
    assert.deepEqual(langProblems(drawerHtml, l, true), [], `${l}: the drawer's body holds the switch`);
    const iconsHtml = wrap(l, h(VoxAppShellView, { ...props(l), ...place, icons: true }, h("h1", null, "x")));
    assert.deepEqual(langProblems(iconsHtml, l, false), [], `${l}: none in the collapsed rail`);
  }
  // OFF: no rail at all, so no rail switch; the footer's stays a <nav>, byte for byte.
  const page = h("p", null, "page");
  assert.equal(voxAccountBody(null, page), page, "off: the /compte body is the page itself");
  assert.equal(
    wrap("fr", h(LanguageSwitch, { locale: "fr", label: "Langue" })).replace(/<section aria-label="Notifications"[^>]*><\/section>$/, ""),
    '<nav aria-label="Langue" class="vx-foot__lang"><a lang="fr" hrefLang="fr" aria-current="true" href="/fr/compte/agents">Français</a><a lang="en" hrefLang="en" href="/en/compte/agents">English</a></nav>',
    "the footer's switch: unchanged (a <nav>, the same attributes)",
  );
  // Mutants.
  const good = wrap("fr", h(VoxAppShellView, { ...props("fr"), section: "agents", agentId: null, icons: false }, h("h1", null, "x")));
  const dropped = good.replace(/<div role="group"[^>]*data-lang-switch="">[\s\S]*?<\/div>/, "");
  assert.ok(langProblems(dropped, "fr", true).some((x) => /no language switch/.test(x)), "mutant: the switch dropped → RED");
  const asNav = good.replace(/<div role="group"([^>]*data-lang-switch="">[\s\S]*?)<\/div>/, "<nav$1</nav>");
  assert.ok(langProblems(asNav, "fr", true).length > 0, "mutant: the switch as a second <nav> → RED");
  ok("fr / en switch: in the rail's account block and the drawer's body (fr + en: the same page in the other locale, the current one marked, ONE <nav>), none collapsed; off unchanged; mutants (dropped, a second <nav>) → RED");

  console.log("vox-app-shell-rail-refresh: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
