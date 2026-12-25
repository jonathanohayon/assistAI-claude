// V6: the add-agent wizard ("/compte/agents/nouveau[?agent=<id>]").
//   1. the page per state: write closed → V5's read-only line, zero controls;
//      the server refuses one more agent → V5's line for that reason, zero
//      controls; open → the three steps; resume: unknown id → 404, an agent
//      with its number → its settings page, a numberless one → step 3;
//   2. switches on the server only: numbers off / dry / admin / on → one
//      boolean; no env name in any client file;
//   3. the flow, headless (the store): step 1's checks (mirroring the
//      server's shape rules), the create WITHOUT a number, the secret ONCE
//      then gone, back = the same agent (a PATCH, never a second create),
//      a double click = one create; step 2's outcomes in words (a pass with
//      this try's time, V10), a mode saved after a test → "run it again",
//      continuing without a pass; step 3's propose / see another / claim;
//   4. the idempotency key: one per (attempt, connector, number), reused on
//      a retry and a double click (ONE claim request), new after a success or
//      a terminal refusal, new for another number or another connector;
//   5. every refusal kind has its sentence (FR + EN), never a raw code;
//   6. writes off / numbers off: no request at all from the store;
//   7. a numberless agent: never "En ligne", the no_number line, "Reprendre"
//      (write open only), it counts;
//   8. copy rules: no figure, no per-agent engine, no editable holding line,
//      no other site, no supplier voice name; the voice list.
// Mutants: scripts/tests/vox-wizard mutants are run by hand (see the PR).
// Mock data only (+972 5x / +1555 dry numbers, agent.example.test), no DB,
// no network.
// Run with:  npx tsx scripts/tests/vox-wizard.test.ts
import { supportWhatsappUrl } from "../../lib/support-contact";
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { loadVoxAccount, type VoxAccountDeps } from "../../app/vox-site/[locale]/compte/account-source";
import { renderAgentsPage, renderWizardPage } from "../../app/vox-site/[locale]/compte/render";
import { voxWizardView } from "../../app/vox-site/[locale]/compte/wizard-source";
import { voxAgentOf, voxAgentsView } from "../../components/vox/agents";
import { AgentWizard } from "../../components/vox/AgentWizard";
import { ClaimNotice } from "../../components/vox/ClaimNotice";
import { CLAIM_SEE_PLAN, createSeesPlan } from "../../lib/connectors/client/claim-see-plan";
import { DEFAULT_CONNECTOR_LIMITS } from "../../lib/connectors/limits";
import { VOX_MESSAGES, voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { ToastProvider } from "../../components/vox/Toast";
import { voxCurrentOutsideList, voxPickableVoices, voxVoiceChoiceView, type VoxVoiceChoice } from "../../components/vox/voices";
import type { TenantVoiceChoice } from "../../lib/voice/choice";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import {
  claimRefusal,
  createRefusal,
  proposeRefusal,
  type ClaimRefusal,
  type CreateRefusal,
  type ProposeRefusal,
} from "../../lib/connectors/client/wizard-requests";
import { SAMPLE_AGENT_URL } from "../../lib/sample-agent";
import { CLAIM_IN_PROGRESS_TRIES, createWizard, detailsProblem, wizardTestDone, type WizardInput } from "../../lib/connectors/client/wizard-store";
import { testAfterChange, testAfterModeChange, testOutcome } from "../../lib/connectors/client/connector-requests";
import { testStateMessage } from "../../components/vox/test-result";
import { voxT } from "../../components/vox/i18n";
import { addressHelpWanted, refusedAddress, wizardUrlProblem } from "../../lib/connectors/client/wizard-url";
import { NUMBER_GATE_REFUSALS, type NumberStanding } from "../../lib/connectors/number-cost-kind";
import type { ConnectorsPageView, ConnectorView } from "../../lib/connectors/types";
import { ALLOWED_PORTS, checkAgentUrlShape } from "../../lib/net/safe-url";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { setRequestHeaders } from "./lib/site-render-harness";
import { copyFigureOffenders, EDITABLE_HOLD, perAgentEngineClaim, withoutEngineChoiceOnKeys } from "./lib/vox-source-rules";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'])\/\/.*$/gm, "$1");
const LABEL = "LABEL-ADMIN-ONLY-MOCK";
const SECRET = "whsec_mock_9c4e1a7b2d6f0835";
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const flatValues = (o: unknown): string[] => (typeof o === "string" ? [o] : o && typeof o === "object" ? Object.values(o).flatMap(flatValues) : []);
const CONTROLS = /<(?:button|input|select|textarea|dialog)\b|role="switch"/;

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

function conn(over: Partial<ConnectorView> = {}): ConnectorView {
  return {
    id: uuid(),
    name: "agent-commandes",
    numberE164: "+972500000001",
    numberLabel: LABEL,
    mode: "lead",
    enabled: true,
    derived: false,
    state: "online",
    lastCallAt: null,
    lastTestAt: null,
    lastTestOk: null,
    secretSet: true,
    deletable: true,
    ...over,
  };
}
const pageOf = (connectors: ConnectorView[], canAdd: ConnectorsPageView["canAdd"] = { ok: true, price: null }, inTrial = false): ConnectorsPageView => ({
  connectors,
  limits: { max: inTrial ? 1 : 5, used: connectors.length, inTrial },
  canAdd,
  legacyConversion: { willConvert: false, numberE164: null },
});
const SAMPLE = "/api/voice/samples/liat/warm/fr?v=mock";
// The server's choice (our catalogue ids); the page gets it by SLUG (issue #666):
// voice-101 « Liat », voice-102 « Noam », voice-104 « Shani », voice-105 « Hugo », voice-107 « Gali ».
const TENANT_CHOICE: TenantVoiceChoice = {
  current: "voice-107",
  options: [
    { id: "voice-101", gender: "f", recommended: true, sampleUrl: SAMPLE },
    { id: "voice-102", gender: "m", recommended: true },
    { id: "voice-104", gender: "f", recommended: true, sampleUrl: "https://elsewhere.example.test/a.wav" },
    { id: "voice-105", gender: "m", recommended: false },
    { id: "voice-107", gender: "f", recommended: false },
  ],
};
const CHOICE: VoxVoiceChoice = voxVoiceChoiceView(TENANT_CHOICE)!;
const VOICE_IDS = voxPickableVoices(CHOICE).map((v) => v.slug);
function deps(page: ConnectorsPageView | null, env: Record<string, string | undefined>, o: { userId?: string | null; admin?: boolean; choice?: TenantVoiceChoice | null } = {}): VoxAccountDeps {
  return {
    userId: async () => (o.userId === undefined ? "user-mock" : o.userId),
    isAdmin: async () => o.admin === true,
    loadPage: async () => page,
    loadVoiceChoice: async () => (o.choice === undefined ? TENANT_CHOICE : o.choice),
    env,
  };
}
const PROD = { CLIENT_AGENT: "all", CAMPAIGN_DISPATCH: "dry" };
const WRITE_ON = { ...PROD, CONNECTORS_WRITE: "on" };
const DRY = { ...WRITE_ON, CONNECTOR_NUMBERS: "dry" };

const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(ToastProvider, null, node))));
const wizardPage = async (l: VoxLocale, d: VoxAccountDeps, agent: string | null = null) => wrap(l, await renderWizardPage(l, d, agent));
const agentsPage = async (l: VoxLocale, d: VoxAccountDeps) => wrap(l, await renderAgentsPage(l, d));
async function thrown(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
    return "";
  } catch (e) {
    return String((e as { digest?: string })?.digest ?? e);
  }
}

// ── A fake server: every route the wizard calls, scripted per test ──────────
type Call = { url: string; method: string; body: Record<string, unknown> | undefined };
type Answer = { status: number; body: unknown } | "throw";
function fakeServer(script: Partial<Record<"create" | "update" | "test" | "propose" | "claim", (c: Call, i: number) => Answer>>) {
  const calls: Call[] = [];
  const count: Record<string, number> = {};
  const route = (c: Call) =>
    c.url === "/api/dashboard/connectors" && c.method === "POST"
      ? "create"
      : c.url.startsWith("/api/dashboard/connectors/numbers/propose")
        ? "propose"
        : c.url === "/api/dashboard/connectors/numbers/claim"
          ? "claim"
          : c.url.endsWith("/test")
            ? "test"
            : c.method === "PATCH"
              ? "update"
              : "unknown";
  const fetchImpl = async (url: string, init?: RequestInit) => {
    const c: Call = { url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    const r = route(c);
    count[r] = (count[r] ?? 0) + 1;
    const fn = script[r as keyof typeof script];
    // Lets two clicks land while the first request is in flight.
    await new Promise((res) => setTimeout(res, 5));
    const a: Answer = fn ? fn(c, count[r] - 1) : { status: 500, body: { error: "unscripted" } };
    if (a === "throw") throw new TypeError("network down (mock)");
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { "Content-Type": "application/json" } });
  };
  return { calls, fetchImpl, of: (r: string) => calls.filter((c) => route(c) === r) };
}
const CREATED = (id = "11111111-1111-4111-8111-111111111111") => ({ status: 201, body: { connector: { id, name: "agent-commandes", mode: "lead", numberLabel: LABEL }, generatedSecret: SECRET, page: {} } });
const OFFERS = ["+972500000101", "+972500000102", "+972500000103"];
// One number per proposal (each with its own token), the shape the API answers with one number left.
const PROPOSE = (_c: Call, i: number): Answer =>
  OFFERS[i]
    ? { status: 200, body: { numbers: [{ e164: OFFERS[i], label: LABEL }], number: { e164: OFFERS[i], label: LABEL }, offerToken: `tok-${i}` } }
    : { status: 200, body: { numbers: [], number: null, offerToken: null } };
// The list API: five numbers per proposal (+972500000201…), a fresh token each time.
const LIST = (i: number) => Array.from({ length: 5 }, (_, k) => `+9725000002${String(i * 5 + k + 1).padStart(2, "0")}`);
const PROPOSE_LIST = (_c: Call, i: number): Answer => ({
  status: 200,
  body: { numbers: LIST(i).map((e164) => ({ e164, label: LABEL })), number: { e164: LIST(i)[0], label: LABEL }, offerToken: `list-tok-${i}` },
});
const CONNECTOR_Q = `connectorId=${encodeURIComponent("11111111-1111-4111-8111-111111111111")}`;
let keys = 0;
const input = (f: ReturnType<typeof fakeServer>, over: Partial<WizardInput> = {}): WizardInput => ({
  writable: true,
  numbersOpen: true,
  allowedPorts: ALLOWED_PORTS,
  voiceIds: VOICE_IDS,
  initialVoiceId: CHOICE.current,
  fetchImpl: f.fetchImpl,
  newKey: () => `key-${++keys}`,
  retryDelayMs: 0,
  ...over,
});
async function toStep3(f: ReturnType<typeof fakeServer>, over: Partial<WizardInput> = {}) {
  const w = createWizard(input(f, over));
  w.setName("agent-commandes");
  w.setUrl("https://agent.example.test/tamara");
  await w.submitDetails();
  await w.submitDetails();
  await w.toNumber();
  return w;
}

async function main() {
  setRequestHeaders({ [SITE_HEADER]: "vox" });

  // ── 1. The page, per state ──────────────────────────────────────────────
  for (const l of VOX_LOCALES) {
    const A = VOX_MESSAGES[l].Vox.account;
    // No session → the vox sign-in page.
    assert.match(await thrown(() => renderWizardPage(l, deps(pageOf([]), WRITE_ON, { userId: null }), null)), new RegExp(`/${l}/connexion`), `${l}: no session → sign-in`);
    // Write closed (prod): V5's read-only line + back, zero controls.
    const off = await wizardPage(l, deps(pageOf([]), PROD));
    assert.ok(off.includes('data-wizard="read_only"') && off.includes(esc(A.agents.readOnly)), `${l}: write off → read-only line`);
    assert.ok(off.includes(`href="/${l}/compte/agents"`), `${l}: write off → back to the list`);
    assert.doesNotMatch(off, CONTROLS, `${l}: write off → zero controls`);
    assert.ok(!off.includes("vx-wizard"), `${l}: write off → no step at all`);
    // The server refuses one more agent: V5's line, zero controls, never a payment state.
    for (const [reason, key, line] of [
      ["trial_limit", "trial", A.agents.trial.split("{")[0]],
      ["max_reached", "max", A.agents.max.split("{")[0]],
      ["orders_closed", "soon", A.agents.soon],
    ] as const) {
      const html = await wizardPage(l, deps(pageOf([conn()], { ok: false, reason, price: { monthly: 23, currency: "EUR" } }, reason === "trial_limit"), WRITE_ON));
      assert.ok(html.includes('data-wizard="cant_add"') && html.includes(`data-add="${key}"`), `${l}: canAdd ${reason} → V5's ${key} line`);
      assert.ok(line === "" || html.includes(esc(line.trim())), `${l}: ${reason} words`);
      assert.doesNotMatch(html, CONTROLS, `${l}: ${reason} → zero controls`);
      assert.ok(!/€|₪|EUR|ILS/.test(html), `${l}: ${reason} → no price`);
    }
    // Open: the three steps, step 1's controls, no number yet.
    const on = await wizardPage(l, deps(pageOf([]), DRY));
    assert.ok(on.includes('data-step="details"'), `${l}: open → step 1`);
    for (const s of ["details", "test", "number"] as const) assert.ok(on.includes(esc(A.wizard.steps[s])), `${l}: indicator names ${s}`);
    assert.ok(on.includes('aria-current="step"') && (on.match(/aria-current="step"/g) ?? []).length === 1, `${l}: one current step`);
    assert.equal((on.match(/<input\b(?![^>]*type="radio")/g) ?? []).length, 1, `${l}: the name alone (a new agent starts on the demo: no address to type)`);
    assert.equal((on.match(/<select\b/g) ?? []).length, 1, `${l}: the role`);
    const voiceRadios = [...on.matchAll(/<input type="radio"[^>]*>/g)].map((m) => m[0]).filter((m) => /name="[^"]*-voice"/.test(m));
    assert.equal(voiceRadios.length, 3, `${l}: only the server's recommended voices`);
    assert.ok(!on.includes('value="8"') && !on.includes('value="9"'), `${l}: a non-recommended voice is never listed`);
    assert.ok(voiceRadios.map((m) => m.includes('checked=""')).join() === "true,false,false", `${l}: the account's voice isn't listed → the first recommended one is preselected`);
    assert.ok(on.includes(esc(A.wizard.details.voiceLater)), `${l}: "you can change the voice later"`);
    assert.ok(on.includes(`data-next="details"`) && !on.includes("data-claim") && !on.includes("tel:"), `${l}: nothing to claim on step 1`);
    assert.ok(on.includes('data-agent-choice="demo"') && !on.includes(esc(A.wizard.details.urlHelp.split("{")[0])), `${l}: the demo is chosen: no address help (its ports: vox-sample-address.test.ts)`);
    assert.ok(!on.includes(LABEL), `${l}: no numberLabel`);
    // Resume: unknown id → 404; with a number → its settings; numberless → step 3.
    const numberless = conn({ name: "sans-numero", numberE164: null, state: "online" });
    const withNumber = conn({ name: "avec-numero" });
    const page = pageOf([withNumber, numberless], { ok: false, reason: "trial_limit", price: null }, true);
    assert.match(await thrown(() => renderWizardPage(l, deps(page, DRY), uuid())), /NEXT_HTTP_ERROR_FALLBACK;404/, `${l}: resume unknown → 404`);
    assert.match(await thrown(() => renderWizardPage(l, deps(page, DRY), withNumber.id)), new RegExp(`NEXT_REDIRECT;[a-z]+;/${l}/compte/agents/${withNumber.id};`), `${l}: resume an agent with its number → its settings`);
    const resumed = await wizardPage(l, deps(page, DRY), numberless.id);
    assert.ok(resumed.includes('data-step="number"') && resumed.includes(esc(A.wizard.number.resumed)), `${l}: resume → step 3 (even at the trial limit: it already counts)`);
    assert.ok(!resumed.includes("data-numbers"), `${l}: resume, numbers dry → no "soon" line`);
    // Resume with numbers closed: the neutral line, no claim, no proposal.
    const resumedOff = await wizardPage(l, deps(page, WRITE_ON), numberless.id);
    assert.ok(resumedOff.includes('data-numbers="off"') && resumedOff.includes(esc(A.wizard.number.off)), `${l}: numbers off → the neutral line`);
    assert.ok(!resumedOff.includes("data-claim") && !resumedOff.includes("data-another"), `${l}: numbers off → no claim, no other`);
    // Resume with write closed → the read-only page.
    assert.ok((await wizardPage(l, deps(page, PROD), numberless.id)).includes('data-wizard="read_only"'), `${l}: resume, write off → read-only`);
  }
  setRequestHeaders({ [SITE_HEADER]: "reception" });
  assert.match(await thrown(() => renderWizardPage("fr", deps(pageOf([]), DRY), null)), /NEXT_HTTP_ERROR_FALLBACK;404/, "reception site → 404");
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  console.log("  ✓ page: read-only / can't add → zero controls; open → three steps; resume → step 3");

  // The wizard's support address (ClaimNotice's « Écrivez-nous à <address> »
  // after number_wrong_site) is the VOX_SUPPORT_EMAIL env of deps.env, read by
  // the server page and handed to the client wizard as a prop.
  {
    const wizardProps = (node: unknown): Record<string, unknown> | null => {
      if (Array.isArray(node)) {
        for (const c of node) {
          const hit = wizardProps(c);
          if (hit) return hit;
        }
        return null;
      }
      if (!node || typeof node !== "object" || !("props" in node)) return null;
      const el = node as { type: unknown; props: { children?: unknown } & Record<string, unknown> };
      if (el.type === AgentWizard) return el.props;
      return wizardProps(el.props.children);
    };
    const emailOf = async (env: Record<string, string | undefined>) => {
      const props = wizardProps(await renderWizardPage("fr", deps(pageOf([]), { ...DRY, ...env }), null));
      assert.ok(props, "the open wizard page draws AgentWizard");
      return props.supportEmail;
    };
    assert.equal(await emailOf({}), null, "env unset → null (the refusal alone)");
    for (const bad of ["", "  ", "support", "Support <support@example.com>", "mailto:support@example.com", "support@example.com, other@example.com", "a b@example.com"]) {
      assert.equal(await emailOf({ VOX_SUPPORT_EMAIL: bad }), null, `env ${JSON.stringify(bad)} → null`);
    }
    assert.equal(await emailOf({ VOX_SUPPORT_EMAIL: " support@example.com " }), "support@example.com", "env set → the trimmed address");
    // VP 07/12: the WhatsApp link, built from the same deps.env (lib/support-contact.ts).
    const phoneOf = async (env: Record<string, string | undefined>) => {
      const props = wizardProps(await renderWizardPage("fr", deps(pageOf([]), { ...DRY, ...env }), null));
      assert.ok(props, "the open wizard page draws AgentWizard");
      return props.supportUrl;
    };
    // The create's trial_limit sentence names the limit: the page hands the view's max (page.limits.max) to the wizard as agentMax.
    {
      const trialOfTwo: ConnectorsPageView = { ...pageOf([conn()], { ok: true, price: null }, true), limits: { max: DEFAULT_CONNECTOR_LIMITS.trial, used: 1, inTrial: true } };
      assert.equal(wizardProps(await renderWizardPage("fr", deps(trialOfTwo, DRY), null))?.agentMax, 2, "a trial with 1 of 2 agents: the wizard opens, agentMax = 2");
      const trialOfThree: ConnectorsPageView = { ...trialOfTwo, limits: { max: 3, used: 1, inTrial: true } };
      assert.equal(wizardProps(await renderWizardPage("fr", deps(trialOfThree, DRY), null))?.agentMax, 3, "agentMax follows the page's limit (mutated)");
      assert.match(code("components/vox/AgentWizard.tsx"), /t\(k, \{ ports, max: agentMax \}\)/, "the form's sentences are formatted with the limit");
    }
    assert.equal(await phoneOf({}), null, "SUPPORT_WHATSAPP unset → null");
    for (const bad of ["", "abc", "155500", "+1 555 000 0000"]) assert.equal(await phoneOf({ SUPPORT_WHATSAPP: bad }), null, `SUPPORT_WHATSAPP ${JSON.stringify(bad)} → null`);
    assert.equal(await phoneOf({ SUPPORT_WHATSAPP: " +15550000000 " }), supportWhatsappUrl("vox", "fr", { SUPPORT_WHATSAPP: "15550000000" }), "SUPPORT_WHATSAPP set → the vox link");
    for (const l of VOX_LOCALES) {
      const html = await wizardPage(l, deps(pageOf([]), { ...DRY, VOX_SUPPORT_EMAIL: "support@example.com" }));
      assert.equal(html, await wizardPage(l, deps(pageOf([]), DRY)), `${l}: step 1 renders the same with or without an address (it shows only after number_wrong_site)`);
    }
  }
  console.log("  ✓ page: the wizard's support address = the VOX_SUPPORT_EMAIL env (unset / invalid → null, set → trimmed)");

  // ── VP 05/12: the trial's add line (running vs paused), on Mes agents and the wizard's limit page ──
  {
    const RUNNING = { fr: "1 agent pendant l&#x27;essai. L&#x27;ajout d&#x27;agents fait partie de l&#x27;offre.", en: "1 agent during the trial. Adding agents is part of the plan." } as const;
    const PAUSED = { fr: "L&#x27;ajout d&#x27;agents fait partie de l&#x27;offre.", en: "Adding agents is part of the plan." } as const;
    const SEE = { fr: "Voir votre offre", en: "See your plan" } as const;
    const trialFull = pageOf([conn()], { ok: false, reason: "trial_limit", price: { monthly: 23, currency: "EUR" } }, true);
    // The ONE trial-state dep (trialStateFor): `loader` answers `paused`; a thrown / rejected read propagates to the fail-open.
    const withPaused = (page: ConnectorsPageView, loader?: (userId: string) => Promise<boolean>, reused = false): VoxAccountDeps => ({
      ...deps(page, WRITE_ON),
      ...(loader ? { loadTrialState: async (id: string) => ({ paused: await loader(id), reused }) } : {}),
    });
    const addLine = (html: string) => html.split('data-add="trial"')[1]?.split("</div>")[0] ?? "";
    let asked = 0;
    const yes = async () => (asked++, true);
    for (const l of VOX_LOCALES) {
      setRequestHeaders({ [SITE_HEADER]: "vox" });
      const link = `<a class="vx-lnk" href="/${l}/compte/facturation">${SEE[l]}</a>`;
      // Running trial (false / absent / a read error → false): the running sentence + the link, no « Activez ».
      for (const [why, loader] of [
        ["false", async () => false],
        ["absent", undefined],
        ["read error", async () => Promise.reject(new Error("mock read error"))],
      ] as const) {
        const html = await agentsPage(l, withPaused(trialFull, loader));
        const line = addLine(html);
        assert.ok(line.includes(`<p class="vx-note">${RUNNING[l]}</p>`), `${l} ${why}: the running sentence: ${line}`);
        assert.ok(line.includes(`data-see-plan="true">${link}`), `${l} ${why}: « ${SEE[l]} » → facturation`);
        assert.ok(!line.includes('data-paused="true"'), `${l} ${why}: not paused`);
        assert.doesNotMatch(html, /Activez|Activate your plan/, `${l} ${why}: no « Activez »`);
      }
      // Paused: its own sentence + the link; never « pendant l'essai », never « Activez ».
      const paused = await agentsPage(l, withPaused(trialFull, async () => true));
      const pLine = addLine(paused);
      assert.ok(pLine.includes(`<p class="vx-note">${PAUSED[l]}</p>`) && pLine.includes(`data-see-plan="true">${link}`), `${l}: paused → its sentence + the link: ${pLine}`);
      assert.doesNotMatch(pLine, /pendant l|during the trial/, `${l}: paused → never « pendant l'essai »`);
      assert.doesNotMatch(paused, /Activez|Activate your plan/, `${l}: paused → no « Activez »`);
      // The wizard's limit page: the same sentence; its one « Voir votre offre » is the limit page's own.
      for (const [loader, want] of [[async () => false, RUNNING[l]], [async () => true, PAUSED[l]]] as const) {
        const w = await wizardPage(l, withPaused(trialFull, loader));
        assert.ok(addLine(w).includes(`<p class="vx-note">${want}</p>`), `${l}: the wizard's limit page says « ${want} »`);
        assert.equal((w.match(new RegExp(`>${SEE[l]}</a>`, "g")) ?? []).length, 1, `${l}: one « ${SEE[l]} » on the limit page`);
        assert.doesNotMatch(w, /Activez|Activate your plan/, `${l}: the limit page: no « Activez »`);
      }
    }
    // Asked with the page's reads; it counts only in the trial gate (an active account is never "paused").
    asked = 0;
    const active = await loadVoxAccount("fr", withPaused(pageOf([conn()]), yes));
    assert.equal(active.trialPaused, false, "an active account is never paused");
    assert.equal(asked, 1, "ONE read of the users row per page load");
    assert.equal((await loadVoxAccount("fr", withPaused(trialFull, yes))).trialPaused, true, "trial_paused in the trial gate → true");
    assert.equal((await loadVoxAccount("fr", withPaused(trialFull, () => { throw new Error("sync throw"); }))).trialPaused, false, "a thrown read → false");
    assert.equal((await loadVoxAccount("fr", withPaused(trialFull, async () => Promise.reject(new Error("db down"))))).trialPaused, false, "a rejected read → false (fail-open)");
    // A REUSED account (a returning e-mail, also trial_paused): #567's own line WINS over the paused
    // add line (VP / tamaraVlad): its sentence, exactly ONE « Voir votre offre », never « pendant l'essai ».
    const reusedData = await loadVoxAccount("fr", withPaused(trialFull, async () => true, true));
    assert.deepEqual([reusedData.trialPaused, reusedData.trialReused], [true, true], "reused → both flags from the one read");
    for (const l of VOX_LOCALES) {
      const REUSED = VOX_MESSAGES[l].Vox.account.trialReused.line;
      for (const html of [await agentsPage(l, withPaused(trialFull, async () => true, true)), await wizardPage(l, withPaused(trialFull, async () => true, true))]) {
        assert.ok(html.includes(REUSED), `${l}: reused → « ${REUSED} »`);
        assert.ok(!html.includes(PAUSED[l]) && !/pendant l|during the trial/.test(html), `${l}: reused → never the paused add line, never « pendant l'essai »`);
        assert.equal((html.match(new RegExp(`>${SEE[l]}</a>`, "g")) ?? []).length, 1, `${l}: reused → exactly ONE « ${SEE[l]} »`);
      }
    }
  }
  console.log("  ✓ trial add line: running → « N agent pendant l'essai. L'ajout… » + Voir votre offre; paused → « L'ajout… » + the link; never « Activez »; fail-open");

  // ── 2. Switches on the server only ──────────────────────────────────────
  const view = voxAgentsView(pageOf([]), { write: true });
  const numbersOpen = (env: Record<string, string | undefined>, admin: boolean) => {
    const v = voxWizardView(view, env, admin, null, "fr");
    return v.kind === "wizard" ? v.numbersOpen : null;
  };
  for (const [env, admin, open] of [
    [WRITE_ON, false, false],
    [{ ...WRITE_ON, CONNECTOR_NUMBERS: "off" }, false, false],
    [{ ...WRITE_ON, CONNECTOR_NUMBERS: "yes" }, false, false],
    [DRY, false, true],
    [{ ...WRITE_ON, CONNECTOR_NUMBERS: "admin" }, false, false],
    [{ ...WRITE_ON, CONNECTOR_NUMBERS: "admin" }, true, true],
    [{ ...WRITE_ON, CONNECTOR_NUMBERS: "on" }, false, true],
  ] as const) {
    assert.equal(numbersOpen(env, admin), open, `numbersOpen(${JSON.stringify(env)}, admin=${admin})`);
  }
  {
    const v = voxWizardView(view, DRY, false, null, "fr");
    assert.ok(v.kind === "wizard" && JSON.stringify(v.allowedPorts) === JSON.stringify(ALLOWED_PORTS), "the ports are the server's ALLOWED_PORTS");
  }
  const CLIENT_FILES = [
    "components/vox/AgentWizard.tsx",
    "components/vox/ClaimNotice.tsx",
    "lib/connectors/client/claim-see-plan.ts",
    "components/vox/voices.ts",
    "components/vox/agents.ts",
    "components/vox/AgentList.tsx",
    "lib/connectors/client/wizard-store.ts",
    "lib/connectors/client/wizard-requests.ts",
    "lib/connectors/client/wizard-url.ts",
    "lib/connectors/client/use-wizard.ts",
    "components/vox/VoicePicker.tsx",
  ];
  for (const f of CLIENT_FILES) {
    assert.doesNotMatch(code(f), /CONNECTORS_WRITE|CONNECTOR_NUMBERS|CLIENT_AGENT|PRODUCT_ORDERS|process\.env|write-switch|numbers-switch|client-agent-switch|safe-url|voice\/catalogue/, `${f}: no switch read, no server module`);
  }
  assert.match(read("components/vox/AgentWizard.tsx"), /^"use client";/);
  console.log("  ✓ switches: numbers off / dry / admin / on → one boolean, read on the server");

  // ── 3. The flow, headless ───────────────────────────────────────────────
  // 3a. Step 1's checks mirror the server's shape rules (same verdict, same port list).
  const table: [string, string | null][] = [
    ["https://agent.example.test/tamara", null],
    ["https://agent.example.test:8443/x", null],
    ["https://agent.example.test:443/x", null],
    ["http://agent.example.test/x", "not_https"],
    ["https://user:pw@agent.example.test/x", "userinfo"],
    ["https://agent.example.test:8080/x", "port"],
    ["https://agent.example.test:22/x", "port"],
    ["agent.example.test", "not_https"],
    ["www.shop.example", "not_https"],
    ["//agent.example.test/x", "not_https"],
    ["https://", "invalid"],
    ["https://agent example.test", "invalid"],
    ["ftp://agent.example.test", "not_https"],
  ];
  for (const [url, want] of table) {
    assert.equal(wizardUrlProblem(url, ALLOWED_PORTS), want, `client check ${url}`);
    const server = checkAgentUrlShape(url);
    assert.equal(server.ok, want === null, `the server agrees on ${url}`);
    // Not starting with https: → the page says so; the server only says it can't read the address.
    if (!server.ok && want) assert.equal(server.code === "invalid_url" ? (/^https:/i.test(url) ? "invalid" : "not_https") : server.code, want, `same reason for ${url}`);
  }
  assert.equal(wizardUrlProblem("  ", ALLOWED_PORTS), "empty");
  // A refused address says why, from what was typed only: an unknown name and a name that leads to a private address read the same.
  for (const [url, want] of [
    ["https://localhost/x", "local"],
    ["https://LOCALHOST.:8443/x", "local"],
    ["https://app.localhost/x", "local"],
    ["https://mac.local/x", "local"],
    ["https://192.168.1.4/x", "local"],
    ["https://127.1/x", "local"],
    ["https://0x7f000001/x", "local"],
    ["https://[::1]/x", "local"],
    ["https://unknown.example.test/x", "not_found"],
    ["https://leads-to-private.example.test/x", "not_found"],
    ["https://1.2.3.4.example.test/x", "not_found"],
    ["https://mylocal/x", "not_found"],
    ["http://localhost/x", "not_https"],
    ["https://localhost:9000/x", "port"],
    ["localhost:3000", "not_https"],
  ] as const) assert.equal(refusedAddress(url, ALLOWED_PORTS), want, `refused ${url}`);
  assert.deepEqual(["not_https", "local", "not_found", "empty", "port", null].map(addressHelpWanted), [true, true, true, false, false, false]);
  const base = { name: "a", url: "https://agent.example.test", mode: "lead" as const, voiceId: VOICE_IDS[0] };
  const opts = { allowedPorts: ALLOWED_PORTS, voiceIds: VOICE_IDS, urlKept: false };
  assert.equal(detailsProblem({ ...base, voiceId: "" }, opts), null, "no pick = the account's voice");
  assert.deepEqual(detailsProblem({ ...base, name: " " }, opts), { field: "name", reason: "empty" });
  assert.deepEqual(detailsProblem({ ...base, name: "x".repeat(81) }, opts), { field: "name", reason: "too_long" });
  assert.deepEqual(detailsProblem({ ...base, voiceId: "hugo" }, opts), { field: "voice", reason: "invalid" }, "a voice the picker doesn't list");
  assert.deepEqual(detailsProblem({ ...base, url: "" }, { ...opts, urlKept: true }), null, "a resumed agent keeps its address");

  // 3b-demo. The demo agent has no server of the customer's to verify Tamara with: no secret to copy, straight to the test.
  {
    const demoUrl = "https://demo.example.test/sample-agent";
    // The first try is refused: nothing changed on the server, so nothing is shown, and the next one asks again.
    const NEW = `whsec_${"n".repeat(24)}`;
    const updates: { status: number; body: unknown }[] = [{ status: 500, body: {} }];
    const f = fakeServer({ create: () => CREATED(), update: () => updates.shift() ?? { status: 200, body: { connector: {}, generatedSecret: NEW } } });
    const w = createWizard({ ...input(f), initialUrl: demoUrl, demoUrl });
    w.setName("agent-commandes");
    await Promise.all([w.submitDetails(), w.submitDetails()]);
    assert.equal(f.of("create").length, 1);
    assert.deepEqual([w.get().step, w.get().secret], ["test", null], "the demo: one Continuer, no secret shown");
    assert.ok(!JSON.stringify(w.get()).includes(SECRET), "and none in the state on screen");
    // Back, then their own agent instead: its secret, once, as when they start with it.
    w.back();
    await w.submitDetails();
    assert.deepEqual([w.get().step, w.get().secret, f.of("update").length], ["test", null, 0], "back and forth on the demo: still none");
    w.back();
    w.setUrl("https://agent.example.test/tamara");
    await w.submitDetails();
    assert.deepEqual([w.get().step, w.get().secret, w.get().problem?.field], ["details", null, "form"], "refused: no secret, the reason, the same step");
    await w.submitDetails();
    const asked = { url: "https://agent.example.test/tamara", rotateSecret: true };
    assert.deepEqual(f.of("update").map((c) => c.body), [asked, asked], "a new secret in the same write as the address");
    assert.deepEqual([w.get().step, w.get().secret], ["details", NEW], "their own agent replaces the demo: that new secret holds step 1");
    await w.submitDetails();
    assert.deepEqual([w.get().step, w.get().secret, f.of("update").length], ["test", null, 2], "then the test");
    w.back();
    w.setName("devis-atelier");
    await w.submitDetails();
    assert.equal(w.get().secret, null, "shown once");
    assert.deepEqual(f.of("update").at(-1)!.body, { name: "devis-atelier" }, "another change makes no new secret");
    // Back to the demo, then their own again: the secret they copied still works, it is not replaced.
    for (const url of [demoUrl, "https://agent.example.test/tamara"]) {
      w.back();
      w.setUrl(url);
      await w.submitDetails();
      assert.deepEqual(f.of("update").at(-1)!.body, { url }, "already shown in this set-up → kept");
      assert.equal(w.get().secret, null);
    }
    // The set-up opened again on an agent left on the demo: the same, with nothing in memory.
    const again = async (url: string, answer: object = { generatedSecret: NEW }) => {
      const s = fakeServer({ update: () => ({ status: 200, body: { connector: {}, ...answer } }) });
      const r = createWizard({ ...input(s), initialVoiceId: "liat", demoUrl, resume: { id: "11111111-1111-4111-8111-111111111111", name: "agent-commandes", mode: "lead", url } });
      r.back();
      r.back();
      r.setUrl("https://agent.example.test/autre");
      await r.submitDetails();
      return [s.of("update")[0].body, r.get().step, r.get().secret];
    };
    const other = { url: "https://agent.example.test/autre" };
    assert.deepEqual(await again(demoUrl), [{ ...other, rotateSecret: true }, "details", NEW], "resumed on the demo → a new secret, shown");
    assert.deepEqual(await again(demoUrl, {}), [{ ...other, rotateSecret: true }, "test", null], "no secret in the answer → none shown");
    assert.deepEqual(await again("https://agent.example.test/tamara"), [other, "test", null], "resumed on their own address → never replaced, and an unasked secret is not shown");
    // The customer's own address, on the same wizard: its secret still holds step 1.
    const g = fakeServer({ create: () => CREATED() });
    const own = createWizard({ ...input(g), initialUrl: demoUrl, demoUrl });
    own.setName("agent-commandes");
    own.setUrl("https://agent.example.test/tamara");
    await own.submitDetails();
    assert.deepEqual([own.get().step, own.get().secret], ["details", SECRET], "my own agent: the secret, once");
  }

  // 3b. Step 1: nothing sent on a bad field; the create carries NO number; the secret once.
  {
    const f = fakeServer({ create: () => CREATED(), update: () => ({ status: 200, body: { connector: {} } }) });
    const w = createWizard(input(f));
    w.setName("agent-commandes");
    w.setUrl("http://agent.example.test");
    await w.submitDetails();
    assert.deepEqual(w.get().problem, { field: "url", reason: "not_https" });
    assert.equal(f.calls.length, 0, "a client-side problem sends nothing");
    w.setUrl("https://agent.example.test/tamara");
    w.setMode("voice");
    w.setVoice("noam");
    // A double click on Continuer: ONE create.
    await Promise.all([w.submitDetails(), w.submitDetails()]);
    assert.equal(f.of("create").length, 1, "double click → one create");
    assert.deepEqual(f.of("create")[0].body, { name: "agent-commandes", url: "https://agent.example.test/tamara", mode: "voice", voiceConfig: { voiceId: "noam" } });
    assert.ok(!("phoneNumberId" in f.of("create")[0].body!), "the create carries no number (VP: test before the number)");
    assert.equal(w.get().step, "details", "the secret holds step 1");
    assert.equal(w.get().secret, SECRET, "the secret, once");
    assert.ok(!JSON.stringify(w.get()).includes(LABEL), "the store keeps no numberLabel");
    await w.submitDetails();
    assert.equal(w.get().step, "test");
    assert.equal(w.get().secret, null, "leaving step 1 drops the secret");
    // Back to step 1: the same agent. No change → no request; a change → a PATCH of the change only.
    w.back();
    assert.equal(w.get().step, "details");
    assert.equal(w.get().secret, null, "the secret never comes back");
    await w.submitDetails();
    assert.equal(f.calls.length, 1, "back + continue with no change → nothing sent");
    w.back();
    w.setName("devis-atelier");
    await w.submitDetails();
    assert.equal(f.of("create").length, 1, "never a second create");
    assert.deepEqual(f.of("update")[0], { url: "/api/dashboard/connectors/11111111-1111-4111-8111-111111111111", method: "PATCH", body: { name: "devis-atelier" } });
  }
  // 3b'. The voice. The account's current voice listed → preselected, and unchanged → NO voiceConfig.
  {
    const f = fakeServer({ create: () => CREATED() });
    const w = createWizard(input(f, { initialVoiceId: "noam" }));
    assert.equal(w.get().draft.voiceId, "noam", "starts on the account's current voice");
    w.setName("a");
    w.setUrl("https://agent.example.test");
    await w.submitDetails();
    assert.ok(!("voiceConfig" in f.of("create")[0].body!), "unchanged voice → no voiceConfig");
  }
  // Not listed (not recommended) → the first recommended one is preselected AND sent (it differs from the account's).
  {
    const f = fakeServer({ create: () => CREATED() });
    const w = createWizard(input(f));
    assert.equal(w.get().draft.voiceId, "liat", "the first recommended one");
    w.setName("a");
    w.setUrl("https://agent.example.test");
    await w.submitDetails();
    assert.deepEqual(f.of("create")[0].body!.voiceConfig, { voiceId: "liat" }, "the shown pick is the one saved (its slug: the server maps it to our id)");
  }
  // 3c. The secret renders as SecretField "revealed" with the kit's one-time line (rendered from the kit).
  {
    const html = wrap("fr", h(AgentWizard, { locale: "fr", numbersOpen: true, allowedPorts: ALLOWED_PORTS, resume: null, supportEmail: null, supportUrl: null, voiceChoice: CHOICE }));
    assert.ok(!html.includes("whsec") && !html.includes('data-state="revealed"'), "no secret before the create");
    assert.match(code("components/vox/AgentWizard.tsx"), /<SecretField state="revealed" label=\{[^}]+\} value=\{w\.secret\}/, "the secret goes through SecretField revealed");
  }
  // 3d. Server refusals on step 1 → a field or a sentence, never a raw code.
  for (const [status, body, want] of [
    [400, { error: "unsafe_url", fields: ["url"] }, { field: "url", reason: "not_found" }],
    [400, { error: "invalid_body", fields: ["name"] }, { field: "name", reason: "empty" }],
    [400, { error: "invalid_voice_config", fields: ["voice: invalid"] }, { field: "voice", reason: "invalid" }],
    [403, { error: "admin_only", fields: ["engine"] }, { field: "voice", reason: "invalid" }],
    [409, { error: "trial_limit" }, { field: "form", reason: "trial_limit" }],
    [409, { error: "orders_closed" }, { field: "form", reason: "orders_closed" }],
    [404, { error: "connectors_write_off" }, { field: "form", reason: "write_off" }],
    [503, { error: "unavailable" }, { field: "form", reason: "unavailable" }],
    [500, { error: "boom" }, { field: "form", reason: "generic" }],
  ] as const) {
    const f = fakeServer({ create: () => ({ status, body }) });
    const w = createWizard(input(f));
    w.setName("a");
    w.setUrl("https://agent.example.test");
    await w.submitDetails();
    assert.deepEqual(w.get().problem, want, `create ${status} ${body.error}`);
    assert.equal(w.get().connector, null, "nothing created");
    assert.equal(w.get().step, "details");
  }

  // 3e. Step 2: outcomes in words (a pass keeps this try's ms, a failure
  // none); continuing without a pass.
  for (const [answer, kind] of [
    [{ status: 200, body: { ok: true, ms: 812, lastTestAt: "x" } }, "ok"],
    [{ status: 200, body: { ok: false, reason: "timeout", lastTestAt: "x" } }, "failed"],
    [{ status: 429, body: { error: "rate_limited" } }, "refused"],
  ] as const) {
    const f = fakeServer({ create: () => CREATED(), test: () => answer, propose: PROPOSE });
    const w = createWizard(input(f));
    w.setName("a");
    w.setUrl("https://agent.example.test");
    await w.submitDetails();
    await w.submitDetails();
    await w.runTest("fr");
    const t = w.get().test;
    assert.ok(t !== null && typeof t === "object" && t.kind === kind, `test → ${kind}`);
    if (t.kind === "ok") assert.equal(t.ms, 812, "a pass keeps the route's ms");
    else assert.ok(!JSON.stringify(t).includes("ms"), "a failure keeps no duration");
    assert.deepEqual(f.of("test")[0].body, { language: "fr" });
    await w.toNumber();
    assert.equal(w.get().step, "number", `continue after a test ${kind}`);
  }
  {
    // Continuing without any test.
    const f = fakeServer({ create: () => CREATED(), propose: PROPOSE });
    const w = await toStep3(f);
    assert.equal(w.get().step, "number");
    assert.equal(f.of("test").length, 0, "no test required");
    assert.equal(w.get().number.offer, OFFERS[0]);
    assert.equal(f.of("propose")[0].url, `/api/dashboard/connectors/numbers/propose?country=IL&${CONNECTOR_Q}`, "IL only, for this connector, nothing excluded yet");
    await w.propose();
    assert.equal(w.get().number.offer, OFFERS[1]);
    assert.equal(f.of("propose")[1].url, `/api/dashboard/connectors/numbers/propose?country=IL&${CONNECTOR_Q}&exclude=${encodeURIComponent(OFFERS[0])}`, "see another → the shown ones excluded");
    assert.ok(!JSON.stringify(w.get()).includes(LABEL), "the API's label is dropped (number only)");
    w.back();
    assert.equal(w.get().step, "test", "back from step 3");
  }
  {
    // No number available → its line; a failed search → its kind.
    const f = fakeServer({ create: () => CREATED(), propose: () => ({ status: 200, body: { numbers: [], number: null, offerToken: null } }) });
    const w = await toStep3(f);
    assert.equal(w.get().number.offerState, "none");
    const g = fakeServer({ create: () => CREATED(), propose: () => ({ status: 502, body: { error: "search_failed" } }) });
    assert.equal((await toStep3(g)).get().number.proposeError, "search_failed");
  }
  console.log("  ✓ flow: checks mirror the server, create without a number, secret once, back = PATCH, test in words");

  // ── 4. The idempotency key ──────────────────────────────────────────────
  {
    // Double click while the claim is in flight → ONE request.
    const f = fakeServer({ create: () => CREATED(), propose: PROPOSE, claim: (c) => ({ status: 201, body: { phoneNumberId: uuid(), e164: c.body!.e164 } }) });
    const w = await toStep3(f);
    await Promise.all([w.claim(), w.claim(), w.claim()]);
    assert.equal(f.of("claim").length, 1, "double click → one claim");
    const b = f.of("claim")[0].body!;
    assert.deepEqual(Object.keys(b).sort(), ["connectorId", "country", "e164", "idempotencyKey", "offerToken"]);
    assert.equal(b.offerToken, "tok-0", "the claim carries the token of the proposal that showed the number");
    assert.equal(b.connectorId, "11111111-1111-4111-8111-111111111111");
    assert.equal(b.e164, OFFERS[0]);
    assert.equal(b.country, "IL");
    assert.equal(w.get().number.claimed, OFFERS[0], "claimed");
    assert.equal(w.get().number.attempt, null, "the key is dropped after a success");
    await w.claim();
    assert.equal(f.of("claim").length, 1, "claimed → no more claims");
    w.back();
    assert.equal(w.get().step, "number", "no back once the number is taken");
  }
  for (const retry of ["network", "generic"] as const) {
    // A retry after a network drop / a 500: the SAME key.
    const first: Answer = retry === "network" ? "throw" : { status: 500, body: {} };
    const f = fakeServer({ create: () => CREATED(), propose: PROPOSE, claim: (c, i) => (i === 0 ? first : { status: 201, body: { phoneNumberId: uuid(), e164: c.body!.e164 } }) });
    const w = await toStep3(f);
    await w.claim();
    assert.equal(w.get().number.claimError, retry, `${retry} → its kind`);
    assert.ok(w.get().number.attempt, `${retry} → the key is kept`);
    await w.claim();
    const [a, b] = f.of("claim").map((c) => c.body!.idempotencyKey);
    assert.equal(a, b, `${retry} → the retry reuses the key`);
    assert.equal(w.get().number.claimed, OFFERS[0]);
  }
  {
    // A twin still buying: automatic short retries with the SAME key (bounded), then the answer.
    const IN_PROGRESS: Answer = { status: 409, body: { error: "claim_in_progress" } };
    const f = fakeServer({ create: () => CREATED(), propose: PROPOSE, claim: (c, i) => (i < 2 ? IN_PROGRESS : { status: 201, body: { e164: c.body!.e164 } }) });
    const w = await toStep3(f);
    await w.claim();
    assert.equal(f.of("claim").length, 3, "two automatic retries");
    assert.equal(new Set(f.of("claim").map((c) => c.body!.idempotencyKey)).size, 1, "all with the same key");
    assert.equal(w.get().number.claimed, OFFERS[0], "the twin's result");
    // Still in progress after the bounded tries → the sentence, the key kept, a manual retry reuses it.
    const g = fakeServer({ create: () => CREATED(), propose: PROPOSE, claim: (c, i) => (i < CLAIM_IN_PROGRESS_TRIES ? IN_PROGRESS : { status: 201, body: { e164: c.body!.e164 } }) });
    const w2 = await toStep3(g);
    await w2.claim();
    assert.equal(g.of("claim").length, CLAIM_IN_PROGRESS_TRIES, "bounded");
    assert.equal(w2.get().number.claimError, "claim_in_progress");
    assert.ok(w2.get().number.attempt, "the key is kept");
    await w2.claim();
    assert.equal(new Set(g.of("claim").map((c) => c.body!.idempotencyKey)).size, 1, "the manual retry reuses it");
    assert.equal(w2.get().number.claimed, OFFERS[0]);
  }
  {
    // A terminal refusal (purchase_failed: the same key replays the failure) → a NEW key next time (for the next number).
    const f = fakeServer({ create: () => CREATED(), propose: PROPOSE_LIST, claim: (c, i) => (i === 0 ? { status: 502, body: { error: "purchase_failed" } } : { status: 201, body: { e164: c.body!.e164 } }) });
    const w = await toStep3(f);
    await w.claim();
    assert.equal(w.get().number.claimError, "purchase_failed");
    assert.equal(w.get().number.attempt, null);
    await w.claim();
    const [a, b] = f.of("claim").map((c) => c.body!.idempotencyKey);
    assert.notEqual(a, b, "purchase_failed → a new key");
  }
  {
    // A failed purchase DROPS the dead number: the next one of the list is offered, never the dead one again (probe flipped).
    const f = fakeServer({ create: () => CREATED(), propose: PROPOSE_LIST, claim: () => ({ status: 502, body: { error: "purchase_failed" } }) });
    const w = await toStep3(f);
    const L = LIST(0);
    assert.deepEqual([w.get().number.offers, w.get().number.offer, w.get().number.offerToken], [L, L[0], "list-tok-0"], "the list, the first offered, the token");
    await w.claim();
    assert.equal(w.get().number.claimError, "purchase_failed", "the failure still has its sentence");
    assert.deepEqual([w.get().number.offer, w.get().number.offers, w.get().number.offerState], [L[1], L.slice(1), "ready"], "the dead number dropped, the next offered");
    await w.claim();
    assert.deepEqual(f.of("claim").map((c) => c.body!.e164), [L[0], L[1]], "the dead number is never claimed again");
    assert.deepEqual(f.of("claim").map((c) => c.body!.offerToken), ["list-tok-0", "list-tok-0"], "the same proposal's token");
    // Down to the last: each failure drops one; none left → idle (« En voir d'autres »), no claim on nothing.
    for (let k = 0; k < 3; k++) await w.claim();
    assert.deepEqual([w.get().number.offer, w.get().number.offers, w.get().number.offerState], [null, [], "idle"]);
    await w.claim();
    assert.equal(f.of("claim").length, 5, "no offer left → no claim");
  }
  {
    // number_taken: the same drop, the next offered.
    const f = fakeServer({ create: () => CREATED(), propose: PROPOSE_LIST, claim: (c, i) => (i === 0 ? { status: 409, body: { error: "number_taken" } } : { status: 201, body: { e164: c.body!.e164 } }) });
    const w = await toStep3(f);
    await w.claim();
    assert.equal(w.get().number.offer, LIST(0)[1], "a taken number dropped, the next offered");
    await w.claim();
    assert.equal(w.get().number.claimed, LIST(0)[1]);
  }
  {
    // « Voir d'autres »: EVERY shown number excluded, a fresh token, used by the next claim.
    const f = fakeServer({ create: () => CREATED(), propose: PROPOSE_LIST, claim: (c) => ({ status: 201, body: { e164: c.body!.e164 } }) });
    const w = await toStep3(f);
    await w.propose();
    assert.equal(
      f.of("propose")[1].url,
      `/api/dashboard/connectors/numbers/propose?country=IL&${CONNECTOR_Q}&exclude=${encodeURIComponent(LIST(0).join(","))}`,
      "see others → all five shown numbers excluded",
    );
    assert.deepEqual([w.get().number.offers, w.get().number.offerToken, w.get().number.shown], [LIST(1), "list-tok-1", [...LIST(0), ...LIST(1)]]);
    // The list UI picks another number of the same proposal; a number outside it is ignored.
    w.chooseOffer(LIST(1)[2]);
    w.chooseOffer(LIST(0)[0]);
    assert.equal(w.get().number.offer, LIST(1)[2], "chooseOffer: only a number of the current proposal");
    await w.claim();
    assert.deepEqual([f.of("claim")[0].body!.e164, f.of("claim")[0].body!.offerToken], [LIST(1)[2], "list-tok-1"], "the fresh token");
  }
  {
    // A stale offer (400 offer_expired / offer_invalid): proposed again AUTOMATICALLY (fresh token, its numbers may come back),
    // never claimed by itself; the line says why.
    const f = fakeServer({
      create: () => CREATED(),
      propose: PROPOSE_LIST,
      claim: (c, i) => (i === 0 ? { status: 400, body: { error: "offer_expired" } } : { status: 201, body: { e164: c.body!.e164 } }),
    });
    const w = await toStep3(f);
    await w.claim();
    assert.equal(f.of("propose").length, 2, "proposed again");
    assert.equal(f.of("propose")[1].url, `/api/dashboard/connectors/numbers/propose?country=IL&${CONNECTOR_Q}`, "the stale proposal's numbers are not excluded");
    assert.deepEqual([w.get().number.claimError, w.get().number.offerToken, w.get().number.offerState], ["offer_stale", "list-tok-1", "ready"]);
    assert.equal(f.of("claim").length, 1, "no automatic claim");
    await w.claim();
    assert.equal(f.of("claim")[1].body!.offerToken, "list-tok-1");
  }
  {
    // An older API answer (`number` alone, no list, no token) still reads as a list of one.
    const f = fakeServer({ create: () => CREATED(), propose: () => ({ status: 200, body: { number: { e164: OFFERS[0] } } }) });
    const w = await toStep3(f);
    assert.deepEqual([w.get().number.offers, w.get().number.offer, w.get().number.offerToken], [[OFFERS[0]], OFFERS[0], null]);
  }
  {
    // Another number → a new key (the old one was for the old number).
    const f = fakeServer({ create: () => CREATED(), propose: PROPOSE, claim: (c, i) => (i === 0 ? "throw" : { status: 201, body: { e164: c.body!.e164 } }) });
    const w = await toStep3(f);
    await w.claim();
    await w.propose();
    await w.claim();
    const [a, b] = f.of("claim");
    assert.notEqual(a.body!.idempotencyKey, b.body!.idempotencyKey, "another number → a new key");
    assert.equal(b.body!.e164, OFFERS[1]);
  }
  {
    // The key is stored WITH its connector: another connector never reuses it.
    const f = fakeServer({ create: () => CREATED(), propose: PROPOSE, claim: () => "throw" });
    const w1 = await toStep3(f);
    await w1.claim();
    const g = fakeServer({ propose: PROPOSE, claim: () => "throw" });
    const w2 = createWizard(input(g, { resume: { id: "22222222-2222-4222-8222-222222222222", name: "b", mode: "lead" } }));
    await w2.propose();
    await w2.claim();
    assert.equal(w2.get().step, "number");
    assert.notEqual(f.of("claim")[0].body!.idempotencyKey, g.of("claim")[0].body!.idempotencyKey);
    assert.equal(g.of("claim")[0].body!.connectorId, "22222222-2222-4222-8222-222222222222", "a resumed agent claims for itself");
    assert.equal(g.of("create").length, 0, "a resumed agent is never created again");
    // The attach contract's key_conflict (the same key for another connector): terminal.
    assert.equal(claimRefusal(409, { error: "idempotency_conflict" }), "key_conflict");
  }
  {
    // A taken number: the offer goes, "see another" stays; no claim on nothing.
    const f = fakeServer({ create: () => CREATED(), propose: PROPOSE, claim: () => ({ status: 409, body: { error: "number_taken" } }) });
    const w = await toStep3(f);
    await w.claim();
    assert.equal(w.get().number.offer, null);
    await w.claim();
    assert.equal(f.of("claim").length, 1, "no offer → no claim");
  }
  console.log("  ✓ idempotency: double click → one claim; retry → same key; terminal / other number / other agent → new key");

  // ── 5. Every refusal → its sentence; blocking ones hide the claim ───────
  const CLAIM_CASES: [number, string, ClaimRefusal][] = [
    [404, "connector_numbers_off", "numbers_off"],
    [404, "connectors_write_off", "write_off"],
    [404, "not_found", "not_found"],
    [409, "number_wrong_site", "number_wrong_site"],
    [409, "connector_has_number", "connector_has_number"],
    [409, "trial_limit", "trial_limit"],
    [409, "orders_closed", "orders_closed"],
    [409, "max_reached", "max_reached"],
    [409, "extra_number_unavailable", "extra_number_unavailable"],
    [409, "number_taken", "number_taken"],
    [409, "account_inactive", "account_inactive"],
    [409, "claim_in_progress", "claim_in_progress"],
    [409, "claim_released", "claim_released"],
    [409, "daily_purchase_cap", "daily_purchase_cap"],
    [409, "number_entitlement_plan_full", "number_entitlement_plan_full"],
    [409, "number_entitlement_trial_used", "number_entitlement_trial_used"],
    [409, "number_entitlement_none", "number_entitlement_none"],
    [409, "idempotency_conflict", "key_conflict"],
    [409, "something_new", "generic"],
    [502, "purchase_failed", "purchase_failed"],
    [400, "offer_expired", "offer_stale"],
    [400, "offer_invalid", "offer_stale"],
    [400, "country_unavailable", "country_unavailable"],
    [400, "invalid_body", "invalid"],
    [429, "rate_limited", "rate_limited"],
    [500, "boom", "generic"],
  ];
  for (const [status, error, kind] of CLAIM_CASES) assert.equal(claimRefusal(status, { error }), kind, `claim ${status} ${error}`);
  const ALL_CLAIM: Record<ClaimRefusal, true> = {
    signed_out: true, account_changed: true,
    numbers_off: true, write_off: true, not_found: true, number_wrong_site: true, connector_has_number: true, key_conflict: true, trial_limit: true,
    orders_closed: true, max_reached: true, extra_number_unavailable: true, number_taken: true, account_inactive: true, claim_in_progress: true,
    claim_released: true, daily_purchase_cap: true, number_entitlement_plan_full: true, number_entitlement_trial_used: true, number_entitlement_none: true, purchase_failed: true, offer_stale: true, country_unavailable: true, invalid: true, rate_limited: true, network: true, generic: true,
  };
  const ALL_PROPOSE: Record<ProposeRefusal, true> = { signed_out: true, account_changed: true, numbers_off: true, write_off: true, rate_limited: true, country_unavailable: true, contains_invalid: true, search_failed: true, generic: true };
  const ALL_CREATE: Record<CreateRefusal, true> = {
    signed_out: true, account_changed: true,
    write_off: true, unsafe_url: true, invalid: true, legacy_unacknowledged: true, first_connector_active: true, legacy_not_deletable: true, not_found: true,
    rate_limited: true, generic: true, voice: true, trial_limit: true, max_reached: true, orders_closed: true, unavailable: true,
  };
  assert.equal(proposeRefusal(404, { error: "connector_numbers_off" }), "numbers_off");
  assert.equal(proposeRefusal(400, { error: "country_unavailable" }), "country_unavailable");
  assert.equal(proposeRefusal(502, { error: "search_failed" }), "search_failed");
  assert.equal(proposeRefusal(429, { error: "rate_limited" }), "rate_limited");
  assert.equal(createRefusal(409, { error: "max_reached" }), "max_reached");
  for (const l of VOX_LOCALES) {
    const W = VOX_MESSAGES[l].Vox.account.wizard;
    const codes = new Set([...Object.keys(ALL_CLAIM), ...CLAIM_CASES.map((c) => c[1])]);
    for (const k of Object.keys(ALL_CLAIM)) assert.ok((W.number.claim as Record<string, string>)[k], `${l}: claim ${k} has its sentence`);
    for (const k of Object.keys(ALL_PROPOSE)) assert.ok((W.number.propose as Record<string, string>)[k], `${l}: propose ${k} has its sentence`);
    for (const k of Object.keys(ALL_CREATE)) assert.ok((W.details.problem.form as Record<string, string>)[k], `${l}: create ${k} has its sentence`);
    // No sentence shows a raw code.
    for (const v of flatValues(W)) for (const c of codes) if (c.includes("_")) assert.ok(!v.includes(c), `${l}: raw code ${c} in "${v}"`);
    // Each claim kind has its OWN sentence, except the off line (the same neutral line as step 3's).
    const claimLines = Object.entries(W.number.claim).filter(([k]) => k !== "numbers_off").map(([, v]) => v);
    assert.equal(new Set(claimLines).size, claimLines.length, `${l}: one sentence per claim kind`);
    assert.equal(W.number.claim.numbers_off, W.number.off, `${l}: numbers off = the step's neutral line`);
  }
  {
    // Blocking refusals: no claim button any more (the line says why), no further request.
    for (const kind of ["trial_limit", "number_wrong_site", "account_inactive", "connector_has_number", "numbers_off", "daily_purchase_cap", "number_entitlement_plan_full", "number_entitlement_trial_used", "number_entitlement_none"] as const) {
      const f = fakeServer({ create: () => CREATED(), propose: PROPOSE, claim: () => ({ status: kind === "numbers_off" ? 404 : 409, body: { error: kind === "numbers_off" ? "connector_numbers_off" : kind } }) });
      const w = await toStep3(f);
      await w.claim();
      assert.ok(w.get().number.blocked, `${kind} blocks`);
      await w.claim();
      assert.equal(f.of("claim").length, 1, `${kind}: no second claim`);
    }
    assert.match(code("components/vox/AgentWizard.tsx"), /const canClaim = numbersOpen && !n\.blocked/, "the claim button needs an unblocked state");
    assert.match(code("components/vox/AgentWizard.tsx"), /const canPropose = numbersOpen && !n\.blocked/, "no other number once blocked");
    // number_wrong_site: no claim, no other number, only the support link.
    {
      const f = fakeServer({ create: () => CREATED(), propose: PROPOSE, claim: () => ({ status: 409, body: { error: "number_wrong_site" } }) });
      const w = await toStep3(f);
      await w.claim();
      const before = f.calls.length;
      await w.propose();
      await w.claim();
      assert.equal(f.calls.length, before, "number_wrong_site → no retry, no other proposal");
      // VP 05/12: the refusal alone while no address is set; « Écrivez-nous à <address>. » (a mailto) when set.
      const MAIL = "support@example.test";
      const SENT = { fr: "Ce compte ne peut pas prendre de numéro sur ce site.", en: "This account can&#x27;t take a number on this site." } as const;
      const WRITE = { fr: "Écrivez-nous à ", en: "Write to us at " } as const;
      for (const l of VOX_LOCALES) {
        const notice = (claimError: ClaimRefusal, supportEmail: string | null, phone: string | null = null) =>
          wrap(l, h(ClaimNotice, { locale: l, claiming: false, claimError, supportEmail, supportUrl: phone ? supportWhatsappUrl("vox", l, { SUPPORT_WHATSAPP: phone }) : null }));
        const unset = notice("number_wrong_site", null);
        assert.ok(unset.includes(`data-claim-error="number_wrong_site">${SENT[l]}</p>`), `${l}: the refusal sentence`);
        assert.doesNotMatch(unset, /[ée]crivez-nous|write to us|mailto:|data-support/i, `${l}: nothing to write to while unset`);
        const subject = encodeURIComponent(VOX_MESSAGES[l].Vox.activate.greeting).replace(/'/g, "&#x27;");
        const set = notice("number_wrong_site", MAIL);
        assert.ok(set.includes(`data-claim-error="number_wrong_site">${SENT[l]}</p>`), `${l}: the sentence stays`);
        assert.ok(set.includes(`<p class="vx-editor__line" data-support-line="true">${WRITE[l]}<a class="vx-lnk" href="mailto:${MAIL}?subject=${subject}" data-support="true">${MAIL}</a>.</p>`), `${l}: the mailto: ${set}`);
        assert.doesNotMatch(notice("trial_limit", MAIL), /data-support/, `${l}: the address only after number_wrong_site`);
        // VP 07/12: WhatsApp only, and both (mock number).
        const PHONE = "15550000000";
        const V = VOX_MESSAGES[l].Vox;
        const wa = (c: string) =>
          `<a class="vx-lnk" href="https://wa.me/${PHONE}?text=${encodeURIComponent(V.activate.waGreeting).replace(/'/g, "&#x27;")}" target="_blank" rel="noopener noreferrer" data-support-wa="true">${c}</a>`;
        const ON = { fr: "Écrivez-nous ", en: "Write to us " }[l];
        const ON_WA = { fr: "sur WhatsApp", en: "on WhatsApp" }[l];
        const waOnly = notice("number_wrong_site", null, PHONE);
        assert.ok(waOnly.includes(`<p class="vx-editor__line" data-support-line="true">${ON}${wa(ON_WA)}.</p>`), `${l}: WhatsApp only: ${waOnly}`);
        assert.doesNotMatch(waOnly, /mailto:/, `${l}: WhatsApp only → no mailto`);
        const both = notice("number_wrong_site", MAIL, PHONE);
        const OR = { fr: " ou à ", en: " or at " }[l];
        assert.ok(both.includes(`<p class="vx-editor__line" data-support-line="true">${ON}${wa(ON_WA)}${OR}<a class="vx-lnk" href="mailto:${MAIL}?subject=${subject}" data-support="true">${MAIL}</a>.</p>`), `${l}: both: ${both}`);
        assert.doesNotMatch(both, /aitamara/i, `${l}: never aitamara`);
        assert.doesNotMatch(notice("trial_limit", MAIL, PHONE), /data-support/, `${l}: the contacts only after number_wrong_site`);
        const W = VOX_MESSAGES[l].Vox.account.wizard;
        assert.doesNotMatch(W.number.claim.number_wrong_site, /autre|another|réessayez|try again|[ée]crivez|write/i, `${l}: wrong site: no retry, no « écrivez-nous » in the refusal itself`);
      }
    }
  }
  {
    // #554's number entitlement: each code renders its own calm sentence
    // (FR + EN, never the raw code) and « Voir votre offre » → billing; the
    // wizard draws the claim line through ClaimNotice.
    assert.match(code("components/vox/AgentWizard.tsx"), /<ClaimNotice locale=\{locale\} claiming=\{n\.claiming\} claimError=\{n\.claimError\} supportEmail=\{supportEmail\} supportUrl=\{supportUrl\} \/>/, "the wizard's claim line is ClaimNotice");
    assert.deepEqual([...CLAIM_SEE_PLAN], ["number_entitlement_plan_full", "number_entitlement_trial_used", "number_entitlement_none", "account_inactive", "trial_limit"]);
    // Step 1: the form's trial_limit refusal also leads to the offer (the store gives { field: "form", reason }).
    assert.equal(createSeesPlan({ field: "form", reason: "trial_limit" }), true);
    for (const p of [null, { field: "form", reason: "max_reached" }, { field: "form", reason: "orders_closed" }, { field: "name", reason: "trial_limit" }]) {
      assert.equal(createSeesPlan(p), false, `no offer link for ${JSON.stringify(p)}`);
    }
    {
      const f = fakeServer({ create: () => ({ status: 409, body: { error: "trial_limit" } }), propose: PROPOSE, claim: () => ({ status: 201, body: {} }) });
      const w = createWizard(input(f));
      w.setName("a");
      w.setUrl("https://agent.example.test");
      await w.submitDetails();
      assert.deepEqual(w.get().problem, { field: "form", reason: "trial_limit" }, "the store's create refusal is the form's trial_limit");
      assert.equal(createSeesPlan(w.get().problem), true, "→ « Voir votre offre » on step 1");
    }
    assert.match(code("components/vox/AgentWizard.tsx"), /\{createSeesPlan\(w\.problem\) \? \([\s\S]{0,200}data-see-plan[\s\S]{0,80}voxHref\(locale, "billing"\)[\s\S]{0,40}account\.wizard\.number\.seePlan/, "step 1 draws the offer link after the form's trial_limit");
    for (const l of VOX_LOCALES) {
      const W = VOX_MESSAGES[l].Vox.account.wizard;
      const sentences = new Set<string>();
      for (const code of CLAIM_SEE_PLAN) {
        const html = wrap(l, h(ClaimNotice, { locale: l, claiming: false, claimError: code, supportEmail: "support@example.test", supportUrl: supportWhatsappUrl("vox", l, { SUPPORT_WHATSAPP: "15550000000" }) }));
        const sentence = (W.number.claim as Record<string, string>)[code];
        assert.ok(html.includes(`data-claim-error="${code}">${esc(sentence)}</p>`), `${l} ${code}: its own sentence`);
        assert.ok(!html.replace(`data-claim-error="${code}"`, "").includes(code), `${l} ${code}: no raw code in the text`);
        assert.ok(html.includes(`data-see-plan="true"><a class="vx-lnk" href="/${l}/compte/facturation">${esc(W.number.seePlan)}</a>`), `${l} ${code}: the way out to the offer`);
        assert.doesNotMatch(html, /data-support/, `${l} ${code}: no support link`);
        sentences.add(sentence);
      }
      assert.equal(sentences.size, CLAIM_SEE_PLAN.length, `${l}: one sentence per code`);
      // account_inactive (returning e-mails too): the VP's sentence, never a promise to « réactiver » (payment is closed).
      const inactive = wrap(l, h(ClaimNotice, { locale: l, claiming: false, claimError: "account_inactive", supportEmail: null, supportUrl: null }));
      const INACTIVE = { fr: "Votre compte n&#x27;a pas d&#x27;offre active : un numéro s&#x27;ajoute avec l&#x27;offre.", en: "Your account has no active plan: a number comes with the plan." }[l];
      assert.ok(inactive.includes(`data-claim-error="account_inactive">${INACTIVE}</p>`), `${l}: account_inactive sentence`);
      assert.ok(inactive.includes(`data-see-plan="true"><a class="vx-lnk" href="/${l}/compte/facturation">`), `${l}: account_inactive → facturation`);
      assert.doesNotMatch(inactive, /r[ée]activ/i, `${l}: no « réactivez »`);
      // trial_limit, both steps (VP 05/12): the trial's agents (the LIMIT, 2 by default since 16/12) / its one number are used; the offer is the way on, never « Activez ».
      const TL = {
        fr: {
          agent: "Votre essai compte déjà {max, plural, one {son agent} other {ses # agents}}. L'ajout d'agents fait partie de l'offre.",
          agent2: "Votre essai compte déjà ses 2 agents. L'ajout d'agents fait partie de l'offre.",
          agent1: "Votre essai compte déjà son agent. L'ajout d'agents fait partie de l'offre.",
          number: "Votre essai inclut déjà son numéro. Un numéro de plus fait partie de l'offre.",
        },
        en: {
          agent: "Your trial already has {max, plural, one {its agent} other {its # agents}}. Adding agents is part of the plan.",
          agent2: "Your trial already has its 2 agents. Adding agents is part of the plan.",
          agent1: "Your trial already has its agent. Adding agents is part of the plan.",
          number: "Your trial already includes its number. One more number is part of the plan.",
        },
      }[l];
      assert.equal(W.details.problem.form.trial_limit, TL.agent, `${l}: create trial_limit wording`);
      // The sentence names the limit it was given (the wizard passes the server's page.limits.max as `max`).
      const tl = (max: number) => voxT(l)("account.wizard.details.problem.form.trial_limit", { ports: "443", max });
      assert.equal(tl(DEFAULT_CONNECTOR_LIMITS.trial), TL.agent2, `${l}: a trial's 3rd agent → the refusal names 2`);
      assert.equal(tl(1), TL.agent1, `${l}: a limit of 1 → the singular`);
      assert.notEqual(tl(1), TL.agent2, `${l}: mutant (the old limit 1) → not the « 2 agents » sentence`);
      assert.equal(W.number.claim.trial_limit, TL.number, `${l}: claim trial_limit wording`);
      const tlClaim = wrap(l, h(ClaimNotice, { locale: l, claiming: false, claimError: "trial_limit", supportEmail: null, supportUrl: null }));
      assert.ok(tlClaim.includes(`data-claim-error="trial_limit">${esc(TL.number)}</p>`), `${l}: claim trial_limit sentence`);
      assert.ok(tlClaim.includes(`data-see-plan="true"><a class="vx-lnk" href="/${l}/compte/facturation">${esc(W.number.seePlan)}</a>`), `${l}: claim trial_limit → facturation`);
      assert.doesNotMatch(tlClaim, /Activ|activez/, `${l}: claim trial_limit: no « Activez »`);
      assert.equal(W.number.seePlan, l === "fr" ? "Voir votre offre" : "See your plan");
      // Other refusals keep their own way out only.
      for (const other of ["daily_purchase_cap", "purchase_failed"] as const) {
        assert.doesNotMatch(wrap(l, h(ClaimNotice, { locale: l, claiming: false, claimError: other, supportEmail: null, supportUrl: null })), /data-see-plan/, `${l} ${other}: no offer link`);
      }
      assert.doesNotMatch(wrap(l, h(ClaimNotice, { locale: l, claiming: false, claimError: null, supportEmail: null, supportUrl: null })), /data-see-plan/, `${l}: nothing before a refusal`);
    }
  }
  console.log("  ✓ refusals: every code → its own sentence (FR + EN), blocking ones end the claim");

  // ── 6. Writes off / numbers off: the store sends nothing ────────────────
  {
    const f = fakeServer({ create: () => CREATED(), propose: PROPOSE, claim: () => ({ status: 201, body: {} }) });
    const w = createWizard(input(f, { writable: false }));
    w.setName("a");
    w.setUrl("https://agent.example.test");
    await w.submitDetails();
    await w.runTest();
    await w.toNumber();
    await w.propose();
    await w.claim();
    assert.equal(f.calls.length, 0, "writable false → nothing sent");
    const g = fakeServer({ create: () => CREATED(), propose: PROPOSE, claim: () => ({ status: 201, body: {} }) });
    const w2 = await toStep3(g, { numbersOpen: false });
    await w2.propose();
    await w2.claim();
    assert.equal(w2.get().step, "number");
    assert.equal(g.of("propose").length + g.of("claim").length, 0, "numbers off → no proposal, no claim");
  }
  console.log("  ✓ switches in the store: write off → no request; numbers off → no propose / claim");

  // ── 7. A numberless agent in "Mes agents" ───────────────────────────────
  for (const l of VOX_LOCALES) {
    const A = VOX_MESSAGES[l].Vox.account;
    const K = VOX_MESSAGES[l].Vox.kit;
    const lonely = conn({ name: "sans-numero", numberE164: null, state: "online" });
    const a = voxAgentOf(lonely);
    assert.equal(a.pill, "setup_incomplete", "a numberless agent is never En ligne");
    assert.equal(a.state, "setup_incomplete");
    assert.equal(a.setupLine, "no_number");
    assert.ok(a.resume);
    assert.equal(voxAgentOf(conn({ numberE164: null, derived: true, id: "legacy" })).resume, false, "the derived card never resumes");
    const page = pageOf([conn({ name: "avec-numero" }), lonely]);
    const on = wrap(l, await renderAgentsPage(l, deps(page, WRITE_ON)));
    const card = on.split('<li class="vx-agent"').find((c) => c.includes(">sans-numero</a>"))!.split("</li>")[0];
    assert.ok(card.includes(`data-state="setup_incomplete"`) && !card.includes(K.pill.online), `${l}: À terminer, not En ligne`);
    assert.ok(card.includes(esc(A.agents.setup.no_number)), `${l}: the no_number line`);
    assert.ok(card.includes(`href="/${l}/compte/agents/nouveau?agent=${lonely.id}"`) && card.includes(`>${esc(A.agents.resume)}</a>`), `${l}: Reprendre → step 3`);
    assert.ok(on.includes(l === "fr" ? "2 agents sur 5" : "2 agents of 5"), `${l}: it counts`);
    const off = wrap(l, await renderAgentsPage(l, deps(page, PROD)));
    assert.ok(!off.includes("?agent="), `${l}: write off → no Reprendre`);
  }
  // A reload after the create (walk-through 25/12): step 1 names the unfinished agent and leads to it, never an empty start that takes the trial's last place.
  for (const l of VOX_LOCALES) {
    const D = VOX_MESSAGES[l].Vox.account.wizard;
    const older = conn({ name: "premier", numberE164: null, state: "online" });
    const newer = { ...conn({ name: "second", numberE164: null, state: "online" }), id: "33333333-3333-4333-8333-333333333333" };
    const at = (cs: ConnectorView[], standing: NumberStanding = { cost: "plan", refusal: null }, env: Record<string, string | undefined> = DRY) => wizardPage(l, { ...deps(pageOf(cs), env), loadNumberStanding: async () => standing });
    const fresh = await at([older, newer]);
    assert.ok(fresh.includes(esc(D.details.unfinished.replace("{name}", "second"))), `${l}: the newest unfinished agent, by its name`);
    assert.ok(fresh.includes(`href="/${l}/compte/agents/nouveau?agent=${newer.id}"`), `${l}: the way to it`);
    assert.ok(!fresh.includes("premier"), `${l}: one offer only`);
    assert.ok(fresh.includes('data-next="details"'), `${l}: a suggestion only: the form is still there`);
    assert.ok(!(await at([conn({ name: "avec-numero" })])).includes("data-unfinished"), `${l}: every agent has its number → no offer`);
    assert.ok((await at([older, conn({ name: "avec-numero" })])).includes(`?agent=${older.id}"`), `${l}: an agent with its number is never the one named`);
    // Only when going on leads to a number.
    for (const refusal of NUMBER_GATE_REFUSALS) assert.ok(!(await at([older, newer], { cost: null, refusal })).includes("data-unfinished"), `${l}: ${refusal} → no offer`);
    assert.ok(!(await at([older, newer], undefined, WRITE_ON)).includes("data-unfinished"), `${l}: numbers closed → no offer`);
    assert.ok(!(await at([{ ...older, enabled: false }])).includes("data-unfinished"), `${l}: switched off → no offer`);
    assert.ok((await at([older, { ...newer, enabled: false }])).includes(`?agent=${older.id}"`), `${l}: the newest one that is switched on`);
    // « Continuer avec cet agent » stays on the same page (?agent= changes): another key, or React keeps the empty step 1.
    const keyOf = async (agent: string | null) => {
      const find = (x: unknown): ReactElement | null => {
        if (Array.isArray(x)) return x.map(find).find(Boolean) ?? null;
        const e = x as (ReactElement<{ children?: unknown }> & { type: unknown }) | null;
        if (!e || typeof e !== "object" || !("props" in e)) return null;
        return e.type === AgentWizard ? e : find(e.props.children);
      };
      const found = find(await renderWizardPage(l, deps(pageOf([older, newer]), DRY), agent));
      assert.ok(found, `${l}: the page holds the wizard`);
      return found.key;
    };
    const keys = [await keyOf(null), await keyOf(older.id), await keyOf(newer.id)];
    assert.equal(new Set(keys).size, 3, `${l}: a new agent and each resumed one: a wizard of its own`);
    // On the way back: the secret is said to be shown once (own address only), never shown again.
    const resume = (url: string) => wrap(l, h(AgentWizard, { locale: l, numbersOpen: false, allowedPorts: ALLOWED_PORTS, resume: { id: newer.id, name: "second", mode: "lead", url }, supportEmail: null, supportUrl: null, voiceChoice: null }));
    assert.ok(resume("https://agent.example.test").includes(esc(D.number.secretOnce)) && resume("https://agent.example.test").includes(`href="/${l}/compte/agents/${newer.id}"`), `${l}: own agent: the secret's line`);
    assert.ok(!resume(SAMPLE_AGENT_URL).includes("data-secret-once"), `${l}: the demo agent has no secret to copy`);
  }
  console.log("  ✓ numberless agent: À terminer + its line + Reprendre (write open), counted");

  // ── 8. Copy rules + the voice list ──────────────────────────────────────
  for (const l of VOX_LOCALES) {
    const W = VOX_MESSAGES[l].Vox.account.wizard;
    // M3: the switch-on key (VOX_ENGINE_CHOICE=on) is the one wizard line allowed to claim a per-agent engine.
    const values = [...flatValues(withoutEngineChoiceOnKeys(W, "Vox.account.wizard")), VOX_MESSAGES[l].Vox.account.agents.setup.no_number, VOX_MESSAGES[l].Vox.account.agents.resume];
    assert.deepEqual(copyFigureOffenders(l, values), [], `${l}: no figure in the wizard copy`);
    for (const raw of values) {
      const v = raw.replace(/\{[a-zA-Z]+\}/g, "");
      assert.ok(!perAgentEngineClaim(v), `${l}: no per-agent engine: ${v}`);
      assert.ok(!(/attente|hold|patiente/i.test(v) && EDITABLE_HOLD.test(v)), `${l}: no editable holding line: ${v}`);
      assert.doesNotMatch(v, /aitamara|leads\.|réception|reception|receptionist|réceptionniste/i, `${l}: no other site: ${v}`);
      assert.doesNotMatch(v, /openai|gemini|grok|xai|twilio|livekit|marin|cedar|coral|ballad|sage\b|ash\b/i, `${l}: no supplier name: ${v}`);
      assert.doesNotMatch(v, /latence|latency|\bms\b|secondes?|seconds?/i, `${l}: no latency: ${v}`);
    }
    assert.ok(perAgentEngineClaim("Le moteur se choisit par agent."), "checker sanity: a per-agent engine claim is caught");
    // The help line flips WITH the switch (the page passes voxEngineChoiceEnabled(deps.env) as engineChoice).
    {
      const D = W.details;
      const wiz = (engineChoice: boolean) => wrap(l, h(AgentWizard, { locale: l, numbersOpen: true, allowedPorts: ALLOWED_PORTS, resume: null, supportEmail: null, supportUrl: null, voiceChoice: CHOICE, engineChoice }));
      const escq = (s: string) => s.replace(/'/g, "&#x27;").replace(/"/g, "&quot;");
      const off = wiz(false);
      const on = wiz(true);
      assert.ok(off.includes(escq(D.voiceHelp)) && !off.includes(escq(D.voiceHelpChoice)), `${l}: switch off → the account-engine help`);
      assert.ok(on.includes(escq(D.voiceHelpChoice)) && !on.includes(escq(D.voiceHelp)), `${l}: switch on → the per-agent help only`);
      // The VP's wording (08/12), verbatim.
      assert.equal(
        D.voiceHelpChoice,
        l === "fr"
          ? "Vous pourrez choisir le moteur vocal de cet agent sur sa page, une fois l'agent créé. Par défaut, il suit celui du compte."
          : "You can choose this agent's voice engine on its page once the agent is created. By default, it follows the account's.",
      );
    }
    const html = wrap(l, h(AgentWizard, { locale: l, numbersOpen: true, allowedPorts: ALLOWED_PORTS, resume: null, supportEmail: null, supportUrl: null, voiceChoice: CHOICE }));
    assert.doesNotMatch(html, /\b(?:marin|cedar|coral|ballad|sage|ash|openai|gemini|grok|xai)\b/i, `${l}: no supplier or engine name in the page`);
    const rows = html.split('class="vx-vcard"').slice(1);
    assert.equal(rows.length, voxPickableVoices(CHOICE).length, `${l}: control: one card per voice`);
    for (const [i, v] of voxPickableVoices(CHOICE).entries()) {
      // Each voice by its name (the server's label) and its slug, never a number.
      const label = VOX_MESSAGES[l].Vox.account.voiceName[v.gender].replace("{name}", v.label);
      assert.ok(rows[i].includes(`<input type="radio" aria-label="${esc(label)}"`) && rows[i].includes(`<span class="vx-vcard__name">${esc(v.label)}<svg`) && rows[i].includes(`value="${v.slug}"`) && rows[i].startsWith(` data-gender="${v.gender}" data-voice="${v.slug}"`), `${l}: voice row ${i + 1} ${label}`);
    }
    // The slug rule (VP 14/12, #666): the page knows a voice by its name slug only; our ids never reach it.
    assert.ok(!/voice-\d{3}/.test(html), `${l}: no id of ours in the page (the radio's value is the name slug)`);
  }
  // voxVoiceChoiceView: field by field; a sample only as a same-origin path.
  assert.deepEqual(Object.keys(CHOICE.options[0]).sort(), ["gender", "label", "recommended", "sampleUrl", "slug"]);
  assert.ok(!/voice-\d{3}/.test(JSON.stringify(CHOICE)), "no id of ours in the page's choice (#666)");
  assert.equal(CHOICE.current, "gali", "current: the slug");
  // An id the name map does not know (none today): the unnamed slug and no label (the page then reads « Voix féminine »).
  assert.deepEqual(voxVoiceChoiceView({ current: null, options: [{ id: "voice-mock-1", gender: "f", recommended: true }] })!.options[0], { slug: "unnamed", label: "", gender: "f", recommended: true });
  assert.equal(CHOICE.options[0].sampleUrl, SAMPLE, "the call engine's own sample, as the server gave it");
  assert.equal(CHOICE.options[2].sampleUrl, undefined, "another host's sample is dropped (the CSP allows none)");
  assert.equal(voxVoiceChoiceView(null), null);
  // voxPickableVoices: the server's options ALWAYS; recommended only, in the catalogue's order.
  assert.deepEqual(voxPickableVoices(CHOICE).map((v) => v.slug), ["liat", "noam", "shani"]);
  assert.ok(voxPickableVoices(CHOICE).every((o) => o.recommended), "every option shown is recommended");
  assert.equal(voxCurrentOutsideList(CHOICE)?.slug, "gali", "the current voice outside the list is named apart");
  // In today's display order (lib/voice/voice-label.ts voiceDisplayRank: main's order, no number), whatever order the server's
  // choice comes in: voxVoiceChoiceView sorts on the server (the page has no id to sort by); the selection is by slug, so it stays.
  {
    const shuffled: VoxVoiceChoice = voxVoiceChoiceView({ current: "voice-107", options: [
      { id: "voice-105", gender: "m", recommended: false },
      { id: "voice-111", gender: "f", recommended: true },
      { id: "voice-104", gender: "f", recommended: true },
      { id: "voice-101", gender: "f", recommended: true },
      { id: "voice-107", gender: "f", recommended: true },
      { id: "voice-103", gender: "m", recommended: true },
      { id: "voice-102", gender: "m", recommended: true },
    ] })!;
    assert.deepEqual(voxPickableVoices(shuffled).map((v) => v.slug), ["liat", "noam", "shani", "gali", "judith", "adam"], "today's display order");
    const html = wrap("fr", h(AgentWizard, { locale: "fr", numbersOpen: true, allowedPorts: ALLOWED_PORTS, resume: null, supportEmail: null, supportUrl: null, voiceChoice: shuffled }));
    const names = [...html.matchAll(/<span class="vx-vcard__name">([^<]*)</g)].map((m) => m[1]);
    assert.deepEqual(names, ["Liat", "Noam", "Shani", "Adam", "Gali", "Judith"], "the page draws them in the agent page's order (feminine, masculine in turn), by name");
    assert.ok(html.includes('checked="" value="gali"'), "the current voice stays selected where it lands");
    // No current voice in the list: the FIRST of the server's order is chosen, whatever is drawn first.
    const maleFirst: VoxVoiceChoice = { current: null, options: [{ slug: "daniel", label: "Daniel", gender: "m", recommended: true }, { slug: "mila", label: "Mila", gender: "f", recommended: true }] };
    const other = wrap("fr", h(AgentWizard, { locale: "fr", numbersOpen: true, allowedPorts: ALLOWED_PORTS, resume: null, supportEmail: null, supportUrl: null, voiceChoice: maleFirst }));
    assert.deepEqual([...other.matchAll(/<span class="vx-vcard__name">([^<]*)</g)].map((m) => m[1]), ["Mila", "Daniel"], "drawn feminine first");
    assert.ok(other.includes('checked="" value="daniel"'), "the drawing never changes which voice is chosen");
    assert.ok(!html.includes("Hugo"), "a non-recommended voice is never listed");
    assert.doesNotMatch(html, /recommand|recommended/i, "no recommendation signal");
  }
  assert.deepEqual(voxPickableVoices(null), [], "no choice → no picker");
  assert.deepEqual(voxPickableVoices({ current: null, options: [] }), [], "no options → no picker");
  assert.equal(voxPickableVoices({ current: null, options: [{ slug: "x", label: "", gender: "m", recommended: false }] }).length, 0, "none recommended → no picker");
  {
    const html = wrap("fr", h(AgentWizard, { locale: "fr", numbersOpen: true, allowedPorts: ALLOWED_PORTS, resume: null, supportEmail: null, supportUrl: null, voiceChoice: CHOICE }));
    // Écouter ONLY where the option carries its own sampleUrl: never a lookup by id, never another engine's.
    assert.equal((html.match(/data-listen=/g) ?? []).length, 1, "one sample → one Écouter");
    assert.ok(html.includes('data-listen="liat"'), "on the voice that has it (by its slug)");
    for (const f of ["components/vox/VoicePicker.tsx", "components/vox/ListenButton.tsx", "components/vox/AgentEditor.tsx"]) {
      assert.doesNotMatch(code(f), /sampleFor|samples-client|\/api\/voice\/samples/, `${f}: no fallback lookup`);
    }
    assert.match(code("components/vox/ListenButton.tsx"), /if \(!voice\.sampleUrl\) return null;[\s\S]*listenOne\(url\)/, "plays the option's own sampleUrl, nothing without one");
    const none = wrap("fr", h(AgentWizard, { locale: "fr", numbersOpen: true, allowedPorts: ALLOWED_PORTS, resume: null, supportEmail: null, supportUrl: null, voiceChoice: null }));
    assert.ok(!none.includes('type="radio"') && !none.includes("data-voice-later"), "no voiceChoice → no picker at all");
    for (const f of ["components/vox/AgentWizard.tsx", "components/vox/AgentEditor.tsx"]) {
      assert.match(code(f), /voxPickableVoices\(voiceChoice\)/, `${f}: voices only through voxPickableVoices(voiceChoice)`);
    }
  }
  assert.doesNotMatch(code("components/vox/voices.ts"), /voice\/catalogue|voice\/public/, "no static voice list as the source");
  console.log("  ✓ copy: no figure, no per-agent engine, no other site, no supplier name; the server's voices");

  // V10 (VP): after a pass, "Votre agent a répondu en 1,8 s sur cet essai."
  // (the route's ms, rounded UP to 0.1 s, client-side only); a mode saved
  // after a finished test → "Le mode a changé : relancez le test." and the
  // old time is gone. Store logic, then the sentence the screen draws.
  {
    const PASS = { status: 200, body: { ok: true, ms: 1801, mode: "lead", budgetMs: 2500, lastTestAt: "2026-12-04T10:00:00.000Z" } };
    const line = (l: VoxLocale, st: Parameters<typeof testStateMessage>[0]) => {
      const m = testStateMessage(st, l);
      return m === null ? null : voxT(l)(m.key, m.values);
    };
    const run = async (changeMode: boolean) => {
      const f = fakeServer({ create: () => CREATED(), test: () => PASS, update: () => ({ status: 200, body: { connector: {} } }) });
      const w = createWizard(input(f));
      w.setName("a");
      w.setUrl("https://agent.example.test");
      await w.submitDetails();
      await w.submitDetails();
      await w.runTest("fr");
      assert.equal(line("fr", w.get().test), "Votre agent a répondu en 1,9\u00a0s sur cet essai.");
      assert.equal(line("en", w.get().test), "Your agent answered in 1.9\u00a0s on this try.");
      w.back();
      if (changeMode) w.setMode("voice");
      else w.setName("b");
      await w.submitDetails();
      return { w, f };
    };
    {
      const { w, f } = await run(true);
      assert.deepEqual(f.of("update")[0].body, { mode: "voice" }, "the mode change is saved");
      assert.equal(w.get().test, "mode_changed");
      assert.equal(line("fr", w.get().test), "Le mode a changé : relancez le test.");
      assert.equal(line("en", w.get().test), "The mode changed: run the test again.");
      assert.ok(!JSON.stringify(w.get()).includes("1801"), "the old time is dropped");
    }
    {
      const { w } = await run(false);
      assert.ok(typeof w.get().test === "object" && w.get().test !== null, "a name change keeps the test");
    }
    // Another ADDRESS (walk-through 25/12): the old agent's « a répondu » and its tick never survive it, a late answer neither.
    {
      let release: (() => void) | null = null;
      const f = fakeServer({ create: () => CREATED(), test: () => PASS, update: () => ({ status: 200, body: { connector: {} } }) });
      const slow: typeof f.fetchImpl = async (u, i) => {
        const r = await f.fetchImpl(u, i);
        if (release === null || !String(u).includes("test")) return r;
        await new Promise<void>((ok) => (release = ok));
        return r;
      };
      const w = createWizard({ ...input(f), fetchImpl: slow });
      w.setName("a");
      w.setUrl("https://agent.example.test");
      await w.submitDetails();
      await w.submitDetails();
      await w.runTest("fr");
      assert.ok(wizardTestDone(w.get()), "presence: the first address passed");
      w.back();
      w.setUrl("https://other.example.test");
      await w.submitDetails();
      assert.deepEqual(f.of("update").at(-1)!.body, { url: "https://other.example.test" });
      assert.equal(w.get().test, null, "a new address: nothing tested yet");
      assert.equal(wizardTestDone(w.get()), false, "no tick on « Testez »");
      release = () => {};
      const late = w.runTest("fr");
      await new Promise((ok) => setTimeout(ok, 5));
      w.back();
      w.setUrl("https://third.example.test");
      await w.submitDetails();
      release();
      await late;
      assert.equal(w.get().test, null, "a test of the old address that lands late is dropped");
      assert.equal(wizardTestDone(w.get()), false);
    }
    assert.equal(testAfterChange({ kind: "ok", ms: 1 }, { url: "x" }), null);
    assert.equal(testAfterChange({ kind: "ok", ms: 1 }, { rotateSecret: true }), null);
    assert.equal(testAfterChange({ kind: "ok", ms: 1 }, { mode: "voice" }), "mode_changed");
    assert.deepEqual(testAfterChange({ kind: "ok", ms: 1 }, {}), { kind: "ok", ms: 1 }, "anything else keeps it");
    // The pure rule, and its mutant (identity) is caught.
    assert.equal(testAfterModeChange({ kind: "ok", ms: 1 }), "mode_changed");
    assert.equal(testAfterModeChange({ kind: "failed", reason: "timeout" }), "mode_changed");
    assert.equal(testAfterModeChange(null), null);
    assert.equal(testAfterModeChange("running"), "running");
    assert.deepEqual(testAfterModeChange({ kind: "refused", refused: "rate_limited" }), { kind: "refused", refused: "rate_limited" });
    const identity = (t: Parameters<typeof testAfterModeChange>[0]) => t;
    assert.notEqual(identity({ kind: "ok", ms: 1 }), "mode_changed", "mutant: keeping the old result is seen");
    // The route's ms is read only when it is a measured integer.
    for (const bad of [-1, 1.5, "1800", null, undefined]) assert.deepEqual(testOutcome(200, { ok: true, ms: bad }), { kind: "ok", ms: null });
    assert.equal(line("fr", { kind: "ok", ms: null }), VOX_MESSAGES.fr.Vox.testResult.ok, "no ms → no time, never a guess");
    // The server HTML holds NO figure: the time only exists after the visitor's own test.
    for (const l of VOX_LOCALES) {
      const html = wrap(l, h(AgentWizard, { locale: l, numbersOpen: true, allowedPorts: ALLOWED_PORTS, resume: null, supportEmail: null, supportUrl: null, voiceChoice: CHOICE }));
      assert.doesNotMatch(html, /\d[.,]\d\s?s\b|sur cet essai|on this try/, `${l}: no time in the server render`);
    }
    console.log("  ✓ V10: a pass shows this try's time; a mode change says run it again (store + sentence + server render)");
  }

  console.log("vox-wizard: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
