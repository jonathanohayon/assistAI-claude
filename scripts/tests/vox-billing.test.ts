// V9: the vox billing page ("/compte/facturation"), READ-ONLY while online
// payment is closed.
//   1. auth: no vox session → /{locale}/connexion; off the vox site → 404;
//      a vanished account row → sign-in;
//   2. no pay control anywhere: no button, form, input, no link to a payment
//      or order route, no mailto (VOX_SUPPORT_EMAIL unset), no WhatsApp;
//   3. every amount comes from the catalogue row (mutation: change the row →
//      the page changes; the defaults vanish), MONTHLY only; no figure
//      invented: every amount on the page is a catalogue value, a sum of
//      them, or a stored paid order;
//   4. trial vs paid states (trial days/minutes from lib/trial.ts, trial
//      over, paused, active until, expired, an unknown status → "À vérifier");
//   5. zero / one / many agents: the first included, the others at the extra
//      price, the total = base + (n − 1) × extra;
//   6. the activation line: « Le paiement en ligne ouvre bientôt. », a
//      contact link only when the support address is set (no "écrivez"
//      without one); it no longer reuses DashboardBilling.checkoutClosed;
//   7. overage: V2's rule over V2's boolean (PRODUCT_ORDERS); the period's
//      usage from usageByProduct (used / included / overage, 0 handled);
//  12. the agent limit that APPLIES: maxConnectors over the catalogue limits
//      (trial / paused trial / active / expired / admin; mutated row);
//  13. two minute facts: the trial line = TRIAL_MINUTES_INCLUDED, the plan
//      line = the catalogue's minutes;
//  14. the 4-tab menu is 2 columns under 28rem (vox.css), with a mutant.
//   8. payments: the stored paid orders read-only, else "Aucun paiement";
//  10. the activation line only for a trial (running or over) or an expired
//      plan, never for an active one;
//  11. the included agent = the server's first connector (lib/connectors/
//      first-connector.ts), the same pick as the delete lock, on shuffled
//      rows with a created_at tie and an older soft-deleted row.
//   9. the account tabs: Facturation current here, Mes agents on the list.
// Mock data only (+33 1 00 00 00 0x), no DB, no network.
// Run with:  npx tsx scripts/tests/vox-billing.test.ts
import { supportWhatsappUrl } from "../../lib/support-contact";
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { renderBillingPage } from "../../app/vox-site/[locale]/compte/billing-render";
import { loadVoxBilling, voxTrialTerms, type VoxBillingDeps, type VoxTrialTerms } from "../../app/vox-site/[locale]/compte/billing-source";
import { renderAgentsPage } from "../../app/vox-site/[locale]/compte/render";
import { maxConnectors } from "../../lib/connectors/entitlement";
import { firstConnectorId, type FirstConnectorRow } from "../../lib/connectors/first-connector";
import { voxAgentPrices, voxPlanState, type VoxBillingAccount, type VoxPayment } from "../../components/vox/billing";
import { VOX_MESSAGES, voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { formatVoxMoney, voxPricing, type VoxPricing } from "../../components/vox/pricing";
import { voxHref } from "../../components/vox/routes";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import type { ConnectorsPageView, ConnectorView } from "../../lib/connectors/types";
import { defaultProductCatalogue, type ProductCatalogue } from "../../lib/product-catalogue";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { defaultConnectorLimits, type ConnectorLimits } from "../../lib/connectors/limits";
import { TRIAL_DURATION_MS, TRIAL_MINUTES_INCLUDED, TRIAL_SECONDS_LIMIT } from "../../lib/trial";
import type { UsageByProduct } from "../../lib/usage-by-product";
import { setRequestHeaders } from "./lib/site-render-harness";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/ | /g, " ")
    .replace(/\s+/g, " ");
const norm = (s: string) => s.replace(/ | /g, " ");

const NOW = new Date("2026-12-03T10:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

function conn(over: Partial<ConnectorView> = {}): ConnectorView {
  return {
    id: uuid(),
    name: "agent-commandes",
    numberE164: "+33100000000",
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
const THREE = () => [
  conn({ name: "agent-commandes", deletable: false }),
  conn({ name: "devis-atelier", numberE164: "+33100000001" }),
  conn({ name: "faq-n8n", numberE164: "+33100000002" }),
];
function pageOf(connectors: ConnectorView[], inTrial = false): ConnectorsPageView {
  return { connectors, limits: { max: 5, used: connectors.length, inTrial }, canAdd: { ok: false, reason: "orders_closed" }, legacyConversion: { willConvert: false, numberE164: null } };
}

const TRIAL: VoxBillingAccount = { subscriptionStatus: "trialing", trialEndsAt: new Date(NOW.getTime() + 5 * DAY - 60 * 60 * 1000).toISOString(), paidUntil: null, role: "user", site: "vox" };
const PAID: VoxBillingAccount = { subscriptionStatus: "active", trialEndsAt: null, paidUntil: "2027-01-02T10:00:00.000Z", role: "user", site: "vox" };
/** A usageByProduct result as the server computes it (lib/usage-by-product.ts), connect entry only. */
const usageOf = (used: number, included: number, overage: number): UsageByProduct => ({
  kind: "products",
  currency: "EUR",
  entries: [
    { entry: "connect", owned: true, products: ["connect"], usedSeconds: used * 60, usedMinutes: used, includedMinutes: included, overageMinutes: overage, overageRate: 0.2, overageAmount: overage * 0.2 },
  ],
});
const USAGE = usageOf(212, 500, 0);
const PAYMENTS: VoxPayment[] = [
  { id: uuid(), paidAt: "2026-12-02T10:00:00.000Z", createdAt: "2026-12-02T09:59:00.000Z", amount: 87, currency: "EUR", period: "monthly" },
  { id: uuid(), paidAt: "2026-11-02T10:00:00.000Z", createdAt: "2026-11-02T09:59:00.000Z", amount: 68.5, currency: "EUR", period: "monthly" },
];

const pricingOf = (catalogue: ProductCatalogue = defaultProductCatalogue()) => voxPricing({ catalogue })!;
// Prod's switches: PRODUCT_ORDERS / PLAN_CHECKOUT unset.
const PROD = { CLIENT_AGENT: "all", CAMPAIGN_DISPATCH: "dry", CONNECTORS_WRITE: "on", CONNECTOR_NUMBERS: "admin", BOOKING_HOURS: "on" };

type O = {
  userId?: string | null;
  account?: VoxBillingAccount | null;
  seconds?: number;
  connectors?: ConnectorView[];
  pricing?: VoxPricing | null;
  payments?: VoxPayment[];
  rows?: FirstConnectorRow[];
  env?: Record<string, string | undefined>;
  limits?: ConnectorLimits | null;
  usage?: UsageByProduct | null;
  supportEmail?: string | null;
  supportUrl?: string | null;
  trialTerms?: VoxTrialTerms;
  /** Default true: these cases price every agent, as the day an extra agent can be bought. null = the server's own condition. */
  extraOrderable?: boolean | null;
};
function deps(o: O = {}): VoxBillingDeps {
  const account = o.account === undefined ? PAID : o.account;
  const list = o.connectors ?? THREE();
  o = { ...o, connectors: list };
  return {
    userId: async () => (o.userId === undefined ? "user-mock" : o.userId),
    isAdmin: async () => false,
    loadPage: async () => pageOf(list, account?.subscriptionStatus === "trialing"),
    env: o.env ?? PROD,
    loadAccount: async () => account,
    trialSecondsUsed: async () => o.seconds ?? 0,
    loadPayments: async () => o.payments ?? [],
    // Default: the list's order is the rows' age (oldest first), as the server lists them.
    loadConnectorRows: async () => o.rows ?? (o.connectors ?? []).map((c, i) => ({ id: c.id, createdAt: new Date(NOW.getTime() - (100 - i) * DAY) })),
    loadPricing: async () => (o.pricing === undefined ? pricingOf() : o.pricing),
    loadConnectorLimits: async () => (o.limits === undefined ? defaultConnectorLimits() : o.limits),
    loadUsage: async () => (o.usage === undefined ? USAGE : o.usage),
    supportEmail: o.supportEmail === undefined ? null : o.supportEmail,
    supportUrl: o.supportUrl === undefined ? null : o.supportUrl,
    ...(o.extraOrderable === null ? {} : { extraOrderable: o.extraOrderable ?? true }),
    ...(o.trialTerms ? { trialTerms: o.trialTerms } : {}),
    now: () => NOW,
  };
}

const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(
    h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(ToastProvider, null, node))),
  );
// The page with the account TABS (the shell OFF): this test checks the page and its tab bar; the shell-ON page
// (no tabs, the rail marks the current item) is covered by vox-app-shell-pages / suite 95.
const page = async (locale: VoxLocale, d: VoxBillingDeps) => wrap(locale, await renderBillingPage(locale, d, false));

async function thrown(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
    return "";
  } catch (e) {
    return String((e as { digest?: string })?.digest ?? e);
  }
}

/** An <a> to `href` marked as the current page, whatever the attribute order. */
const current = (href: string) => new RegExp(`<a[^>]*(?:href="${href}"[^>]*aria-current="page"|aria-current="page"[^>]*href="${href}")`);

/** Every money amount on the page (€ or ₪), normalised. */
function amounts(t: string): string[] {
  return [...t.matchAll(/(?:€\s?\d{1,3}(?:[ .,]\d{3})*(?:[.,]\d{1,2})?|\b\d{1,3}(?:[ .,]\d{3})*(?:[.,]\d{1,2})?\s?(?:€|₪|ILS))/g)].map((m) => norm(m[0]).trim());
}

async function main() {
  setRequestHeaders({ [SITE_HEADER]: "vox" });

  // ── 1. Auth ─────────────────────────────────────────────────────────────
  for (const l of VOX_LOCALES) {
    assert.match(await thrown(() => renderBillingPage(l, deps({ userId: null }))), new RegExp(`^NEXT_REDIRECT;[a-z]+;/${l}/connexion;30[37];`), `${l}: no session → sign-in`);
    assert.match(await thrown(() => renderBillingPage(l, deps({ account: null }))), new RegExp(`/${l}/connexion`), `${l}: no account row → sign-in`);
  }
  setRequestHeaders({ [SITE_HEADER]: "reception" });
  assert.match(await thrown(() => renderBillingPage("fr", deps())), /NEXT_HTTP_ERROR_FALLBACK;404/, "reception site → 404");
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  assert.equal(voxHref("fr", "billing"), "/fr/compte/facturation");
  console.log("  ✓ auth: no session → /connexion, off-site → 404");

  for (const l of VOX_LOCALES) {
    const V = VOX_MESSAGES[l].Vox;
    const B = V.account.billing;
    const money = (v: number) => norm(formatVoxMoney(v, l));
    const d = pricingOf();

    const paid = await page(l, deps({ payments: PAYMENTS }));
    const trial = await page(l, deps({ account: TRIAL, seconds: 1800, connectors: [conn()] }));
    const empty = await page(l, deps({ connectors: [] }));
    const all = [paid, trial, empty];

    // ── 2. No pay control anywhere ───────────────────────────────────────────
    for (const html of all) {
      assert.doesNotMatch(html, /<button|<form|<input|<select|<textarea/i, `${l}: no control on the billing page`);
      assert.doesNotMatch(html, /href="[^"]*(?:\/api\/|hyp|checkout|payment|paiement|orders|commande|pay\b)[^"]*"/i, `${l}: no link to a payment route`);
      assert.doesNotMatch(html, /mailto:|wa\.me|whatsapp/i, `${l}: no mailto (VOX_SUPPORT_EMAIL null) and no WhatsApp`);
      assert.doesNotMatch(html, /action=/i, `${l}: no form action`);
    }

    // ── 6. The activation line: payment opens soon; a link only with an address ──
    const today = l === "fr" ? "Le paiement en ligne ouvre bientôt." : "Online payment opens soon.";
    assert.equal(V.activate.text, today, `${l}: the activation sentence, word for word`);
    const checkoutClosed = JSON.parse(readFileSync(path.join(ROOT, `messages/${l}.json`), "utf8")).DashboardBilling.checkoutClosed;
    // The billing page no longer reuses checkoutClosed (it says "write to us" with no address to write to).
    assert.ok(!text(trial).includes(checkoutClosed), `${l}: no checkoutClosed sentence on the billing page`);
    const act = (html: string) => html.slice(html.indexOf("data-activate"), html.indexOf("data-payments="));
    for (const html of [trial]) {
      assert.ok(text(html).includes(today), `${l}: the activation line is on the trial page`);
      assert.doesNotMatch(text(act(html)), /[ée]crivez|write to us/i, `${l}: no "écrivez-nous" while no address is set`);
      assert.doesNotMatch(act(html), /<a |mailto:|data-support/, `${l}: no link while no address is set`);
    }
    const withMail = await page(l, deps({ account: TRIAL, supportEmail: "help@example.test" }));
    const mailto = `mailto:help@example.test?subject=${encodeURIComponent(V.activate.greeting)}`;
    assert.ok(act(withMail).includes(`href="${mailto.replace(/'/g, "&#x27;")}"`), `${l}: an address set → the contact link`);
    assert.ok(text(act(withMail)).includes(`${today} ${V.activate.ask} ${V.activate.write}`), `${l}: an address set → « ${today} ${V.activate.ask} ${V.activate.write} »`);
    // The default address is the VOX_SUPPORT_EMAIL env of deps.env (lib/vox-support-email.ts): no injected
    // supportEmail → unset / invalid renders exactly as null, set → the same mailto.
    {
      const fromEnv = (env: Record<string, string | undefined>) => page(l, { ...deps({ account: TRIAL, env: { ...PROD, ...env } }), supportEmail: undefined });
      const unset = await fromEnv({});
      assert.equal(unset, await page(l, deps({ account: TRIAL })), `${l}: env unset → exactly the null render`);
      assert.doesNotMatch(act(unset), /<a |mailto:|data-support|[ée]crivez|write to us/i, `${l}: env unset → the sentence alone`);
      for (const bad of ["", "  ", "support", "Support <support@example.com>", "mailto:support@example.com", "support@example.com, other@example.com"]) {
        assert.equal(await fromEnv({ VOX_SUPPORT_EMAIL: bad }), unset, `${l}: env ${JSON.stringify(bad)} → exactly the unset render`);
      }
      const set = await fromEnv({ VOX_SUPPORT_EMAIL: " support@example.com " });
      const envMailto = `mailto:support@example.com?subject=${encodeURIComponent(V.activate.greeting)}`;
      assert.ok(act(set).includes(`href="${envMailto.replace(/'/g, "&#x27;")}"`), `${l}: env set → the contact link`);
    }
    // VP 07/12: the WhatsApp number (mock), alone and with the address; read from deps.env by default.
    {
      const WA = "15550000000";
      const waHref = `https://wa.me/${WA}?text=${encodeURIComponent(V.activate.waGreeting)}`.replace(/'/g, "&#x27;");
      const waOnly = await page(l, deps({ account: TRIAL, supportUrl: supportWhatsappUrl("vox", l, { SUPPORT_WHATSAPP: WA }) }));
      assert.ok(act(waOnly).includes(`href="${waHref}"`), `${l}: a number set → the WhatsApp link`);
      assert.ok(!act(waOnly).includes("mailto:"), `${l}: WhatsApp only → no mailto`);
      assert.ok(text(act(waOnly)).includes(`${today} ${V.activate.ask} ${V.activate.whatsapp}`), `${l}: « ${today} ${V.activate.ask} ${V.activate.whatsapp} »`);
      const both = await page(l, deps({ account: TRIAL, supportUrl: supportWhatsappUrl("vox", l, { SUPPORT_WHATSAPP: WA }), supportEmail: "help@example.test" }));
      assert.ok(act(both).includes(`href="${waHref}"`) && act(both).includes("mailto:help@example.test"), `${l}: both links`);
      assert.ok(text(act(both)).includes(`${today} ${V.activate.ask} ${V.activate.whatsapp} · ${V.activate.email}`), `${l}: both → « ${V.activate.whatsapp} · ${V.activate.email} »`);
      assert.doesNotMatch(both, /aitamara/i, `${l}: never aitamara`);
      const fromEnv = (env: Record<string, string | undefined>) => page(l, { ...deps({ account: TRIAL, env: { ...PROD, ...env } }), supportUrl: undefined });
      const unset = await fromEnv({});
      assert.equal(unset, await page(l, deps({ account: TRIAL })), `${l}: SUPPORT_WHATSAPP unset → exactly the null render`);
      for (const bad of ["", "abc", "155500", "+1 555 000 0000"]) assert.equal(await fromEnv({ SUPPORT_WHATSAPP: bad }), unset, `${l}: SUPPORT_WHATSAPP ${JSON.stringify(bad)} → the unset render`);
      assert.ok(act(await fromEnv({ SUPPORT_WHATSAPP: ` +${WA} ` })).includes(`href="${waHref}"`), `${l}: SUPPORT_WHATSAPP set → the WhatsApp link`);
    }
    for (const html of [paid, empty]) assert.ok(!text(html).includes(today) && !html.includes("data-activate"), `${l}: an ACTIVE account sees no activation line`);
    const activation: [VoxBillingAccount, boolean][] = [
      [TRIAL, true],
      [{ ...TRIAL, trialEndsAt: new Date(NOW.getTime() - DAY).toISOString() }, true],
      [{ ...TRIAL, subscriptionStatus: "trial_paused" }, true],
      [{ ...PAID, subscriptionStatus: "expired" }, true],
      [PAID, false],
      [{ ...PAID, paidUntil: null }, false],
      [{ ...PAID, subscriptionStatus: "weird" }, false],
    ];
    for (const [account, shows] of activation) {
      const tx = text(await page(l, deps({ account })));
      assert.equal(tx.includes(today), shows, `${l}: ${account.subscriptionStatus}${account.trialEndsAt && account.trialEndsAt < NOW.toISOString() ? " (ended)" : ""} → activation line ${shows ? "shown" : "hidden"}`);
    }

    // ── 3. Amounts from the catalogue, monthly only, none invented ───────────
    const tp = text(paid);
    assert.ok(tp.includes(money(d.base)) && tp.includes(money(d.extra)), `${l}: base and extra prices shown`);
    const total3 = d.base + 2 * d.extra;
    assert.ok(tp.includes(`${B.agents.total} ${money(total3)}`), `${l}: total for 3 agents = base + 2 × extra`);
    // Today an extra agent cannot be bought (extraAgentOrderable, the public pages' condition), whatever PRODUCT_ORDERS says:
    // an existing agent says « Sans supplément pour le moment », no tag, no total; the offer's own row keeps price + tag.
    for (const env of [PROD, { ...PROD, PRODUCT_ORDERS: "on" }]) {
      const now3 = await page(l, deps({ extraOrderable: null, env }));
      const prices = now3.slice(now3.indexOf('data-agent-prices="list"'), now3.indexOf("data-payments="));
      assert.equal(text(prices).split(B.agents.noExtraYet).length - 1, 2, `${l}: the two extra agents: no extra charge for now`);
      assert.ok(!prices.includes("data-vx-soon"), `${l}: no « Bientôt » under an existing agent`);
      assert.ok(!text(prices).includes(B.agents.total) && !text(prices).includes(money(d.extra)), `${l}: no total, no price against an existing agent`);
      const offer = now3.slice(now3.indexOf('data-pricing="catalogue"'), now3.indexOf("data-usage="));
      assert.ok(text(offer).includes(money(d.extra)) && offer.includes("data-vx-soon"), `${l}: the offer's extra agent: its price, tagged`);
      assert.ok(text(await page(l, deps({ extraOrderable: null, env, connectors: [conn()] }))).includes(`${B.agents.total} ${money(d.base)}`), `${l}: one agent: the total is what is due, it stays`);
    }
    assert.ok(!paid.includes("data-vx-soon") && !text(paid).includes(B.agents.noExtraYet), `${l}: once it can be bought: its price, no tag`);
    const annual = defaultProductCatalogue().connect.EUR.annual;
    if (annual != null) assert.ok(!tp.includes(money(annual)), `${l}: no yearly amount`);
    const allowed = new Set([d.base, d.extra, total3, ...PAYMENTS.map((i) => i.amount)].map(money));
    for (const a of amounts(tp)) assert.ok(allowed.has(a), `${l}: amount ${a} comes from the catalogue or a stored paid order`);
    // Mutation: change the catalogue row → the page follows; the defaults vanish.
    const cat = defaultProductCatalogue();
    cat.connect.EUR.monthly = 57;
    cat.connect.EUR.minutes = 321;
    const mutated = pricingOf(cat);
    const mp = text(await page(l, deps({ pricing: mutated })));
    assert.ok(mp.includes(money(57)) && mp.includes(money(57 + 2 * mutated.extra)), `${l}: a new base price shows, and the total follows`);
    assert.ok(mp.includes("321"), `${l}: the included minutes follow the row`);
    assert.ok(!mp.includes(money(d.base)), `${l}: the old base price is gone`);
    const extra23 = text(await page(l, deps({ pricing: { ...d, extra: 23 } })));
    assert.ok(extra23.includes(money(23)) && !extra23.includes(money(d.extra)), `${l}: the extra price follows its source`);
    // A failed catalogue read: the placeholder, no amount.
    const none = text(await page(l, deps({ pricing: null })));
    assert.ok(none.includes(V.pricing.unavailable), `${l}: pricing unavailable line`);
    assert.deepEqual(amounts(none), [], `${l}: no amount when the catalogue read failed`);

    // ── 4. Trial vs paid ─────────────────────────────────────────────────────
    const tt = text(trial);
    assert.match(trial, /data-plan="trial"/);
    const minutesLeft = Math.floor((TRIAL_SECONDS_LIMIT - 1800) / 60);
    const left = l === "fr" ? `Il vous reste 5 jours et ${minutesLeft} minutes d'appel.` : `You have 5 days and ${minutesLeft} call minutes left.`;
    assert.ok(tt.includes(left), `${l}: trial days and minutes left (${left})`);
    assert.ok(tt.includes(B.plan.trial) && tt.includes(B.agents.includedTrial), `${l}: trial words`);
    assert.match(paid, /data-plan="active"/);
    assert.ok(tp.includes(B.plan.active) && tp.includes(l === "fr" ? "2 janvier 2027" : "2 January 2027"), `${l}: active until paidUntil`);
    assert.ok(!tp.includes(B.agents.includedTrial), `${l}: no trial wording when paid`);
    const states: [VoxBillingAccount, string][] = [
      [{ ...TRIAL, trialEndsAt: new Date(NOW.getTime() - DAY).toISOString() }, "trial_over"],
      [{ ...TRIAL, subscriptionStatus: "trial_paused" }, "trial_over"],
      [{ ...PAID, subscriptionStatus: "expired" }, "expired"],
      [{ ...PAID, subscriptionStatus: "past_due_someday" }, "check"],
      [{ ...PAID, paidUntil: null }, "active"],
    ];
    for (const [account, kind] of states) {
      const html = await page(l, deps({ account }));
      assert.match(html, new RegExp(`data-plan="${kind}"`), `${l}: ${account.subscriptionStatus} → ${kind}`);
    }
    assert.ok(text(await page(l, deps({ account: { ...PAID, subscriptionStatus: "weird" } }))).includes(B.plan.check), `${l}: unknown status → "${B.plan.check}"`);
    // Minutes used up → the trial is over (lib/trial.ts trialExhaustionCause).
    assert.match(await page(l, deps({ account: TRIAL, seconds: TRIAL_SECONDS_LIMIT })), /data-plan="trial_over"/);

    // ── 5. Zero / many agents ────────────────────────────────────────────────
    const te = text(empty);
    assert.match(empty, /data-agent-prices="empty"/);
    assert.ok(te.includes(B.agents.emptyTitle) && empty.includes(`href="${voxHref(l, "agents")}"`), `${l}: zero agents → empty state with a link to the agents`);
    assert.ok(!te.includes(B.agents.total), `${l}: no total with zero agents`);
    const rows = tp.slice(tp.indexOf(B.agents.head.value));
    assert.ok(rows.includes(`agent-commandes ${B.agents.included}`), `${l}: first agent included`);
    assert.ok(rows.includes(`devis-atelier ${money(d.extra)}`) && rows.includes(`faq-n8n ${money(d.extra)}`), `${l}: the others at the extra price`);
    // Trial (VP, day-one F3): included in the trial, no total, nothing reads as due.
    assert.ok(tt.includes(`agent-commandes ${B.agents.includedTrial}`) && !tt.includes(B.agents.total) && !tt.includes(B.agents.included), `${l}: trial → « ${B.agents.includedTrial} », no total`);

    // ── 7. Overage per V2's rule ─────────────────────────────────────────────
    const counted =
      l === "fr"
        ? "Au-delà des minutes incluses, vos agents restent joignables ; les minutes supplémentaires sont comptées et affichées ici."
        : "Beyond the included minutes, your agents stay reachable; the extra minutes are counted and shown here.";
    assert.equal(B.usage.counted, counted, `${l}: the overage sentence, word for word`);
    assert.match(paid, /data-overage="counted"/);
    assert.ok(tp.includes(counted) && !tp.includes(money(d.overagePerMin)), `${l}: orders closed → counted and shown here, no per-minute amount`);
    assert.ok(!tp.includes(V.pricing.overageClosed), `${l}: the old "we contact you" sentence is gone from the billing page`);
    const on = text(await page(l, deps({ env: { ...PROD, PRODUCT_ORDERS: "on" } })));
    assert.ok(on.includes(norm(V.pricing.overage.replace("{price}", formatVoxMoney(d.overagePerMin, l)))), `${l}: orders on → per-minute price, billed next period`);
    const admin = text(await page(l, deps({ env: { ...PROD, PRODUCT_ORDERS: "admin" } })));
    assert.ok(admin.includes(counted), `${l}: PRODUCT_ORDERS=admin counts as off (V2's boolean)`);
    // The period's usage: the server's usageByProduct connect entry, no figure of our own.
    const usagePart = (html: string) => text(html.slice(html.indexOf("data-usage="), html.indexOf("data-agent-prices=")));
    const u37 = await page(l, deps({ usage: usageOf(537, 500, 37) }));
    assert.match(u37, /data-overage-minutes="37"/, `${l}: 37 overage minutes from usageByProduct`);
    const x37 = usagePart(u37);
    const extra = (k: number) => (l === "fr" ? `${k} minute${k > 1 ? "s" : ""} supplémentaire${k > 1 ? "s" : ""}` : `${k} extra minute${k === 1 ? "" : "s"}`);
    assert.ok(x37.includes(`${B.usage.overage} ${extra(37)}`), `${l}: « ${extra(37)} » on the page`);
    assert.ok(x37.includes(`${B.usage.used} 537 minutes`) && x37.includes(`${B.usage.included} 500 minutes`), `${l}: used and included from usageByProduct`);
    // Mutation: the server's figures change → the page follows.
    const u41 = usagePart(await page(l, deps({ usage: usageOf(641, 600, 41) })));
    assert.ok(u41.includes(extra(41)) && !u41.includes(extra(37)) && u41.includes("641") && u41.includes("600"), `${l}: mutated usage → the page follows`);
    // 0 overage: still shown.
    const u0 = usagePart(paid);
    assert.ok(u0.includes(`${B.usage.overage} ${extra(0)}`), `${l}: 0 overage still shown (« ${extra(0)} »)`);
    if (l === "fr") assert.ok(u0.includes("0 minute supplémentaire"), "fr: « 0 minute supplémentaire »");
    // No usage from the server → no figure, and the sentence does not claim "shown here".
    const nu = await page(l, deps({ usage: null }));
    assert.match(nu, /data-usage="none"/);
    assert.ok(text(nu).includes(B.usage.unavailable) && !text(nu).includes(counted) && !nu.includes("data-overage-minutes"), `${l}: no usage → unavailable, no "shown here"`);
    // Only the connect entry counts (a reception entry is another product's usage).
    const recep: UsageByProduct = { kind: "products", currency: "EUR", entries: [{ entry: "reception", owned: true, products: ["reception"], usedSeconds: 60, usedMinutes: 1, includedMinutes: 1, overageMinutes: 99, overageRate: 0.2, overageAmount: 19.8 }] };
    assert.match(await page(l, deps({ usage: recep })), /data-usage="none"/, `${l}: no connect entry → no figure`);
    // During the sign-up trial: no usage panel and no overage sentence (the gate stops calls at the cap).
    assert.ok(!trial.includes("data-usage=") && !text(trial).includes(counted), `${l}: trial → no usage panel, no overage sentence`);
    // In its place: where the trial stops, from lib/trial.ts (TRIAL_MINUTES_INCLUDED, TRIAL_DURATION_MS).
    const stops = (n: number, dd: number) => (l === "fr" ? `L'essai s'arrête à ${n} minutes ou au bout de ${dd} jours.` : `The trial stops at ${n} minutes or after ${dd} days.`);
    const trialDays = Math.round(TRIAL_DURATION_MS / DAY);
    assert.deepEqual(voxTrialTerms(), { minutes: TRIAL_MINUTES_INCLUDED, days: trialDays }, "the default terms are lib/trial.ts's");
    assert.match(trial, /data-trial-stops/);
    assert.ok(text(trial).includes(stops(TRIAL_MINUTES_INCLUDED, trialDays)), `${l}: « ${stops(TRIAL_MINUTES_INCLUDED, trialDays)} »`);
    // Other values through the seam → the sentence follows.
    const other = text(await page(l, deps({ account: TRIAL, trialTerms: { minutes: 45, days: 9 } })));
    assert.ok(other.includes(stops(45, 9)) && !other.includes(stops(TRIAL_MINUTES_INCLUDED, trialDays)), `${l}: mutated terms → « ${stops(45, 9)} »`);
    // Same condition as the hidden usage panel: a paused trial shows it, a paid / expired / admin account does not.
    assert.match(await page(l, deps({ account: { ...TRIAL, subscriptionStatus: "trial_paused" } })), /data-trial-stops/);
    for (const account of [PAID, { ...PAID, subscriptionStatus: "expired" }, { ...TRIAL, role: "admin" }]) {
      const html = await page(l, deps({ account }));
      assert.ok(!html.includes("data-trial-stops") && html.includes("data-usage="), `${l}: ${account.subscriptionStatus}/${account.role} → usage, no trial stops`);
    }

    // ── 8. Payments ──────────────────────────────────────────────────────────
    assert.match(paid, /data-payments="list"/);
    for (const i of PAYMENTS) assert.ok(tp.includes(money(i.amount)), `${l}: stored paid order ${i.amount} listed`);
    for (const html of [trial, empty]) {
      assert.match(html, /data-payments="empty"/);
      assert.ok(text(html).includes(B.payments.empty), `${l}: no payments → "${B.payments.empty}"`);
      assert.ok(text(html).includes(B.payments.title) && !/factur|invoice/i.test(text(html.slice(html.indexOf("data-payments=")))), `${l}: "${B.payments.title}", never "invoice" (no invoice document exists)`);
    }
    const ils = text(await page(l, deps({ payments: [{ ...PAYMENTS[0], amount: 199, currency: "ILS" }] })));
    assert.ok(ils.includes("199") && /₪|ILS/.test(ils), `${l}: an order keeps its own stored currency`);

    // ── 9. The account tabs ──────────────────────────────────────────────────
    assert.match(paid, current(voxHref(l, "billing")), `${l}: Facturation is the current tab`);
    const agents = wrap(l, await renderAgentsPage(l, deps(), false)); // the tab bar (shell OFF)
    assert.match(agents, current(voxHref(l, "agents")), `${l}: Mes agents is the current tab on the list`);
    assert.ok(agents.includes(`href="${voxHref(l, "billing")}"`), `${l}: the list links to Facturation`);
  }
  console.log("  ✓ pages: no pay control, catalogue amounts only (mutated), trial/paid states, 0/1/3 agents, activation line (no link / link), overage sentence + usage (37, mutated, 0, none), payments, tabs");

  // ── 12. The agent limit that APPLIES (maxConnectors over the catalogue) ──
  for (const l of VOX_LOCALES) {
    const B = VOX_MESSAGES[l].Vox.account.billing;
    const limitShown = async (account: VoxBillingAccount, limits?: ConnectorLimits | null) => {
      const html = text(await page(l, deps({ account, limits })));
      const m = html.match(new RegExp(`${B.included.max} (\\d+)`));
      return m ? Number(m[1]) : null;
    };
    const cases: [string, VoxBillingAccount, number, number][] = [
      // [name, account, limit with the defaults {2, 5} (Jonathan 16/12: the trial has 2 agents), limit with the row {trial: 3, paid: 7}]
      ["trialing", TRIAL, 2, 3],
      ["paused trial", { ...TRIAL, subscriptionStatus: "trial_paused" }, 2, 3],
      ["active", PAID, 5, 7],
      ["expired", { ...PAID, subscriptionStatus: "expired" }, 5, 7],
      ["admin in trial", { ...TRIAL, role: "admin" }, 5, 7],
    ];
    const mutatedRow: ConnectorLimits = { trial: 3, paid: 7 };
    for (const [name, account, byDefault, byRow] of cases) {
      const who = { subscriptionStatus: account.subscriptionStatus, role: account.role, site: account.site };
      assert.equal(byDefault, maxConnectors(who, defaultConnectorLimits()), `${name}: the expectation is the server's own maxConnectors`);
      assert.equal(await limitShown(account), byDefault, `${l}: ${name} → ${byDefault} (default catalogue)`);
      assert.equal(await limitShown(account, mutatedRow), byRow, `${l}: ${name} → ${byRow} (mutated catalogue row)`);
    }
    // The site rule reaches the decision: a leads account has no account trial (lib/trial.ts) → the paid cap.
    const leads = { ...TRIAL, site: "leads" };
    assert.equal(await limitShown(leads), maxConnectors({ subscriptionStatus: "trialing", role: "user", site: "leads" }, defaultConnectorLimits()), `${l}: the site reaches maxConnectors`);
    // The trial's figure is the LIMIT, never a literal: the default reads 2, a stored { trial: 1 } row reads 1 (an old literal 1, or a literal 2, is caught by one of them).
    assert.equal(await limitShown(TRIAL), 2, `${l}: a trial reads 2 agents from the default limits`);
    assert.equal(await limitShown(TRIAL, { trial: 1, paid: 5 }), 1, `${l}: a stored trial limit of 1 reads 1`);
    // A failed catalogue read → no limit row (never a default figure).
    assert.equal(await limitShown(PAID, null), null, `${l}: no limits → no row`);
    // Mutant: the paid cap for everyone (what pricing.maxAgents shows) → a trial reads 5, not 2: caught above.
    assert.equal(await limitShown(TRIAL, { trial: 5, paid: 5 }), 5);
    assert.notEqual(pricingOf().maxAgents, 1, "mutant: the paid cap (pricing.maxAgents) is not the trial cap");
    assert.doesNotMatch(readFileSync(path.join(ROOT, "app/vox-site/[locale]/compte/billing-render.tsx"), "utf8"), /maxAgents/, "the billing page never shows the hard-coded paid cap");
  }
  console.log("  ✓ agent limit: maxConnectors (trialing 2, paused 2, active 5, expired 5, admin paid, site), catalogue-mutated, hard-coded-paid mutant caught");

  // ── 13. Two minute facts: the trial cap vs the plan's included minutes ───
  for (const l of VOX_LOCALES) {
    const B = VOX_MESSAGES[l].Vox.account.billing;
    const cat = defaultProductCatalogue();
    cat.connect.EUR.minutes = TRIAL_MINUTES_INCLUDED + 137;
    const html = text(await page(l, deps({ account: TRIAL, seconds: 0, pricing: pricingOf(cat) })));
    const trialLine = l === "fr" ? `et ${TRIAL_MINUTES_INCLUDED} minutes d'appel` : `${TRIAL_MINUTES_INCLUDED} call minutes left`;
    assert.ok(html.includes(trialLine), `${l}: the trial line reads TRIAL_MINUTES_INCLUDED (${TRIAL_MINUTES_INCLUDED})`);
    assert.ok(!html.includes(l === "fr" ? `et ${TRIAL_MINUTES_INCLUDED + 137} minutes d'appel` : `${TRIAL_MINUTES_INCLUDED + 137} call minutes left`), `${l}: the trial line never reads the catalogue`);
    const planRow = `${B.included.minutesPlan} ${TRIAL_MINUTES_INCLUDED + 137}`;
    assert.ok(html.includes(planRow), `${l}: in trial, « ${planRow} … » = the catalogue's plan minutes, labelled as the plan's`);
    const paidHtml = text(await page(l, deps({ pricing: pricingOf(cat) })));
    assert.ok(paidHtml.includes(`${VOX_MESSAGES[l].Vox.pricing.minutes} ${TRIAL_MINUTES_INCLUDED + 137}`) && !paidHtml.includes(B.included.minutesPlan), `${l}: paid → the plain label`);
  }
  console.log("  ✓ minutes: trial line = TRIAL_MINUTES_INCLUDED, « Ce qui est inclus » = catalogue minutes (labelled as the plan's in trial)");

  // ── 14. The 4-tab menu: 2 columns under 28rem ────────────────────────────
  const css = readFileSync(path.join(ROOT, "app/vox-site/vox.css"), "utf8");
  const narrowAccnav = (s: string) =>
    [...s.matchAll(/@media \(max-width: 27\.999rem\) \{([\s\S]*?)\n  \}/g)].some((m) => /\.vx-accnav ul \{[^}]*display: grid;[^}]*grid-template-columns: 1fr 1fr;/.test(m[1]));
  assert.ok(narrowAccnav(css), "vox.css: .vx-accnav ul is a 2-column grid under 28rem");
  assert.ok(!narrowAccnav(css.replace("grid-template-columns: 1fr 1fr;", "grid-template-columns: 1fr 1fr 1fr 1fr;")), "mutant: 4 columns is caught");
  assert.ok(!narrowAccnav(css.replace("@media (max-width: 27.999rem) {\n    .vx-accnav ul", "@media (max-width: 47.999rem) {\n    .vx-accnav ul")), "mutant: another breakpoint is caught");
  console.log("  ✓ account menu: 2×2 grid under 28rem (mutants caught)");

  // VP fact-check (#532): nobody contacts the customer past the included minutes; the
  // PUBLIC pricing page says what is true (counted, shown in the account), never a contact.
  for (const l of ["fr", "en"] as const) {
    const pr = (VOX_MESSAGES[l].Vox as unknown as { pricing: { overageClosed: string } }).pricing.overageClosed;
    assert.equal(
      pr,
      l === "fr"
        ? "Au-delà des minutes incluses, vos agents restent joignables ; les minutes supplémentaires sont comptées et affichées dans votre espace."
        : "Beyond the included minutes, your agents stay reachable; the extra minutes are counted and shown in your account.",
      `${l}: the public overage sentence, word for word`,
    );
    assert.doesNotMatch(pr, /contact/i, `${l}: no promise to contact the customer`);
  }
  // ── 11. The included agent = the delete lock's first connector ───────────
  // The ORDER is the database's (ORDER BY created_at, id, microsecond
  // timestamps): firstConnectorId takes rows in that order and returns the
  // first LIVE one. It never re-sorts (a JS Date keeps milliseconds: two rows
  // in the same millisecond tie in JS but not in Postgres; that drift made the
  // connectors-write DB test flaky). Rows below are in SQL order.
  const ROWS: FirstConnectorRow[] = [
    { id: "0aaaaaaa-0000-4000-8000-000000000001", deletedAt: new Date("2026-11-01T00:00:00.000Z") }, // oldest, deleted
    { id: "f0000000-0000-4000-8000-000000000002" }, // first LIVE row in SQL order (a later id: order is not re-derived)
    { id: "a0000000-0000-4000-8000-000000000003" },
    { id: "b0000000-0000-4000-8000-000000000004" },
  ];
  assert.equal(firstConnectorId(ROWS), "f0000000-0000-4000-8000-000000000002", "the first live row in the given (SQL) order");
  assert.equal(firstConnectorId(ROWS.slice(2)), "a0000000-0000-4000-8000-000000000003");
  // The billing page, fed the SAME rows and a shuffled list of the live agents: its included agent is that row.
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const shuffle = <X,>(xs: X[]) => xs.map((x) => [rand(), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
  for (let k = 0; k < 20; k++) {
    const lockPick = firstConnectorId(ROWS)!;
    const cards = shuffle(ROWS.filter((r) => r.deletedAt == null).map((r) => conn({ id: r.id, name: `agent-${r.id.slice(0, 2)}` })));
    const html = text(await page("fr", deps({ connectors: cards, rows: ROWS })));
    const included = VOX_MESSAGES.fr.Vox.account.billing.agents.included;
    assert.ok(html.includes(`agent-${lockPick.slice(0, 2)} ${included}`), `shuffle ${k}: the page's included agent is the lock's first (${lockPick})`);
    assert.equal(html.split(included).length - 1, 1, `shuffle ${k}: exactly one included agent`);
  }
  // Mutant: a helper that re-sorts by id would pick a0… here, not f0…
  const resorting = (rows: readonly FirstConnectorRow[]) => [...rows].filter((r) => r.deletedAt == null).sort((a, b) => (a.id < b.id ? -1 : 1))[0]?.id ?? null;
  assert.notEqual(resorting(ROWS), firstConnectorId(ROWS), "mutant: re-sorting in JS disagrees with the SQL order");
  assert.equal(firstConnectorId([]), null);
  assert.equal(firstConnectorId([ROWS[0]]), null, "only a deleted row → none");
  // The lock and the page call the ONE helper; no localeCompare in it.
  const src = (p: string) => readFileSync(path.join(ROOT, p), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  assert.match(src("lib/connectors/write.ts"), /firstConnectorId\(rows\) === id/, "the delete lock picks with firstConnectorId");
  assert.match(src("lib/connectors/write.ts"), /connectorDeletable\(\{ derived: false, index: first \? 0 : /, "the 409 first_connector_active decision reads that pick");
  assert.match(src("app/vox-site/[locale]/compte/billing-source.ts"), /firstConnectorId\(rows\)/, "the billing page picks with firstConnectorId");
  assert.doesNotMatch(src("lib/connectors/first-connector.ts"), /\.sort\(|getTime|localeCompare/, "the helper never re-orders: the database's order is the truth");
  // Both callers read in the lock's SQL order.
  assert.match(src("lib/connectors/write.ts"), /\.where\(live\(a\.userId\)\)\s*\.orderBy\(connectors\.createdAt, connectors\.id\);\s*const index = rows\.findIndex/, "the lock reads ORDER BY created_at, id");
  assert.match(src("app/vox-site/[locale]/compte/billing-source.ts"), /loadConnectorRows:[\s\S]*?\.orderBy\(connectors\.createdAt, connectors\.id\)/, "the billing page reads ORDER BY created_at, id");
  // No connector row (the derived legacy card only) → the first card is the included one.
  const legacy = text(await page("fr", deps({ connectors: [conn({ id: "legacy", derived: true, name: "" })], rows: [] })));
  assert.ok(legacy.includes(`${VOX_MESSAGES.fr.Vox.account.agents.defaultName} ${VOX_MESSAGES.fr.Vox.account.billing.agents.included}`), "legacy card only → included");
  console.log("  ✓ included agent = the lock's first connector (the SQL order, soft-deleted skipped, never re-sorted)");

  // ── Pure view ─────────────────────────────────────────────────────────────
  const d = pricingOf();
  assert.deepEqual(voxAgentPrices([], d, null), { rows: [], total: null });
  const five = Array.from({ length: 5 }, (_, i) => ({ id: String(i), name: `a${i}` }) as never);
  const many = voxAgentPrices(five, d, null);
  assert.deepEqual(many.rows.map((r) => r.monthly), [0, d.extra, d.extra, d.extra, d.extra]);
  assert.deepEqual(voxAgentPrices(five, d, "3").rows.map((r) => r.included), [false, false, false, true, false], "the included one is the server's first, wherever it sits");
  assert.equal(many.total, d.base + 4 * d.extra);
  assert.deepEqual(voxPlanState(TRIAL, 0, NOW), { kind: "trial", daysLeft: 5, minutesLeft: TRIAL_SECONDS_LIMIT / 60, endsAt: TRIAL.trialEndsAt });
  assert.equal((voxPlanState(TRIAL, TRIAL_SECONDS_LIMIT - 59, NOW) as { minutesLeft: number }).minutesLeft, 0, "less than a minute left reads 0");
  assert.equal(voxPlanState({ ...TRIAL, role: "admin" }, TRIAL_SECONDS_LIMIT * 2, NOW).kind, "trial", "admins never run out (the gate's rule)");
  console.log("  ✓ view: agent prices and plan state");

  // ── numberReleasedAtPause (VP 04/12): paused AND the loader says so; else false; fail-open ──
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  const PAUSED: VoxBillingAccount = { ...TRIAL, subscriptionStatus: "trial_paused", trialEndsAt: new Date(NOW.getTime() - DAY).toISOString() };
  const released = (account: VoxBillingAccount, loader?: VoxBillingDeps["loadNumberReleasedAtPause"]) =>
    loadVoxBilling("fr", { ...deps({ account }), ...(loader ? { loadNumberReleasedAtPause: loader } : {}) }).then((d) => d.numberReleasedAtPause);
  let asked = 0;
  const yes = async () => (asked++, true);
  assert.equal(await released(PAUSED, yes), true, "paused + released → true");
  assert.equal(await released(PAUSED, async () => false), false, "paused, no number released → false");
  assert.equal(await released(PAID, yes), false, "an active account → false");
  assert.equal(await released(TRIAL, yes), false, "a running trial → false");
  assert.equal(asked, 1, "the loader is asked only for a paused account");
  assert.equal(await released(PAUSED, async () => Promise.reject(new Error("mock read error"))), false, "a read error → false (fail-open)");
  assert.equal(await released(PAUSED), false, "no loader → false");
  // ONE read per billing page: the shared account data carries the page's own value.
  // B1: what the page may offer (orderOffer), from the account row and the switches.
  {
    const ORDERS = { ...PROD, PRODUCT_ORDERS: "on", CLIENT_AGENT: "all" };
    const FREE = { ...PAID, paidUntil: "2099-12-31T00:00:00.000Z" };
    const offer = async (account: VoxBillingAccount, env: Record<string, string | undefined>) => (await loadVoxBilling("fr", deps({ account, env }))).orderOffer;
    assert.deepEqual([await offer(PAID, PROD), await offer(FREE, PROD)], ["closed", "closed"], "prod's switches: nothing can be ordered");
    assert.deepEqual([await offer(PAID, ORDERS), await offer(TRIAL, ORDERS), await offer(FREE, ORDERS)], ["open", "open", "free_unlimited"]);
    assert.equal(await offer(PAID, { ...ORDERS, PRODUCT_ORDERS: "admin" }), "closed", "admin counts as off, as voxOrdersOn");
  }
  const both = await loadVoxBilling("fr", { ...deps({ account: PAUSED }), loadNumberReleasedAtPause: async () => true });
  assert.deepEqual([both.numberReleasedAtPause, both.account.numberReleasedAtPause], [true, true], "the account data agrees with the page");
  console.log("  ✓ numberReleasedAtPause: paused + released only; fail-open");

  // ── What a customer whose calls are refused does next: « Écrivez-nous pour poursuivre. », once, only with a contact, only while payment is closed ──
  for (const l of VOX_LOCALES) {
    const WRITE = l === "fr" ? "Écrivez-nous pour poursuivre." : "Write to us to continue.";
    const count = async (account: VoxBillingAccount, over: Partial<VoxBillingDeps>) => (await page(l, { ...deps({ account }), supportUrl: "https://wa.me/972000000000", supportEmail: null, loadCallsPaused: async () => "trial", ...over })).split(WRITE).length - 1;
    assert.equal(await count(PAUSED, {}), 1, `${l}: trial over → the line`);
    assert.equal(await count({ ...PAID, subscriptionStatus: "expired" }, { loadCallsPaused: async () => "expired" }), 1, `${l}: expired → the line`);
    assert.equal(await count(PAUSED, { loadNumberReleasedAtPause: async () => true }), 1, `${l}: the number was released too → once`);
    assert.equal(await count(PAUSED, { supportUrl: null }), 0, `${l}: no contact → no line`);
    assert.equal(await count(PAUSED, { supportUrl: null, supportEmail: "aide@example.test" }), 1, `${l}: the e-mail alone → the line`);
    assert.equal(await count(TRIAL, { loadCallsPaused: async () => null }), 0, `${l}: calls taken → no line`);
    assert.equal(await count(PAUSED, { env: { ...PROD, PRODUCT_ORDERS: "on", CLIENT_AGENT: "all" } }), 0, `${l}: payment open → no line`);
  }
  console.log("  ✓ the plan page says what to do next while the calls are refused");

  // ── The page's notice: shown only when numberReleasedAtPause is true (FR + EN) ──
  {
    // VP 07/12: the first sentence; « Écrivez-nous pour poursuivre. » is the
    // support mailto's text, only when VOX_SUPPORT_EMAIL is set.
    const SENTENCE = {
      fr: "Le numéro de votre agent a été libéré à la fin de l'essai.",
      en: "Your agent's number was released at the end of the trial.",
    } as const;
    const WRITE = { fr: "Écrivez-nous pour poursuivre.", en: "Write to us to continue." } as const;
    const html = async (l: VoxLocale, loader?: VoxBillingDeps["loadNumberReleasedAtPause"], account: VoxBillingAccount = PAUSED) =>
      page(l, { ...deps({ account }), ...(loader ? { loadNumberReleasedAtPause: loader } : {}) });
    const noticeEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;");
    for (const l of VOX_LOCALES) {
      assert.equal(VOX_MESSAGES[l].Vox.account.billing.plan.numberReleased, SENTENCE[l], `${l}: the VP's sentence`);
      const shown = await html(l, async () => true);
      assert.ok(shown.includes(`data-number-released="true">${noticeEsc(SENTENCE[l])}</p>`), `${l}: true → the notice`);
      assert.ok(shown.indexOf("data-number-released") > shown.indexOf(`data-plan="`), `${l}: in the plan block`);
      for (const [why, loader] of [["false", async () => false], ["absent", undefined], ["read error", async () => Promise.reject(new Error("mock"))]] as const) {
        const hidden = await html(l, loader);
        assert.ok(!hidden.includes("data-number-released") && !hidden.includes(noticeEsc(SENTENCE[l])), `${l}: ${why} → nothing`);
      }
      assert.ok(!(await html(l, async () => true, PAID)).includes("data-number-released"), `${l}: an active account → nothing`);
      assert.equal(VOX_MESSAGES[l].Vox.account.billing.plan.numberReleasedWrite, WRITE[l], `${l}: the VP's second sentence`);
      assert.ok(!shown.includes(WRITE[l]) && !shown.match(/data-number-released="true">[^<]*<a/), `${l}: no contact → no « write to us »`);
      // T1: the link is the support WhatsApp (lib/support-contact.ts), never the VOX_SUPPORT_EMAIL mailto.
      const waUrl = supportWhatsappUrl("vox", l, { SUPPORT_WHATSAPP: "15550000000" })!;
      const mailOnly = await page(l, { ...deps({ account: PAUSED }), loadNumberReleasedAtPause: async () => true, supportEmail: "support@example.test" });
      assert.ok(!mailOnly.match(/data-number-released="true">[^<]*<a/), `${l}: an address alone → still no link in the notice`);
      const withWa = await page(l, { ...deps({ account: PAUSED }), loadNumberReleasedAtPause: async () => true, supportUrl: waUrl, supportEmail: "support@example.test" });
      const link = `<a class="vx-lnk" href="${noticeEsc(waUrl)}" target="_blank" rel="noopener noreferrer" data-support-wa="true">${noticeEsc(WRITE[l])}</a>`;
      assert.ok(withWa.includes(`data-number-released="true">${noticeEsc(SENTENCE[l])} ${link}</p>`), `${l}: WhatsApp set → the link « ${WRITE[l]} »`);
    }
  }
  console.log("  ✓ page: the released-number notice only when true (FR + EN)");
  // ── trialReused (ONE TRIAL PER VERIFIED E-MAIL): the account loader's flag, on billing too; fail-open ──
  // The ONE trial-state read (trialStateFor): a reused account is paused too.
  const reused = (loader?: (userId: string) => Promise<boolean>) =>
    loadVoxBilling("fr", {
      ...deps({ account: PAUSED }),
      ...(loader ? { loadTrialState: async (id: string) => ({ paused: true, reused: await loader(id) }) } : {}),
    }).then((d) => [d.trialReused, d.account.trialReused]);
  assert.deepEqual(await reused(async () => true), [true, true], "a returning account → true (billing and account)");
  assert.deepEqual(await reused(async () => false), [false, false], "a normal ended trial → false");
  assert.deepEqual(await reused(async () => Promise.reject(new Error("mock read error"))), [false, false], "a read error → false (fail-open)");
  assert.deepEqual(await reused(), [false, false], "no loader → false");
  console.log("  ✓ trialReused: the loader's answer on billing + account; fail-open");
  console.log("vox-billing: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
