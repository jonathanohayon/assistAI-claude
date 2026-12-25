// V5: the vox customer space ("/compte/agents" and "/compte/agents/[id]").
//   1. auth: no vox session → /{locale}/connexion; off the vox site → 404;
//      an unknown agent id (the V6 wizard's /nouveau included) → 404;
//   2. the switches are read on the SERVER: voxAccess over CONNECTORS_WRITE
//      × CLIENT_AGENT × admin; no env name in any client file;
//   3. the list per state: empty (write on / off), the four states + an
//      unknown one ("À vérifier"), the setup and unreachable lines;
//   4. write closed (prod: CONNECTORS_WRITE unset) vs open: nothing usable
//      when closed (no button, input, select, switch), every control when open;
//   5. the admin's number label never reaches a customer page (nor the props);
//   6. the secret: "Défini" in set state, no value anywhere; Régénérer warns
//      first (the sentence pinned to /aide's), the value only after the
//      confirmation; "Générer" with no secret acts at once;
//   7. the delete dialog's number line by B7's deleteReleasesNumber (one
//      function); V6: the saved address, the voice picker (voiceChoice), the
//      OFF legacy card without switch or Tester;
//   8. no per-agent engine, no editable holding line, no latency figure;
//   9. the requests: what each action sends, writable=false sends nothing,
//      refusals as kinds, the legacy card's acknowledgement and conversion.
// Each rule is also shown to fail on a mutant (scripts/tests/vox-account
// mutants run by hand: see the PR). Mock data only (+33 1 00 00 00 0x,
// agent.example.test), no DB, no network.
// Run with:  npx tsx scripts/tests/vox-account.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { supportWhatsappUrl } from "../../lib/support-contact";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { loadVoxAccount, voxAccess, type VoxAccountDeps } from "../../app/vox-site/[locale]/compte/account-source";
import { renderAgentPage, renderAgentsPage } from "../../app/vox-site/[locale]/compte/render";
import { AgentEditor } from "../../components/vox/AgentEditor";
import { AgentList } from "../../components/vox/AgentList";
import { VOX_ADD_FLOW_READY, voxAgentOf, voxDeleteNumberKept, voxAgentsView, voxSetupLineOf } from "../../components/vox/agents";
import { voxEnginePerAgent } from "../../components/vox/contract-facts";
import { VOX_MESSAGES, voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { createConnectorEditor } from "../../lib/connectors/client/connector-editor-store";
import { connectorRefusal, connectorRequests, testOutcome } from "../../lib/connectors/client/connector-requests";
import { testStateMessage } from "../../components/vox/test-result";
import { voxT } from "../../components/vox/i18n";
import { formatConnectorPrice } from "../../lib/connectors/list-view";
import type { ConnectorsPageView, ConnectorView } from "../../lib/connectors/types";
import { formatPhone } from "../../lib/format-phone";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { setRequestHeaders } from "./lib/site-render-harness";
import { copyFigureOffenders, perAgentEngineClaim, withoutEngineChoiceOnKeys } from "./lib/vox-source-rules";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'])\/\/.*$/gm, "$1");
const LABEL = "LABEL-ADMIN-ONLY-MOCK";
const SECRET = "whsec_mock_5b1f0c9e2a7d4836";
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const esc = (s: string) => s.replace(/'/g, "&#x27;").replace(/"/g, "&quot;");
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

const flatValues = (o: unknown): string[] => (typeof o === "string" ? [o] : o && typeof o === "object" ? Object.values(o).flatMap(flatValues) : []);
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

function conn(over: Partial<ConnectorView> = {}): ConnectorView {
  return {
    id: uuid(),
    name: "agent-commandes",
    numberE164: "+33100000000",
    numberLabel: LABEL,
    mode: "lead",
    enabled: true,
    derived: false,
    state: "online",
    lastCallAt: "2026-11-24T13:32:07.000Z",
    lastTestAt: "2026-11-24T13:02:00.000Z",
    lastTestOk: true,
    secretSet: true,
    deletable: true,
    ...over,
  };
}

function pageOf(connectors: ConnectorView[], canAdd: ConnectorsPageView["canAdd"] = { ok: true, price: { monthly: 23, currency: "EUR" } }): ConnectorsPageView {
  return { connectors, limits: { max: 5, used: connectors.length, inTrial: false }, canAdd, legacyConversion: { willConvert: false, numberE164: null } };
}

const FOUR = () => [
  conn({ name: "agent-commandes", state: "online", deletable: false }),
  conn({ name: "devis-atelier", numberE164: "+33100000001", state: "off", enabled: false, mode: "voice" }),
  conn({ name: "faq-n8n", numberE164: "+33100000002", state: "unreachable" }),
  // V6: a numberless agent is always "À terminer" with its own line (scripts/tests/vox-wizard.test.ts), so this card has a number.
  conn({ name: "agent-client-demo", numberE164: "+33100000004", state: "setup_incomplete", setupIssue: "no_secret", secretSet: false, lastCallAt: null, lastTestAt: null, lastTestOk: null }),
  conn({ name: "agent-futur", numberE164: "+33100000003", state: "rebooting" as unknown as ConnectorView["state"] }),
];

function deps(page: ConnectorsPageView | null, env: Record<string, string | undefined>, o: { userId?: string | null; admin?: boolean } = {}): VoxAccountDeps {
  return {
    userId: async () => (o.userId === undefined ? "user-mock" : o.userId),
    isAdmin: async () => o.admin === true,
    loadPage: async () => page,
    env,
  };
}
// Prod's switches: CLIENT_AGENT=all, CAMPAIGN_DISPATCH=dry, PRODUCT_ORDERS off, CONNECTORS_WRITE UNSET.
const PROD = { CLIENT_AGENT: "all", CAMPAIGN_DISPATCH: "dry" };
const WRITE_ON = { ...PROD, CONNECTORS_WRITE: "on" };

const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(
    h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(ToastProvider, null, node))),
  );
const list = async (locale: VoxLocale, d: VoxAccountDeps) => wrap(locale, await renderAgentsPage(locale, d));
const agentPage = async (locale: VoxLocale, id: string, d: VoxAccountDeps) => wrap(locale, await renderAgentPage(locale, id, d));
const editorHtml = (html: string) => html.slice(html.indexOf('class="vx-editor"'));

async function thrown(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
    return "";
  } catch (e) {
    return String((e as { digest?: string })?.digest ?? e);
  }
}

type Call = { url: string; method: string; body: unknown };
function recorder(answer: (c: Call) => { status: number; body: unknown }) {
  const calls: Call[] = [];
  const fetchImpl = async (url: string, init?: RequestInit) => {
    const c = { url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    const a = answer(c);
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { "Content-Type": "application/json" } });
  };
  return { calls, fetchImpl };
}

async function main() {
  setRequestHeaders({ [SITE_HEADER]: "vox" });

  // ── 1. Auth ─────────────────────────────────────────────────────────────
  for (const l of VOX_LOCALES) {
    const none = deps(pageOf(FOUR()), PROD, { userId: null });
    for (const run of [() => renderAgentsPage(l, none), () => renderAgentPage(l, "x", none)]) {
      const d = await thrown(run);
      assert.match(d, new RegExp(`^NEXT_REDIRECT;[a-z]+;/${l}/connexion;30[37];`), `${l}: no session → /${l}/connexion (${d})`);
    }
    // A vanished account (no page) → sign-in too.
    assert.match(await thrown(() => renderAgentsPage(l, deps(null, PROD))), new RegExp(`/${l}/connexion`), `${l}: no account → sign-in`);
    // An unknown id (the V6 wizard's path included) → 404.
    for (const id of ["nouveau", uuid()]) {
      assert.match(await thrown(() => renderAgentPage(l, id, deps(pageOf(FOUR()), PROD))), /NEXT_HTTP_ERROR_FALLBACK;404/, `${l}: ${id} → 404`);
    }
  }
  setRequestHeaders({ [SITE_HEADER]: "reception" });
  assert.match(await thrown(() => renderAgentsPage("fr", deps(pageOf(FOUR()), PROD))), /NEXT_HTTP_ERROR_FALLBACK;404/, "reception site → 404");
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  assert.match(await thrown(() => renderAgentsPage("he", deps(pageOf(FOUR()), PROD))), /NEXT_HTTP_ERROR_FALLBACK;404/, "no Hebrew on vox → 404");
  // The page files hand the real dependencies over; the session is Auth.js's, read on the vox site.
  assert.match(code("app/vox-site/[locale]/compte/account-source.ts"), /import\("@\/auth"\)/);
  assert.match(code("app/vox-site/[locale]/compte/account-source.ts"), /redirect\(SIGN_IN_PATH\.vox\(locale\)\)/);
  assert.equal(VOX_MESSAGES.fr.Vox.shell.nav.login, "Connexion");
  console.log("  ✓ auth: no session → /connexion, off-site → 404, unknown id → 404");

  // ── 2. Switches, on the server only ─────────────────────────────────────
  const table: [Record<string, string | undefined>, boolean, boolean][] = [
    [PROD, false, false],
    [PROD, true, false],
    [{ ...PROD, CONNECTORS_WRITE: "admin" }, false, false],
    [{ ...PROD, CONNECTORS_WRITE: "admin" }, true, true],
    [WRITE_ON, false, true],
    [{ ...PROD, CONNECTORS_WRITE: " ON " }, false, true],
    [{ ...PROD, CONNECTORS_WRITE: "yes" }, false, false],
    [{ CONNECTORS_WRITE: "on" }, false, false], // CLIENT_AGENT unset: the account can't use its agent
    [{ CONNECTORS_WRITE: "on", CLIENT_AGENT: "admin" }, true, true],
  ];
  for (const [env, admin, write] of table) assert.equal(voxAccess(env, admin).write, write, `voxAccess(${JSON.stringify(env)}, admin=${admin})`);
  const CLIENT_FILES = [
    "components/vox/AgentEditor.tsx",
    "components/vox/AgentList.tsx",
    "components/vox/agents.ts",
    "lib/connectors/client/connector-editor-store.ts",
    "lib/connectors/client/connector-requests.ts",
    "lib/connectors/client/use-connector-editor.ts",
  ];
  for (const f of CLIENT_FILES) assert.doesNotMatch(code(f), /CONNECTORS_WRITE|CLIENT_AGENT|PRODUCT_ORDERS|process\.env|write-switch|client-agent-switch/, `${f}: no switch read`);
  assert.match(read("components/vox/AgentEditor.tsx"), /^"use client";/);
  console.log("  ✓ switches: read on the server, booleans only on the client");

  for (const l of VOX_LOCALES) {
    const A = VOX_MESSAGES[l].Vox.account;
    const K = VOX_MESSAGES[l].Vox.kit;

    // ── 3. The list, per state ───────────────────────────────────────────
    const SOON = `<p class="vx-note vx-account__add" data-add="soon">${esc(A.agents.soon)}</p>`;
    const priceText = A.agents.addPrice.replace("{price}", formatConnectorPrice({ monthly: 23, currency: "EUR" }, l)).replace(/\s+/g, " ");
    const pricePart = A.agents.addPrice.split("{price}")[0].trim();
    // Before V6 (ready = false): the same line in both write states, never a price.
    const notReady = (page: ConnectorsPageView, write: boolean) => wrap(l, h(AgentList, { view: voxAgentsView(page, { write }, false), locale: l }));
    for (const write of [true, false]) {
      const env = write ? WRITE_ON : PROD;
      const empty = notReady(pageOf([]), write);
      assert.ok(empty.includes('class="vx-empty"') && empty.includes(`>${esc(A.agents.empty.title)}</h3>`), `${l}: empty state`);
      assert.ok(empty.includes(`href="/${l}/aide"`) && !empty.includes("/compte/agents/nouveau"), `${l}: empty → help, no add until V6`);
      const full = notReady(pageOf(FOUR()), write);
      for (const html of [empty, full]) {
        assert.ok(html.includes(SOON), `${l}: "${A.agents.soon}" (write ${(env as Record<string, string | undefined>).CONNECTORS_WRITE ?? "unset"})`);
        assert.ok(!html.includes("/compte/agents/nouveau") && !text(html).includes(pricePart) && !text(html).includes(A.agents.addIncluded), `${l}: no add control, no price line`);
      }
    }
    // V6 ships the add flow: the page's default is ready (write on → the add button, write off → soon).
    assert.equal(VOX_ADD_FLOW_READY, true);
    assert.ok((await list(l, deps(pageOf(FOUR()), WRITE_ON))).includes(`href="/${l}/compte/agents/nouveau"`), `${l}: V6, write on → add`);
    assert.ok((await list(l, deps(pageOf(FOUR()), PROD))).includes(SOON), `${l}: V6, write off (prod) → soon`);
    // Once the add flow exists (ready = true), the price comes WITH the button; refusals are one line.
    const readyList = (page: ConnectorsPageView, write: boolean) => wrap(l, h(AgentList, { view: voxAgentsView(page, { write }, true), locale: l }));
    const ready = readyList(pageOf(FOUR()), true);
    assert.ok(ready.includes(`href="/${l}/compte/agents/nouveau"`) && text(ready).includes(priceText), `${l}: ready → add button + price`);
    const readyEmpty = readyList(pageOf([]), true);
    assert.equal((readyEmpty.match(/\/compte\/agents\/nouveau/g) ?? []).length, 1, `${l}: ready, empty → one add button`);
    assert.ok(readyList(pageOf(FOUR()), false).includes(SOON) && !text(readyList(pageOf(FOUR()), false)).includes(pricePart), `${l}: ready, write off → soon, no price`);
    for (const [reason, key] of [["trial_limit", "trial"], ["max_reached", "max"], ["orders_closed", "soon"]] as const) {
      const html = readyList(pageOf(FOUR(), { ok: false, reason, price: { monthly: 23, currency: "EUR" } }), true);
      assert.ok(html.includes(`data-add="${key}"`) && !html.includes("/compte/agents/nouveau") && !text(html).includes(pricePart), `${l}: canAdd ${reason} → ${key}, no button, no price`);
    }
    // The checker: a price line without the add control is caught.
    const priceWithoutControl = (html: string) => text(html).includes(pricePart) && !html.includes("/compte/agents/nouveau");
    assert.ok(priceWithoutControl(`<p>${esc(priceText)}</p>`), `${l}: mutant (price, no control) caught`);

    const listOn = await list(l, deps(pageOf(FOUR()), WRITE_ON));
    const card = (name: string) => listOn.split('<li class="vx-agent"').find((c) => c.includes(`>${name}</a>`))!.split("</li>")[0];
    const pills: [string, string, string][] = [
      ["agent-commandes", "online", K.pill.online],
      ["devis-atelier", "off", K.pill.off],
      ["faq-n8n", "unreachable", K.pill.unreachable],
      ["agent-client-demo", "setup_incomplete", K.pill.setup_incomplete],
      ["agent-futur", "check", K.pill.check],
    ];
    for (const [name, look, word] of pills) {
      const c = card(name);
      assert.ok(c.includes(`data-state="${look}"`) && c.includes(`${esc(word)}</span>`), `${l}: ${name} pill ${look} in words`);
      assert.equal((c.match(/<a\b/g) ?? []).length, 1, `${l}: ${name}: one link per card`);
    }
    // M10 (VP 14/12): the unreachable line follows the card's role (faq-n8n is a "lead" agent).
    assert.ok(card("faq-n8n").includes(esc(A.agents.unreachableByRole.lead)), `${l}: unreachable line (lead)`);
    {
      const byRole = (mode: "lead" | "voice") => conn({ name: `injoignable-${mode}`, numberE164: "+33100000002", state: "unreachable", mode });
      const roles = await list(l, deps(pageOf([byRole("lead"), byRole("voice")]), WRITE_ON));
      const roleCard = (mode: string) => roles.split('<li class="vx-agent"').find((c) => c.includes(`>injoignable-${mode}</a>`))!.split("</li>")[0];
      /** The unreachable line a card must carry for its role, and the other role's line it must not. */
      const roleLineOffenders = (html: string, mode: "lead" | "voice"): string[] => {
        const other = mode === "lead" ? "voice" : "lead";
        const out: string[] = [];
        if (!html.includes(`<p class="vx-agent__warn">${esc(A.agents.unreachableByRole[mode])}</p>`)) out.push(`${mode}: its own line missing`);
        if (html.includes(esc(A.agents.unreachableByRole[other]))) out.push(`${mode}: the ${other} line shown`);
        return out;
      };
      assert.deepEqual(roleLineOffenders(roleCard("lead"), "lead"), [], `${l}: the lead card's unreachable line`);
      assert.deepEqual(roleLineOffenders(roleCard("voice"), "voice"), [], `${l}: the voice card's unreachable line`);
      assert.doesNotMatch(text(roleCard("voice")), /répond seule|on her own/, `${l}: a voice card never says Tamara answers alone`);
      // Mutant: both cards reading ONE key (the lead line on the voice card) is caught.
      const oneKey = roleCard("voice").replace(esc(A.agents.unreachableByRole.voice), esc(A.agents.unreachableByRole.lead));
      assert.ok(roleLineOffenders(oneKey, "voice").length === 2, `${l}: mutant (one key for both roles) caught`);
    }
    assert.ok(card("agent-client-demo").includes(esc(A.agents.setup.no_secret)), `${l}: setup line by issue`);
    assert.ok(card("agent-client-demo").includes(formatPhone("+33100000004")), `${l}: its number, whatever its setup line`);
    assert.ok(card("agent-futur").includes(esc(A.agents.setup.generic)), `${l}: unknown state → generic line`);
    assert.ok(text(listOn).includes(A.agents.count.includes("sur") ? "5 agents sur 5" : "5 agents of 5"), `${l}: count`);
    // B7: no_number, and an unknown issue → the generic line (never blank).
    const b7 = await list(l, deps(pageOf([
      conn({ name: "sans-numero", numberE164: null, state: "setup_incomplete", setupIssue: "no_number" as unknown as ConnectorView["setupIssue"] }),
      conn({ name: "inconnu", numberE164: "+33100000004", state: "setup_incomplete", setupIssue: "brand_new_issue" as unknown as ConnectorView["setupIssue"] }),
      conn({ name: "sans-detail", numberE164: "+33100000005", state: "setup_incomplete", setupIssue: undefined }),
    ]), PROD));
    const b7card = (name: string) => b7.split('<li class="vx-agent"').find((c) => c.includes(`>${name}</a>`))!.split("</li>")[0];
    assert.ok(b7card("sans-numero").includes(`<p class="vx-agent__warn">${esc(A.agents.setup.no_number)}</p>`), `${l}: no_number line`);
    for (const n of ["inconnu", "sans-detail"]) assert.ok(b7card(n).includes(`<p class="vx-agent__warn">${esc(A.agents.setup.generic)}</p>`), `${l}: ${n} → generic line`);
    assert.equal(voxSetupLineOf("no_number"), "no_number");
    for (const v of [undefined, null, "", "brand_new_issue", 3]) assert.equal(voxSetupLineOf(v), "generic");

    // ── 4. Write closed (prod) vs open ───────────────────────────────────
    const listOff = await list(l, deps(pageOf(FOUR()), PROD));
    assert.ok(listOff.includes('data-write="off"') && listOff.includes(esc(A.agents.readOnly)), `${l}: read-only line`);
    // Copying is not a write: the copy buttons are the only controls left.
    const COPY_BTN = /<button type="button" class="vx-btn vx-btn--secondary vx-btn--sm" aria-label="[^"]+" data-copy-number="\+33\d+">[^<]+<\/button>/g;
    const noCopy = (html: string) => html.replace(COPY_BTN, "");
    assert.doesNotMatch(noCopy(listOff), /<(?:button|input|select|textarea|dialog)\b|role="switch"/, `${l}: no control but copy on the read-only list`);
    for (const html of [listOn, listOff]) {
      const c = html.split('<li class="vx-agent"').find((x) => x.includes(">agent-commandes</a>"))!.split("</li>")[0];
      assert.ok(c.includes(`dir="ltr">${formatPhone("+33100000000")}</span>`) && c.includes(`data-copy-number="+33100000000">${K.copy}</button>`), `${l}: number + Copier on the card`);
      assert.doesNotMatch(c, /<a\b[^>]*>(?:(?!<\/a>)[\s\S])*<button/, `${l}: the copy button is not inside the link`);
      assert.ok(c.includes(`aria-label="${esc(A.agents.copyNumberLabel.replace("{number}", formatPhone("+33100000000")))}"`), `${l}: copy button names the number`);
    }

    const pageFour = pageOf(FOUR());
    const first = pageFour.connectors[1]; // devis-atelier: deletable, has a number
    const off = editorHtml(await agentPage(l, first.id, deps(pageFour, PROD)));
    assert.ok(off.includes('data-write="off"') && off.includes(esc(A.agent.readOnly)), `${l}: editor read-only line`);
    assert.doesNotMatch(noCopy(off), /<(?:button|input|select|textarea|dialog)\b|role="switch"/, `${l}: write off → no control but copy`);
    assert.ok(off.includes(`data-copy-number="${first.numberE164}">${K.copy}</button>`), `${l}: the editor's number has Copier with write off`);
    assert.ok(off.includes(`>${K.secretSet}</output>`) && !off.includes(`>${K.regenerate}<`), `${l}: secret set, no Régénérer`);
    assert.ok(off.includes(esc(A.agent.urlKept)), `${l}: address shown as saved`);
    for (const word of [A.agent.save, A.agent.test, A.agent.delete, A.agent.regenerateConfirm]) assert.ok(!off.includes(`>${esc(word)}<`), `${l}: write off → no "${word}"`);

    // M3: the agent's engine hint is NOT flipped (VP 08/12): with the switch on it reads exactly as off
    // (the FE mount removes the read-only row itself).
    {
      const onPage = editorHtml(await agentPage(l, first.id, deps(pageFour, { ...PROD, VOX_ENGINE_CHOICE: "on" })));
      const hint = (html: string) => html.match(/<dt>[^<]*<small>[^<]*<\/small><\/dt><dd><span class="vx-editor__value" data-account-fact="engine">/)?.[0] ?? "";
      assert.ok(hint(off).includes(esc(A.agent.engineNote)), `${l}: switch off → today's engine hint`);
      assert.equal(hint(onPage), hint(off), `${l}: switch on → the same engine hint, unchanged`);
    }
    for (const [env, admin] of [[WRITE_ON, false], [{ ...PROD, CONNECTORS_WRITE: "admin" }, true]] as const) {
      const on = editorHtml(await agentPage(l, first.id, deps(pageFour, env, { admin })));
      assert.ok(on.includes('data-write="on"') && !on.includes("data-readonly"), `${l}: write on`);
      assert.match(on, /role="switch"/, `${l}: switch`);
      assert.ok((on.match(/<input\b/g) ?? []).length === 2 && /<select\b/.test(on), `${l}: name + address inputs, role select`);
      for (const word of [A.agent.save, A.agent.test, A.agent.delete, K.regenerate]) assert.ok(on.includes(`>${esc(word)}</button>`), `${l}: write on → "${word}"`);
      assert.ok(on.includes(`data-copy-number="${first.numberE164}">${K.copy}</button>`), `${l}: the editor's number has Copier with write on`);
      // Deleting sits apart: after the actions and the status line, in its own block, a red text action.
      const actions = on.slice(on.indexOf('class="vx-editor__actions"'), on.indexOf("</div>", on.indexOf('class="vx-editor__actions"')));
      assert.ok(!actions.includes(esc(A.agent.delete)), `${l}: Supprimer is not next to Enregistrer`);
      assert.match(on, new RegExp(`<div class="vx-editor__danger"><button type="button" class="vx-acct-textaction vx-acct-textaction--danger" data-delete="true">${esc(A.agent.delete)}</button><p class="vx-editor__status" role="status" data-answer="delete"></p></div>`), `${l}: the red text action at the bottom, its answer (empty) under it`);
      assert.ok(on.indexOf("vx-editor__danger") > on.indexOf('data-status="'), `${l}: below the status line`);
    }
    // First connector while the product is active: not deletable → no Supprimer.
    const firstOn = editorHtml(await agentPage(l, pageFour.connectors[0].id, deps(pageFour, WRITE_ON)));
    assert.ok(!firstOn.includes(`>${esc(A.agent.delete)}</button>`) && !firstOn.includes("data-delete-number"), `${l}: not deletable → no delete`);
    // No secret yet → "Générer" (no warning dialog needed), write on only.
    const noSecretOn = editorHtml(await agentPage(l, pageFour.connectors[3].id, deps(pageFour, WRITE_ON)));
    assert.ok(noSecretOn.includes(`>${esc(A.agent.generate)}</button>`) && noSecretOn.includes(esc(A.agent.noSecret)), `${l}: Générer when no secret`);
    const noSecretOff = editorHtml(await agentPage(l, pageFour.connectors[3].id, deps(pageFour, PROD)));
    assert.ok(!noSecretOff.includes(esc(A.agent.generate)), `${l}: no Générer with write off`);

    // ── 5. The admin's label never reaches a customer page ───────────────
    for (const html of [listOn, listOff, off, firstOn]) assert.ok(!html.includes(LABEL), `${l}: no numberLabel`);
    for (const c of pageFour.connectors) assert.ok(!("numberLabel" in voxAgentOf(c)) && !JSON.stringify(voxAgentOf(c)).includes(LABEL), `${l}: projection drops numberLabel`);
    assert.ok(!JSON.stringify(voxAgentsView(pageFour, { write: true })).includes(LABEL), `${l}: view drops numberLabel`);

    // ── 6. The secret ────────────────────────────────────────────────────
    const on = editorHtml(await agentPage(l, first.id, deps(pageFour, WRITE_ON)));
    assert.ok(on.includes('data-state="set"') && on.includes(`>${K.secretSet}</output>`), `${l}: secret set state`);
    assert.ok(!/whsec|data-state="revealed"/.test(on) && !on.includes(esc(K.secretOnce)), `${l}: no value, no one-time box in set state`);
    // The warning comes before acting, in the kit's Dialog (never window.confirm).
    assert.ok(on.includes(`<p data-regenerate-warning="true">${esc(A.agent.regenerateBody)}</p>`), `${l}: the warning in the dialog`);
    assert.ok(/<dialog class="vx-dialog"[^>]*>[\s\S]*data-regenerate-warning/.test(on), `${l}: the kit's Dialog`);

    // ── 7. Delete dialog wording by B7's deleteReleasesNumber ────────────
    const editor = (over: Partial<ConnectorView>, props: Record<string, unknown> = {}) =>
      wrap(l, h(AgentEditor, { locale: l, agent: voxAgentOf({ ...first, ...over }), write: true, lastCallText: null, lastTestText: null, savedUrl: null, voiceChoice: null, ...props }));
    // In a sentence the number stays on one line: no-break spaces and hyphens.
    const num = `⁦${formatPhone(first.numberE164!).replace(/ /g, "\u00a0").replace(/-/g, "\u2011")}⁩`;
    assert.doesNotMatch(num, /[ -]/, "nowhere to break");
    for (const [flag, line] of [[undefined, "kept"], [false, "kept"], [true, "released"]] as const) {
      const d = editor({ deleteReleasesNumber: flag });
      assert.ok(d.includes(`data-delete-number="${line}"`) && d.includes(esc(A.agent[line].replace("{number}", num))), `${l}: deleteReleasesNumber=${flag} → ${line}`);
    }
    assert.equal(voxDeleteNumberKept({ deleteReleasesNumber: true }), false);
    // The confirm is the red variant; Annuler holds the default focus (autofocus), the confirm never does.
    {
      const d = editor({});
      const dlg = d.slice(d.indexOf('<dialog class="vx-dialog"', d.indexOf("data-delete-number") - 2000));
      const del = dlg.slice(dlg.indexOf("data-delete-number"));
      assert.match(del, /<button type="button" class="vx-btn vx-btn--danger" data-delete-confirm="true">/, `${l}: Supprimer is the danger variant`);
      assert.match(del, /<button type="button" class="vx-btn vx-btn--secondary" autofocus="">[^<]+<\/button><button type="button" class="vx-btn vx-btn--danger"/, `${l}: Annuler autofocus, right before Supprimer`);
      assert.doesNotMatch(del, /vx-btn--danger"[^>]*autofocus|autofocus=""[^>]*vx-btn--danger/, `${l}: never focus the destructive button`);
    }
    assert.equal(voxDeleteNumberKept({ deleteReleasesNumber: false }), true);
    assert.ok(A.agent.kept.includes("{number}") && A.agent.released.includes("{number}"));
    assert.equal(A.agent.released, l === "fr" ? "Le numéro {number} sera libéré : il ne pourra pas être récupéré." : "The number {number} will be released: it can't be recovered.");

    // ── 7b. V6: saved address, voice picker, OFF legacy card ─────────────
    {
      const URL_SAVED = "https://agent.example.test/voix";
      const choice = { current: "voice-102", options: [
        { id: "voice-101", gender: "f" as const, recommended: true, sampleUrl: "/api/voice/samples/voice-mock-1/warm/fr?v=mock" },
        { id: "voice-102", gender: "m" as const, recommended: true },
      ] };
      const page = await agentPage(l, first.id, { ...deps(pageFour, WRITE_ON), loadDetail: async () => ({ ...first, url: URL_SAVED, voiceConfig: null, secretNeverShown: false }), loadVoiceChoice: async () => choice });
      const on = editorHtml(page);
      assert.ok(on.includes(`value="${URL_SAVED}"`), `${l}: the saved address in the field`);
      assert.ok(!/laiss|left empty/i.test(on), `${l}: no "left empty" help`);
      assert.equal((on.match(/<input type="radio"/g) ?? []).length, 2, `${l}: the voice picker`);
      assert.ok([...on.matchAll(/<input type="radio"[^>]*>/g)].map((m) => m[0].includes('checked=""')).join() === "false,true", `${l}: the agent's current voice (the 2nd row) checked`);
      assert.equal((on.match(/data-listen=/g) ?? []).length, 1, `${l}: Écouter only where a sample exists`);
      // 25/12: the server's word on the secret reaches the panel.
      const untested = { ...pageFour, connectors: pageFour.connectors.map((x) => (x.id === first.id ? { ...x, lastTestAt: null, lastTestOk: null } : x)) };
      for (const never of [true, false]) {
        const html = editorHtml(await agentPage(l, first.id, { ...deps(untested, WRITE_ON), loadDetail: async () => ({ ...first, url: URL_SAVED, voiceConfig: null, secretNeverShown: never }) }));
        assert.equal(html.includes("data-demo-secret"), never, `${l}: secretNeverShown ${never}`);
      }
      const offPage = editorHtml(await agentPage(l, first.id, { ...deps(pageFour, PROD), loadDetail: async () => ({ ...first, url: URL_SAVED, voiceConfig: null, secretNeverShown: false }), loadVoiceChoice: async () => choice }));
      assert.ok(offPage.includes(`data-saved-url="true">${URL_SAVED}</span>`), `${l}: write off → the saved address as text`);
      assert.ok(offPage.includes("data-voice-current") && !offPage.includes('type="radio"'), `${l}: write off → the voice as text`);
      // PATCH the picked voice (its slug, #666: the route maps it to our id), only when it changed.
      const r = recorder(() => ({ status: 200, body: { connector: first, page: null } }));
      const ed = createConnectorEditor({ connector: voxAgentOf(first), writable: true, fetchImpl: r.fetchImpl, saved: { url: URL_SAVED, voiceId: "noam" } });
      ed.setVoice("noam");
      assert.equal(ed.get().dirty, false, "same voice → nothing to save");
      ed.setVoice("liat");
      await ed.save();
      assert.deepEqual(r.calls[0].body, { voiceConfig: { voiceId: "liat" } }, "PATCH voiceConfig.voiceId");
      // A current voice outside the list (e.g. set by an admin): one plain line, not an option; no radio checked;
      // saving without a pick sends no voice, a pick replaces it.
      {
        const admin = { current: "voice-mock-9", options: [...choice.options, { id: "voice-mock-9", gender: "f" as const, recommended: false }] };
        const html = editorHtml(await agentPage(l, first.id, { ...deps(pageFour, WRITE_ON), loadDetail: async () => ({ ...first, url: URL_SAVED, voiceConfig: null, secretNeverShown: false }), loadVoiceChoice: async () => admin }));
        assert.ok(html.includes(`<p class="vx-editor__value" data-voice-outside="true">${esc(A.agent.voiceCurrentNamed.replace("{name}", A.voiceName.unnamed.f))}</p>`), `${l}: "Voix actuelle : Voix féminine" (an id without a name: never a number)`);
        assert.ok(!html.includes('value="9"') && !/checked=""[^>]*type="radio"|type="radio"[^>]*checked=""/.test(html), `${l}: not an option, nothing checked`);
        const outsideRow = (h2: string) => h2.slice(h2.indexOf("data-voice-outside-row"), h2.indexOf('class="vx-voices"'));
        assert.ok(!outsideRow(html).includes("data-listen"), `${l}: no sample for the current voice → no Écouter beside it`);
        const withSample = { ...admin, options: admin.options.map((o) => (o.id === "voice-mock-9" ? { ...o, sampleUrl: "/api/voice/samples/voice-mock-9/warm/fr?v=mock" } : o)) };
        const html2 = editorHtml(await agentPage(l, first.id, { ...deps(pageFour, WRITE_ON), loadDetail: async () => ({ ...first, url: URL_SAVED, voiceConfig: null, secretNeverShown: false }), loadVoiceChoice: async () => withSample }));
        assert.match(outsideRow(html2), /data-listen="unnamed">/, `${l}: its own sample → Écouter beside the line`);
        const otherHost = { ...admin, options: admin.options.map((o) => (o.id === "voice-mock-9" ? { ...o, sampleUrl: "https://elsewhere.example.test/9.wav" } : o)) };
        const html3 = editorHtml(await agentPage(l, first.id, { ...deps(pageFour, WRITE_ON), loadDetail: async () => ({ ...first, url: URL_SAVED, voiceConfig: null, secretNeverShown: false }), loadVoiceChoice: async () => otherHost }));
        assert.ok(!outsideRow(html3).includes("data-listen"), `${l}: another host's sample → nothing`);
        const r2 = recorder(() => ({ status: 200, body: { connector: first, page: null } }));
        const ed2 = createConnectorEditor({ connector: voxAgentOf(first), writable: true, fetchImpl: r2.fetchImpl, saved: { url: URL_SAVED, voiceId: "" } });
        ed2.setName("devis-atelier-2");
        await ed2.save();
        assert.deepEqual(r2.calls[0].body, { name: "devis-atelier-2" }, "saving without a pick sends no voice");
        ed2.setVoice("liat");
        await ed2.save();
        assert.deepEqual(r2.calls[1].body, { voiceConfig: { voiceId: "liat" } }, "a pick replaces it");
      }
      // A new address or a new secret voids the last test (« Dernier test » and the sentence); a new name keeps it.
      for (const [what, act, voids] of [
        ["address", async (e: ReturnType<typeof createConnectorEditor>) => (e.setUrl("https://other.example.test/voix"), e.save()), true],
        ["secret", async (e: ReturnType<typeof createConnectorEditor>) => e.confirmRegenerate(), true],
        ["name", async (e: ReturnType<typeof createConnectorEditor>) => (e.setName("autre-nom"), e.save()), false],
      ] as const) {
        const AT = "2026-12-04T10:00:00.000Z";
        const tested = { ...first, lastTestAt: AT, lastTestOk: true };
        const r3 = recorder((c: { url: string }) => (c.url.endsWith("/test") ? { status: 200, body: { ok: true, ms: 900, lastTestAt: AT } } : { status: 200, body: { connector: tested, page: null, generatedSecret: "mock-new-secret" } }));
        const ed3 = createConnectorEditor({ connector: voxAgentOf(tested), writable: true, fetchImpl: r3.fetchImpl, saved: { url: URL_SAVED, voiceId: "" } });
        await ed3.runTest("fr");
        assert.deepEqual(ed3.get().test, { kind: "ok", ms: 900 }, "presence: a pass is shown");
        await act(ed3);
        assert.equal(ed3.get().test === null, voids, `${what}: the shown result ${voids ? "is cleared" : "stays"}`);
        assert.equal(ed3.get().connector.lastTestAt, voids ? null : AT, `${what}: « Dernier test » ${voids ? "is cleared" : "stays"}`);
      }
      // The OFF legacy card: no switch, no Tester (its writes 404).
      const legacyOff = editor({ id: "legacy", derived: true, enabled: false, state: "off", deletable: false });
      assert.doesNotMatch(legacyOff, /role="switch"/, `${l}: legacy off → no switch`);
      assert.ok(!legacyOff.includes(`>${esc(A.agent.test)}</button>`), `${l}: legacy off → no Tester`);
      const legacyOn = editor({ id: "legacy", derived: true, enabled: true, state: "online", deletable: false });
      assert.match(legacyOn, /role="switch"/, `${l}: legacy on keeps its switch`);
    }

    // ── 8. Claims ────────────────────────────────────────────────────────
    const values = flatValues(A);
    assert.deepEqual(copyFigureOffenders(l, values), [], `${l}: account copy, no figure`);
    // M3: only the switch-on keys (VOX_ENGINE_CHOICE=on) may claim a per-agent engine.
    assert.deepEqual(flatValues(withoutEngineChoiceOnKeys(A, "Vox.account")).filter(perAgentEngineClaim), [], `${l}: no per-agent engine claim in the account copy`);
    for (const html of [on, off]) {
      const t = text(html);
      assert.ok(!perAgentEngineClaim(t), `${l}: no per-agent engine claim on the page`);
      assert.doesNotMatch(t, /\d\s?ms\b|\bp50\b|\bp95\b|médiane|median/i, `${l}: no latency figure`);
      // The holding line and the response limit are not the owner's to set: they live on « Fonctionnement » (vox-pages.test.ts).
      assert.ok(!html.includes("data-fixed") && !t.includes(VOX_MESSAGES[l].Vox.settings.holdValue) && !t.includes(VOX_MESSAGES[l].Vox.settings.limit), `${l}: neither fixed row on the agent page`);
      assert.ok(html.includes('data-account-fact="engine"') && !/engine[^>]*<select|<select[^>]*engine/i.test(html), `${l}: engine read-only, account fact`);
    }
  }
  assert.equal(voxEnginePerAgent({}), false, "M3 switch off by default");
  console.log("  ✓ pages: states, write off/on, no label, secret, delete wording, claims (fr, en)");

  // ── 6b. The regenerate warning, pinned to /aide (Vox.help.signature.secret) ──
  const OLD_STOPS: Record<VoxLocale, { help: RegExp; dialog: string }> = {
    fr: { help: /l'ancien cesse de valoir/, dialog: "L'ancien secret cessera de fonctionner immédiatement." },
    en: { help: /the old one stops working/, dialog: "The old secret will stop working immediately." },
  };
  const DELAY = /\d|heure|jour|minute|après|délai|hour|day|after|grace|later|plus tard/i;
  for (const l of VOX_LOCALES) {
    const help = VOX_MESSAGES[l].Vox.help.signature.secret;
    const dialog = VOX_MESSAGES[l].Vox.account.agent.regenerateBody;
    assert.equal(dialog, OLD_STOPS[l].dialog, `${l}: the VP's sentence`);
    assert.match(help, OLD_STOPS[l].help, `${l}: /aide says the old secret stops working`);
    // Same claim, no delay on either side: if /aide ever grants a grace period, this fails.
    const helpClause = help.slice(help.search(OLD_STOPS[l].help));
    assert.doesNotMatch(helpClause, DELAY, `${l}: /aide: no delay`);
    assert.doesNotMatch(dialog, DELAY, `${l}: dialog: no delay`);
  }
  for (const bad of ["l'ancien cesse de valoir après 24 heures.", "the old one stops working after a day."]) assert.match(bad, DELAY, `delay mutant caught: ${bad}`);
  for (const f of ["components/vox/AgentEditor.tsx", "lib/connectors/client/connector-editor-store.ts"]) assert.doesNotMatch(code(f), /window\.confirm|\bconfirm\(/, `${f}: no window.confirm`);
  console.log("  ✓ regenerate: warns first, sentence pinned to /aide");

  // ── 9. Requests and the store ───────────────────────────────────────────
  const row = conn({ id: "00000000-0000-4000-8000-0000000000aa", name: "agent-commandes", secretSet: true });
  // writable=false: no request, whatever is called.
  {
    const r = recorder(() => ({ status: 200, body: {} }));
    const ed = createConnectorEditor({ connector: row, writable: false, fetchImpl: r.fetchImpl });
    ed.setName("autre");
    await ed.save();
    await ed.setEnabled(false);
    ed.requestSecret();
    await ed.confirmRegenerate();
    ed.askDelete();
    await ed.confirmDelete();
    await ed.runTest("fr");
    assert.equal(r.calls.length, 0, "write off → zero requests");
    assert.equal(ed.get().confirmingRegenerate || ed.get().confirmingDelete, false, "write off → no dialog opens");
  }
  // Régénérer: confirm first, then the value ONCE, in memory.
  {
    const r = recorder((c) => ({ status: 200, body: { connector: { ...row, secretSet: true }, generatedSecret: c.body && (c.body as { rotateSecret?: boolean }).rotateSecret ? SECRET : undefined, page: null } }));
    const ed = createConnectorEditor({ connector: row, writable: true, fetchImpl: r.fetchImpl });
    ed.requestSecret();
    assert.equal(r.calls.length, 0, "Régénérer does not act at once");
    assert.equal(ed.get().confirmingRegenerate, true, "the warning opens");
    ed.cancelRegenerate();
    assert.equal(r.calls.length, 0, "cancel → nothing sent");
    assert.equal(ed.get().revealed, null);
    ed.requestSecret();
    await ed.confirmRegenerate();
    assert.deepEqual(r.calls, [{ url: `/api/dashboard/connectors/${row.id}`, method: "PATCH", body: { rotateSecret: true } }]);
    assert.equal(ed.get().revealed, SECRET, "the value after the confirmation");
    // A later save does not bring a secret back.
    ed.setName("agent-commandes-2");
    await ed.save();
    assert.deepEqual(r.calls[1].body, { name: "agent-commandes-2" });
    assert.equal(ed.get().revealed, SECRET, "still the one value shown, not a new one");
  }
  // Générer (no secret): acts at once (nothing to break).
  {
    const r = recorder(() => ({ status: 200, body: { connector: { ...row, secretSet: true }, generatedSecret: SECRET } }));
    const ed = createConnectorEditor({ connector: { ...row, secretSet: false }, writable: true, fetchImpl: r.fetchImpl });
    ed.requestSecret();
    await new Promise((res) => setTimeout(res, 0));
    assert.equal(r.calls.length, 1, "Générer acts at once");
    assert.equal(ed.get().confirmingRegenerate, false);
    assert.equal(ed.get().revealed, SECRET);
  }
  // Save: only what changed; url "" = kept; name required.
  {
    const r = recorder((c) => ({ status: 200, body: { connector: { ...row, ...(c.body as object) } } }));
    const ed = createConnectorEditor({ connector: row, writable: true, fetchImpl: r.fetchImpl });
    await ed.save();
    assert.equal(r.calls.length, 0, "nothing changed → nothing sent");
    ed.setName("  ");
    await ed.save();
    assert.deepEqual(ed.get().status, { kind: "refused", refused: "name" });
    assert.equal(r.calls.length, 0, "empty name refused locally");
    ed.setName("agent-commandes");
    ed.setUrl(" https://agent.example.test/voix ");
    ed.setMode("voice");
    await ed.save();
    assert.deepEqual(r.calls[0].body, { url: "https://agent.example.test/voix", mode: "voice" });
    assert.deepEqual(ed.get().status, { kind: "saved" });
    assert.equal(ed.get().draft.url, "https://agent.example.test/voix", "B7: the saved address stays shown");
    assert.equal(ed.get().dirty, false);
  }
  // Refusals → kinds (never the server's words).
  {
    const r = recorder(() => ({ status: 404, body: { error: "connectors_write_off" } }));
    const ed = createConnectorEditor({ connector: row, writable: true, fetchImpl: r.fetchImpl });
    await ed.setEnabled(false);
    assert.deepEqual(ed.get().status, { kind: "refused", refused: "write_off" });
    assert.equal(ed.get().connector.enabled, true, "a refused switch keeps the server's state");
  }
  assert.equal(connectorRefusal(400, { error: "unsafe_url", message: "x" }), "unsafe_url");
  assert.equal(connectorRefusal(409, { error: "first_connector_active" }), "first_connector_active");
  assert.equal(connectorRefusal(409, { error: "legacy_conversion_unacknowledged" }), "legacy_unacknowledged");
  assert.equal(connectorRefusal(404, { error: "not_found" }), "not_found");
  assert.equal(connectorRefusal(429, {}), "rate_limited");
  assert.equal(connectorRefusal(503, { error: "anything" }), "generic");
  // Delete: confirm first; the server's numberKept goes to the caller.
  for (const kept of [true, false, undefined]) {
    const r = recorder(() => ({ status: 200, body: { deletedId: row.id, ...(kept === undefined ? {} : { numberKept: kept }), page: null } }));
    let got: boolean | undefined | "none" = "none";
    const ed = createConnectorEditor({ connector: row, writable: true, fetchImpl: r.fetchImpl, onDeleted: (k) => (got = k) });
    ed.askDelete();
    assert.equal(r.calls.length, 0, "delete asks first");
    await ed.confirmDelete();
    assert.deepEqual(r.calls, [{ url: `/api/dashboard/connectors/${row.id}`, method: "DELETE", body: undefined }]);
    assert.equal(got, kept, `numberKept ${kept} handed over`);
  }
  // The legacy card: every write acknowledges the conversion; the new row takes over.
  {
    const legacy = conn({ id: "legacy", name: "", derived: true, deletable: false });
    const newId = "00000000-0000-4000-8000-0000000000bb";
    const r = recorder(() => ({ status: 200, body: { connector: { ...legacy, id: newId, derived: false, name: "" }, legacyConvertedId: newId } }));
    let converted = "";
    const ed = createConnectorEditor({ connector: legacy, writable: true, fetchImpl: r.fetchImpl, onConverted: (id) => (converted = id) });
    ed.askDelete();
    assert.equal(ed.get().confirmingDelete, false, "the legacy card is never deletable");
    await ed.setEnabled(false);
    assert.deepEqual(r.calls[0], { url: "/api/dashboard/connectors/legacy", method: "PATCH", body: { enabled: false, acknowledgeLegacyConversion: true } });
    assert.equal(converted, newId);
    await ed.setEnabled(true);
    assert.equal(r.calls[1].url, `/api/dashboard/connectors/${newId}`, "the next write targets the new row");
    assert.deepEqual(r.calls[1].body, { enabled: true });
  }
  // The test: a pass keeps the route's ms (V10: this try's time), a failure none.
  assert.deepEqual(testOutcome(200, { ok: true, ms: 812, lastTestAt: "x" }), { kind: "ok", ms: 812 });
  assert.deepEqual(testOutcome(200, { ok: false, reason: "timeout", ms: 2501, mode: "lead", budgetMs: 2500 }), { kind: "failed", reason: "timeout" });
  assert.deepEqual(testOutcome(200, { ok: false, reason: "timeout" }), { kind: "failed", reason: "timeout" });
  assert.deepEqual(testOutcome(200, { ok: false, reason: "new_reason" }), { kind: "failed", reason: "generic" });
  assert.deepEqual(testOutcome(429, { error: "rate_limited" }), { kind: "refused", refused: "rate_limited" });
  {
    const r = recorder(() => ({ status: 200, body: { ok: true, ms: 812 } }));
    assert.deepEqual(await connectorRequests(r.fetchImpl).test(row.id, "fr"), { kind: "ok", ms: 812 });
    assert.deepEqual(r.calls[0], { url: `/api/dashboard/connectors/${row.id}/test`, method: "POST", body: { language: "fr" } });
  }
  // A secret is only taken from a rotate's answer.
  {
    const r = recorder(() => ({ status: 200, body: { connector: row, generatedSecret: SECRET } }));
    const p = await connectorRequests(r.fetchImpl).patch(row.id, { name: "x" });
    assert.ok(p.ok && p.generatedSecret === null, "no rotate → no secret kept");
  }
  console.log("  ✓ store + requests: write off sends nothing, confirm-first, once, kinds, legacy");

  // V10 (VP): the agent page after a pass says this try's time; a SAVED mode
  // change drops it for "Le mode a changé : relancez le test."; a save
  // without a mode change keeps it. The server render holds no time.
  {
    const line = (l: VoxLocale, st: Parameters<typeof testStateMessage>[0]) => {
      const m = testStateMessage(st, l);
      return m === null ? null : voxT(l)(m.key, m.values);
    };
    const r = recorder((c) =>
      c.url.endsWith("/test")
        ? { status: 200, body: { ok: true, ms: 1800, mode: "lead", budgetMs: 2500, lastTestAt: "2026-12-04T10:00:00.000Z" } }
        : { status: 200, body: { connector: { ...row, ...(c.body as object), ...((c.body as { mode?: string }).mode ? { lastTestAt: null, lastTestOk: null } : {}) } } },
    );
    const ed = createConnectorEditor({ connector: row, writable: true, fetchImpl: r.fetchImpl });
    await ed.runTest("fr");
    assert.equal(line("fr", ed.get().test), "Votre agent a répondu en 1,8\u00a0s sur cet essai.");
    assert.equal(line("en", ed.get().test), "Your agent answered in 1.8\u00a0s on this try.");
    ed.setName("autre-nom");
    await ed.save();
    assert.ok(typeof ed.get().test === "object" && ed.get().test !== null, "a save without a mode change keeps the test");
    ed.setMode("voice");
    await ed.save();
    assert.equal(r.calls.at(-1)!.body && (r.calls.at(-1)!.body as { mode?: string }).mode, "voice", "the mode change is saved");
    assert.equal(ed.get().test, "mode_changed");
    assert.equal(line("fr", ed.get().test), "Le mode a changé : relancez le test.");
    assert.equal(line("en", ed.get().test), "The mode changed: run the test again.");
    assert.ok(!JSON.stringify(ed.get().test).includes("1800"), "the old time is dropped");
    for (const l of VOX_LOCALES) {
      const html = wrap(l, h(AgentEditor, { locale: l, agent: voxAgentOf(row), write: true, lastCallText: null, lastTestText: null, savedUrl: null, voiceChoice: null }));
      assert.doesNotMatch(html, /sur cet essai|on this try|répondu en|answered in/, `${l}: no time in the server render of the agent page`);
      assert.ok(html.includes(`data-test=""`), `${l}: the test line is empty on the server`);
    }
    console.log("  ✓ V10: the agent page's test time and the mode-change line (store + sentence + server render)");
  }

  // ── VP 04/12: a paused trial's released number on "Mes agents" ──────────
  // The page reads loadVoxAccount's numberReleasedAtPause (#558: loadNumberReleasedAtPause,
  // asked while in trial, false on a read error) as `=== true`.
  {
    const SENTENCE = {
      fr: "Le numéro de votre agent a été libéré à la fin de l'essai.",
      en: "Your agent's number was released at the end of the trial.",
    } as const;
    const WRITE = { fr: "Écrivez-nous pour poursuivre.", en: "Write to us to continue." } as const;
    const RELEASED = { fr: "Numéro libéré", en: "Number released" } as const;
    const released = conn({ name: "agent-libere", numberE164: null, state: "setup_incomplete", setupIssue: "no_number" });
    const live = conn({ name: "agent-vivant", numberE164: "+33100000009" });
    const view = voxAgentsView(pageOf([released, live]), voxAccess(WRITE_ON, false));
    const cardOf = (html: string, name: string) => html.split('<li class="vx-agent"').find((c) => c.includes(`>${name}</a>`))!.split("</li>")[0];
    const E164ISH = /\+\d|\d{2}[\s.]\d{2}[\s.]\d{2}/;
    for (const l of VOX_LOCALES) {
      const A = VOX_MESSAGES[l].Vox.account;
      assert.equal(A.agents.numberReleased, RELEASED[l]);
      assert.equal(A.billing.plan.numberReleased, SENTENCE[l], `${l}: one sentence for both pages`);
      // Released: the notice + « Numéro libéré » on the numberless card; never a number on it.
      const on = wrap(l, h(AgentList, { view, locale: l, timeZone: "Europe/Paris", numberReleased: true }));
      assert.ok(on.includes(`data-number-released="true">${esc(SENTENCE[l])}</p>`), `${l}: true → the notice`);
      // VP 07/12: « Écrivez-nous pour poursuivre. » only as the support mailto (an address set).
      assert.ok(!on.includes(esc(WRITE[l])), `${l}: no contact → no « write to us »`);
      // T1: the support WhatsApp link (lib/support-contact.ts), never a mailto.
      const waUrl = supportWhatsappUrl("vox", l, { SUPPORT_WHATSAPP: "15550000000" })!;
      const linked = wrap(l, h(AgentList, { view, locale: l, timeZone: "Europe/Paris", numberReleased: true, supportUrl: waUrl }));
      assert.ok(linked.includes(`data-number-released="true">${esc(SENTENCE[l])} <a class="vx-lnk" href="${waUrl.replace(/'/g, "&#x27;")}" target="_blank" rel="noopener noreferrer" data-support-wa="true">${esc(WRITE[l])}</a></p>`), `${l}: WhatsApp set → the link`);
      const relCard = cardOf(on, "agent-libere");
      assert.ok(relCard.includes(`data-number-line="none">${RELEASED[l]}</p>`), `${l}: the released card says so`);
      assert.ok(!relCard.includes(esc(A.agents.noNumber)), `${l}: not the usual no-number text`);
      assert.doesNotMatch(relCard, E164ISH, `${l}: a released card never shows a number`);
      assert.doesNotMatch(relCard, /vx-numcopy/, `${l}: no copy control on a released card`);
      // The released card: « En pause », no « À terminer », no setup line, no
      // « Reprendre »; ONE action, « Voir votre offre » → facturation.
      const K = VOX_MESSAGES[l].Vox.kit;
      const PAUSED = { fr: "En pause", en: "Paused" } as const;
      const SEE_PLAN = { fr: "Voir votre offre", en: "See your plan" } as const;
      assert.ok(relCard.includes(`data-pill="paused"`), `${l}: the card's pill is paused`);
      assert.match(relCard, new RegExp(`<span class="vx-pill vx-pill--[a-z_]+" data-state="[a-z_]+">(?:<span class="vx-pill__dot" aria-hidden="true"></span>)?${PAUSED[l]}</span>`), `${l}: « ${PAUSED[l]} »`);
      assert.ok(!relCard.includes(K.pill.setup_incomplete) && !relCard.includes('data-state="setup_incomplete"'), `${l}: no « À terminer »`);
      assert.ok(!relCard.includes(esc(A.agents.setup.no_number)), `${l}: no "assign a number" line`);
      assert.ok(!relCard.includes("data-resume") && !relCard.includes("/compte/agents/nouveau") && !relCard.includes(esc(A.agents.resume)), `${l}: no Reprendre to the wizard`);
      assert.ok(relCard.includes(`data-see-plan="true"><a class="vx-lnk" href="/${l}/compte/facturation">${SEE_PLAN[l]}</a>`), `${l}: « ${SEE_PLAN[l]} » → facturation`);
      assert.doesNotMatch(relCard, /Activer votre offre|Activate your plan/, `${l}: never « Activer votre offre »`);
      // A card that still has its own number keeps it.
      const liveCard = cardOf(on, "agent-vivant");
      assert.ok(liveCard.includes(formatPhone("+33100000009")) && !liveCard.includes(RELEASED[l]), `${l}: a live number stays`);
      assert.ok(!liveCard.includes(PAUSED[l]) && !liveCard.includes("data-see-plan"), `${l}: a live card keeps its own pill, no offer link`);
      // Not released (false / absent): unchanged.
      for (const [why, props] of [["false", { numberReleased: false }], ["absent", {}]] as const) {
        const off = wrap(l, h(AgentList, { view, locale: l, timeZone: "Europe/Paris", ...props }));
        assert.ok(!off.includes("data-number-released") && !off.includes(esc(SENTENCE[l])), `${l} ${why}: no notice`);
        assert.ok(!off.includes(RELEASED[l]), `${l} ${why}: no « Numéro libéré »`);
        const offCard = cardOf(off, "agent-libere");
        assert.ok(offCard.includes(esc(A.agents.noNumber)), `${l} ${why}: the usual no-number text`);
        assert.ok(offCard.includes(`data-state="setup_incomplete">${esc(VOX_MESSAGES[l].Vox.kit.pill.setup_incomplete)}</span>`), `${l} ${why}: « À terminer » unchanged`);
        assert.ok(offCard.includes(`href="/${l}/compte/agents/nouveau?agent=${released.id}"`) && offCard.includes(`>${esc(A.agents.resume)}</a>`), `${l} ${why}: Reprendre unchanged`);
        assert.ok(!offCard.includes("data-see-plan") && !offCard.includes(`data-pill="paused"`), `${l} ${why}: no paused card`);
        assert.ok(cardOf(off, "agent-vivant").includes(formatPhone("+33100000009")), `${l} ${why}: the number when present`);
      }
      // The page itself, fed through #558's dep (a paused trial account).
      setRequestHeaders({ [SITE_HEADER]: "vox" });
      const trial = { ...pageOf([released, live]), limits: { max: 1, used: 2, inTrial: true } };
      const pageWith = (loader?: VoxAccountDeps["loadNumberReleasedAtPause"]) => list(l, { ...deps(trial, WRITE_ON), ...(loader ? { loadNumberReleasedAtPause: loader } : {}) });
      const shown = await pageWith(async () => true);
      assert.ok(shown.includes(`data-number-released="true">${esc(SENTENCE[l])}</p>`), `${l}: the page: released → the notice`);
      const shownCard = cardOf(shown, "agent-libere");
      assert.ok(shownCard.includes(RELEASED[l]) && shownCard.includes(PAUSED[l]) && shownCard.includes("data-see-plan") && !shownCard.includes("data-resume"), `${l}: the page: the released card`);
      for (const [why, loader] of [
        ["false", async () => false],
        ["absent", undefined],
        ["read error", async () => Promise.reject(new Error("mock read error"))],
      ] as const) {
        const page = await pageWith(loader);
        assert.ok(!page.includes("data-number-released") && !page.includes(RELEASED[l]), `${l} ${why}: nothing on the page`);
        assert.ok(cardOf(page, "agent-libere").includes(esc(A.agents.noNumber)), `${l} ${why}: the page's usual no-number text`);
      }
      // « Voir votre offre » ONCE per page: when a card carries it (the released
      // card), the add line keeps its sentence WITHOUT the link; otherwise the add
      // line keeps its link. The page at the trial limit, paused or running.
      const planLinks = (html: string) => html.split(`href="/${l}/compte/facturation">${SEE_PLAN[l]}</a>`).length - 1;
      const addLineOf = (html: string) => {
        const i = html.indexOf('data-add="trial"');
        assert.ok(i >= 0, `${l}: the page has the trial add line`);
        return html.slice(i).split("</div>")[0];
      };
      const ADD_SENTENCE = esc(A.agents.trialPaused); // « L'ajout d'agents fait partie de l'offre. » ends both trial sentences
      const atLimit = (cs: ConnectorView[]) => ({ ...pageOf(cs, { ok: false, reason: "trial_limit", price: null } as ConnectorsPageView["canAdd"]), limits: { max: 1, used: cs.length, inTrial: true } });
      const limitPage = (cs: ConnectorView[], paused: boolean, releasedAtPause: boolean) =>
        list(l, { ...deps(atLimit(cs), WRITE_ON), loadTrialState: async () => ({ paused, reused: false }), loadNumberReleasedAtPause: async () => releasedAtPause });
      // Paused + released: exactly ONE link (the card's), the add-line sentence still there.
      const pausedReleased = await limitPage([released, live], true, true);
      assert.equal(planLinks(pausedReleased), 1, `${l}: paused + released → exactly ONE « ${SEE_PLAN[l]} »`);
      assert.ok(cardOf(pausedReleased, "agent-libere").includes("data-see-plan"), `${l}: the one link is the released card's`);
      assert.ok(addLineOf(pausedReleased).includes(ADD_SENTENCE), `${l}: the add-line sentence stays`);
      assert.ok(!addLineOf(pausedReleased).includes("data-see-plan") && !addLineOf(pausedReleased).includes("<a "), `${l}: the add line carries no link`);
      // Mutant: the add line's link back on a released page → 2 links → the count rule fails.
      const mutant = pausedReleased.replace(`${ADD_SENTENCE}</p>`, `${ADD_SENTENCE}</p><p class="vx-note" data-see-plan="true"><a class="vx-lnk" href="/${l}/compte/facturation">${SEE_PLAN[l]}</a></p>`);
      assert.equal(planLinks(mutant), 2, `${l}: the mutant puts the add line's link back`);
      assert.notEqual(planLinks(mutant), 1, `${l}: mutant caught`);
      // A running trial → the add line's link.
      const running = await limitPage([released, live], false, false);
      assert.ok(addLineOf(running).includes(`data-see-plan="true"><a class="vx-lnk" href="/${l}/compte/facturation">${SEE_PLAN[l]}</a>`), `${l}: running trial → the add line's link`);
      assert.equal(planLinks(running), 1, `${l}: running trial → one link, the add line's`);
      // Paused without a released card → the add line's link.
      for (const [why, cs, rel] of [
        ["nothing released", [released, live], false],
        ["released, but every card has its number", [live], true],
      ] as const) {
        const page = await limitPage([...cs], true, rel);
        assert.ok(addLineOf(page).includes(ADD_SENTENCE) && addLineOf(page).includes("data-see-plan"), `${l} paused, ${why} → the add line's link`);
        assert.equal(planLinks(page), 1, `${l} paused, ${why} → one link`);
      }
    }
    // The page passes the server's flag strictly (`=== true`), to the shared notice.
    const renderSrc = readFileSync(path.join(__dirname, "../../app/vox-site/[locale]/compte/render.tsx"), "utf8");
    assert.match(renderSrc, /numberReleased=\{numberReleasedAtPause === true\}/);
    assert.match(renderSrc, /supportUrl=\{supportWhatsappUrl\("vox", l, deps\.env\)\}\s*\/>/, "the agents page hands the WhatsApp link to the notice");
    for (const f of ["components/vox/AgentList.tsx", "app/vox-site/[locale]/compte/billing-render.tsx"]) {
      assert.match(readFileSync(path.join(__dirname, "../..", f), "utf8"), /<NumberReleasedNotice t=\{t\} waUrl=\{supportUrl\} \/>/, `${f}: the one notice component, with the WhatsApp link`);
    }
    console.log("  ✓ released number: the notice + « Numéro libéré » only when true; a released card never shows a number (FR + EN)");
  }
  // ── VP 04/12: numberReleasedAtPause on /compte/agents (a paused account lands here) ──
  {
    const trialPage = (cs: ConnectorView[]): ConnectorsPageView => ({ ...pageOf(cs), limits: { max: 1, used: cs.length, inTrial: true } });
    let asked = 0;
    const flagOf = async (page: ConnectorsPageView, loader?: (id: string) => Promise<boolean>) => {
      asked = 0;
      const counted = loader ? (id: string) => (asked++, loader(id)) : undefined;
      return (await loadVoxAccount("fr", { ...deps(page, PROD), ...(counted ? { loadNumberReleasedAtPause: counted } : {}) })).numberReleasedAtPause;
    };
    // The loader stands for lib/connectors/trial-end-number.ts numberReleasedAtPause (paused AND the release event).
    assert.equal(await flagOf(trialPage([]), async (id) => id === "user-mock"), true, "trial_paused + released → true");
    assert.equal(asked, 1);
    assert.equal(await flagOf(trialPage([]), async () => false), false, "trial_paused without a release → false");
    assert.equal(await flagOf(pageOf([]), async () => true), false, "active → false");
    assert.equal(asked, 0, "active: the helper is not even called");
    assert.equal(await flagOf(trialPage([]), async () => Promise.reject(new Error("db down"))), false, "a rejected read → false, the page still loads");
    assert.equal(await flagOf(trialPage([]), () => { throw new Error("sync throw"); }), false, "a thrown read → false");
    assert.equal(await flagOf(trialPage([])), false, "no loader → false");

    // The card after the release: releaseAccountClaims sets connectors.phone_number_id NULL
    // at its START (even when the provider release fails, the claim "releasing"), so
    // loadConnectorRows' left join gives numberE164 null (the DB suite checks it for real).
    const released = conn({ name: "agent-libere", numberE164: null, state: "online" });
    const d = await loadVoxAccount("fr", { ...deps(trialPage([released]), PROD), loadNumberReleasedAtPause: async () => true });
    assert.equal(d.page.connectors[0].numberE164, null);
    const card = d.view.agents[0];
    assert.deepEqual([card.number, card.numberLine, card.pill], [null, "none", "setup_incomplete"], "a numberless card is never shown live");
    const html = await list("fr", { ...deps(trialPage([released]), PROD), loadNumberReleasedAtPause: async () => true });
    assert.doesNotMatch(html, /\+33 ?1 ?00|\+33100000/, "no number on the card");
    assert.doesNotMatch(text(html), /En ligne/, "not « En ligne »");
    console.log("  ✓ numberReleasedAtPause on the agents page: paused + released only, active never asks, fail-open; the released card shows no number");
  }

  console.log("vox-account: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
