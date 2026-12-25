// « Choisir un numéro » on the agent page (components/vox/NumberChoice.tsx):
//   1. every NUMBER_UNAVAILABLE_REASONS value has its own sentence, fr + en
//      (and no sentence without a reason);
//   2. the row: ok → the button to THIS agent's number step, in the row and in
//      the header; each reason → its sentence, never a button; « Bientôt » for
//      the paid extra only; the way on (plans, or support while online payment
//      is closed) only where a plan settles it;
//   3. the read: asked only for an agent without a number, with writes open; a
//      failed read → « Pas encore de numéro » alone and the page still renders;
//   4. the button was shown, the claim refuses: step 3 says the true reason;
//   5. the list: « Choisir un numéro » when the agent can take one, else
//      « Reprendre », same target; one read for all the cards.
// The return to the agent page after a claim: browser suite 95. Mock data only,
// no DB, no network, no purchase.
// Run with:  npx tsx scripts/tests/vox-number-choice.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { VoxAccountDeps } from "../../app/vox-site/[locale]/compte/account-source";
import { renderAgentPage, renderAgentsPage } from "../../app/vox-site/[locale]/compte/render";
import { ClaimNotice } from "../../components/vox/ClaimNotice";
import { VOX_MESSAGES, voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { voxHref, voxResumeHref } from "../../components/vox/routes";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { createWizard } from "../../lib/connectors/client/wizard-store";
import { NUMBER_UNAVAILABLE_REASONS, type NumberAvailability } from "../../lib/connectors/number-availability-kind";
import type { ConnectorsPageView, ConnectorView } from "../../lib/connectors/types";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { setRequestHeaders } from "./lib/site-render-harness";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(ToastProvider, null, node))));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

const ID = "00000000-0000-4000-8000-000000000001";
const conn = (over: Partial<ConnectorView> = {}): ConnectorView => ({
  id: ID, name: "agent-commandes", numberE164: null, mode: "lead", enabled: true, derived: false, state: "setup_incomplete",
  lastCallAt: null, lastTestAt: null, lastTestOk: null, secretSet: true, deletable: true, ...over,
});
const pageOf = (c: ConnectorView): ConnectorsPageView => ({
  connectors: [c],
  limits: { max: 5, used: 1, inTrial: false },
  canAdd: { ok: true, price: null },
  legacyConversion: { willConvert: false, numberE164: null },
});
const WRITE = { CLIENT_AGENT: "all", CONNECTORS_WRITE: "on", CONNECTOR_NUMBERS: "on" };
const PAY = { ...WRITE, PRODUCT_ORDERS: "on" };

type Asked = { viewer: unknown; id: string }[];
function deps(answer: NumberAvailability | "throw", env: Record<string, string>, asked: Asked, c = conn(), admin = false): VoxAccountDeps {
  return {
    userId: async () => "user-mock",
    isAdmin: async () => admin,
    loadPage: async () => pageOf(c),
    loadNumberAvailability: async (viewer, id) => {
      asked.push({ viewer, id });
      if (answer === "throw") throw new Error("mock read error");
      return answer;
    },
    env,
  };
}
const page = async (l: VoxLocale, a: NumberAvailability | "throw", env: Record<string, string> = WRITE, asked: Asked = [], c = conn(), admin = false) =>
  wrap(l, await renderAgentPage(l, c.id, deps(a, env, asked, c, admin)));
const rowOf = (html: string) => {
  const i = html.indexOf("data-number-choice=");
  assert.ok(i >= 0, "the number row");
  const start = html.lastIndexOf("<div", i);
  // The number is its panel's last row.
  const end = html.indexOf("</dl>", i);
  assert.ok(end > i, "the panel's end");
  return html.slice(start, end);
};

async function main() {
  setRequestHeaders({ [SITE_HEADER]: "vox" });

  for (const l of VOX_LOCALES) {
    const C = VOX_MESSAGES[l].Vox.account.agent.numberChoice;
    // ── 1. one sentence per reason ──
    assert.deepEqual(Object.keys(C.why).sort(), [...NUMBER_UNAVAILABLE_REASONS].sort(), `${l}: one sentence per reason, none left over`);
    assert.equal(new Set(Object.values(C.why)).size, NUMBER_UNAVAILABLE_REASONS.length, `${l}: each its own`);
    for (const s of Object.values(C.why)) assert.ok(s.trim().length > 10);

    // ── 2. the row ──
    const ok = await page(l, { ok: true });
    const to = `href="${voxResumeHref(l, ID)}"`;
    assert.ok(rowOf(ok).includes("data-choose-number") && rowOf(ok).includes(to) && text(rowOf(ok)).includes(C.choose), `${l}: the button to this agent's number step`);
    assert.equal(ok.split(to).length - 1, 2, `${l}: the row and the header lead there`);
    for (const reason of NUMBER_UNAVAILABLE_REASONS) {
      for (const [env, open] of [[PAY, true], [WRITE, false]] as const) {
        const html = await page(l, { ok: false, reason }, env);
        const row = rowOf(html);
        const tag = `${l} ${reason} (${open ? "payment open" : "payment closed"})`;
        assert.ok(row.includes(`data-number-choice="${reason}"`) && text(row).includes(C.why[reason]), `${tag}: its sentence`);
        assert.ok(!html.includes("data-choose-number") && !html.includes(to), `${tag}: no way to the number step`);
        assert.ok(!text(html).includes(VOX_MESSAGES[l].Vox.account.agents.setup.no_number), `${tag}: no instruction nobody can follow`);
        // 25/12: nor « Prenez un numéro » in the calls card; a used trial says so in the approved words.
        const calls = /data-calls-empty="[^"]*">(.*?)<\/p>/.exec(html)?.[1] ?? "";
        const A = VOX_MESSAGES[l].Vox.account;
        const advice = A.agent.callsEmpty.noNumberOpen.split("<")[0].split(":")[0].trim();
        assert.ok(calls && !text(calls).includes(advice), `${tag}: the calls card gives no advice nobody can follow`);
        assert.equal(text(calls).trim() === A.agents.number.used, reason === "trial_number_used", `${tag}: the calls card's words`);
        assert.equal(row.includes("data-vx-soon"), reason === "paid_extra_unavailable", `${tag}: « Bientôt »`);
        const plan = ["trial_number_used", "account_inactive", "not_included"].includes(reason);
        assert.equal(row.includes(`href="${voxHref(l, "billing")}"`), plan && open, `${tag}: the plans link`);
      }
    }
    // Online payment closed: the support contact, where there is one.
    const wa = rowOf(await page(l, { ok: false, reason: "trial_number_used" }, { ...WRITE, VOX_SUPPORT_EMAIL: "aide@example.test" }));
    assert.ok(wa.includes('href="mailto:aide@example.test') && text(wa).includes(C.contact), `${l}: the support contact while payment is closed`);
    assert.ok(!text(rowOf(await page(l, { ok: false, reason: "trial_number_used" }))).includes(C.contact), `${l}: no contact set → never « écrivez-nous » without its link`);

    // ── 3. the read ──
    const plain = VOX_MESSAGES[l].Vox.account.agents.noNumber;
    const failed = await page(l, "throw");
    assert.ok(text(failed).includes(plain) && !failed.includes("data-number-choice"), `${l}: a failed read → the page, no button, no reason`);
    const asked: Asked = [];
    await page(l, { ok: true }, WRITE, asked, conn(), true);
    assert.deepEqual(asked, [{ viewer: { userId: "user-mock", sessionIsAdmin: true }, id: ID }], `${l}: asked once, for this agent, as this session`);
    asked.length = 0;
    const numbered = await page(l, { ok: true }, WRITE, asked, conn({ numberE164: "+33100000000", state: "online" }));
    assert.ok(!numbered.includes("data-number-choice"), `${l}: an agent with its number: as today`);
    const closed = await page(l, { ok: true }, { CLIENT_AGENT: "all" }, asked);
    assert.ok(!closed.includes("data-number-choice") && text(closed).includes(plain), `${l}: writes closed: no button`);
    assert.deepEqual(asked, [], `${l}: neither asks`);

    // ── 5. the list: one read for every card; the same target, only the words change ──
    const RESUME = VOX_MESSAGES[l].Vox.account.agents.resume;
    const ID2 = ID.replace(/1$/, "2");
    const ID3 = ID.replace(/1$/, "3");
    const three = [conn(), conn({ id: ID2, name: "b" }), conn({ id: ID3, name: "c", numberE164: "+33100000000", secretSet: false, setupIssue: "no_secret" })];
    const listOf = async (map: Record<string, NumberAvailability> | "throw", env: Record<string, string> = WRITE) => {
      let reads = 0;
      const d: VoxAccountDeps = {
        ...deps({ ok: true }, env, []),
        loadPage: async () => ({ ...pageOf(three[0]), connectors: three }),
        loadNumberAvailabilities: async (viewer) => {
          reads++;
          assert.deepEqual(viewer, { userId: "user-mock", sessionIsAdmin: false });
          if (map === "throw") throw new Error("mock read error");
          return map;
        },
      };
      const html = wrap(l, await renderAgentsPage(l, d));
      const link = (id: string) => new RegExp(`<a[^>]*href="${voxResumeHref(l, id).replace(/[?]/g, "\\?")}"[^>]*>([^<]*)</a>`).exec(html)?.[1] ?? null;
      return { reads, links: [link(ID), link(ID2), link(ID3)], cards: html.split("<li class=\"vx-agent\" data-agent=").length - 1, warns: [...html.matchAll(/<p class="vx-agent__warn">([^<]*)<\/p>/g)].map((m) => text(m[1])) };
    };
    const S = VOX_MESSAGES[l].Vox.account.agents.setup;
    const USED = VOX_MESSAGES[l].Vox.account.agents.number.used;
    const yes: NumberAvailability = { ok: true };
    const used: NumberAvailability = { ok: false, reason: "trial_number_used" };
    // The third has its number and lacks its secret: no wizard link, as before, even if a read said ok.
    assert.deepEqual(await listOf({ [ID]: yes, [ID2]: used, [ID3]: yes }), { reads: 1, links: [C.choose, null, null], cards: 3, warns: [S.no_number, USED, S.no_secret] }, `${l}: can take → « Choisir un numéro »; the trial's number used → said, no link (25/12); another step → as before; one read`);
    assert.deepEqual(await listOf("throw"), { reads: 1, links: [RESUME, RESUME, null], cards: 3, warns: [S.no_number, S.no_number, S.no_secret] }, `${l}: the read throws → « Reprendre », the page renders`);
    assert.deepEqual(await listOf({ [ID]: yes }, { CLIENT_AGENT: "all" }), { reads: 0, links: [null, null, null], cards: 3, warns: [S.no_number, S.no_number, S.no_secret] }, `${l}: writes closed: no link, no read`);
  }
  console.log("  ✓ a sentence per reason; the button or the true reason; the read fails open; the list cards");

  // ── 4. the button was shown, then the claim refuses ──
  for (const [status, error, sentence] of [[409, "number_entitlement_trial_used", "number_entitlement_trial_used"], [409, "daily_purchase_cap", "daily_purchase_cap"], [409, "extra_number_unavailable", "extra_number_unavailable"]] as const) {
    let claims = 0;
    const w = createWizard({
      writable: true,
      numbersOpen: true,
      allowedPorts: [443],
      voiceIds: [],
      initialVoiceId: null,
      resume: { id: ID, name: "a", mode: "lead" },
      fetchImpl: async (url: string) => {
        const claim = url.endsWith("/numbers/claim");
        if (claim) claims++;
        return new Response(JSON.stringify(claim ? { error } : { numbers: [{ e164: "+33199000001" }], offerToken: "mock" }), { status: claim ? status : 200, headers: { "Content-Type": "application/json" } });
      },
      newKey: () => "key-mock",
      retryDelayMs: 0,
    });
    await w.propose();
    await w.claim();
    const n = w.get().number;
    assert.equal(claims, 1, `${error}: one claim`);
    assert.equal(n.claimed, null, `${error}: nothing taken`);
    assert.equal(n.claimError, sentence, `${error}: its own refusal`);
    for (const l of VOX_LOCALES) {
      const html = wrap(l, h(ClaimNotice, { locale: l, claiming: false, claimError: n.claimError, supportEmail: null, supportUrl: null }));
      assert.ok(text(html).includes(VOX_MESSAGES[l].Vox.account.wizard.number.claim[sentence]), `${l} ${error}: the true reason in words`);
    }
  }
  console.log("  ✓ a claim refused after the button: step 3 says the true reason, nothing taken");
  console.log("vox-number-choice: all passed");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
