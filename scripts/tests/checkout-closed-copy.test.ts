// Closed-checkout copy (PLAN_CHECKOUT unset = off): while `planCheckoutOpen`
// is false, the expired gate has no subtitle, the paused gate keeps only the
// retention fact, the trial banner says "write to us" and its button is the
// WhatsApp support link (no subscribe button), and the current-plan card says
// "write to us" instead of "renew before that date". When open, every string
// is exactly what it was. The gate lists the same plans as the Billing page
// (billingPlanCards): never a non-public plan, in a grid sized to its count.
// Renders the REAL TrialExpiredGate / CurrentPlanCard / TrialSupportLink.
// Mock data only.
// Run with:  npx tsx scripts/tests/checkout-closed-copy.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { NextIntlClientProvider, useTranslations } from "next-intl";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { CurrentPlanCard } from "../../app/[locale]/dashboard/billing/client";
import { billingPlanCards } from "../../app/[locale]/dashboard/billing/plan-cards";
import {
  closedCheckoutView,
  renewalView,
  type RenewalStats,
  type RenewalView,
} from "../../app/[locale]/dashboard/billing/renewal-view";
import { TrialExpiredGate, gatePlanGridClass, gateSubtitle } from "../../app/[locale]/dashboard/billing/trial-expired-gate";
import { TrialSupportLink } from "../../app/[locale]/dashboard/trial-support-link";
import { supportWhatsappUrl } from "../../lib/support-contact";

// A mock support number (never a real one).
const MOCK_PHONE = "15550000000";
const mockUrl = (l: string) => supportWhatsappUrl("reception", l, { SUPPORT_WHATSAPP: MOCK_PHONE });
import { DEFAULT_PLAN_PRICING } from "../../lib/plan-pricing";
import { PLANS, isPublicPlanKey, type PlanKey } from "../../lib/plans";

type ProviderProps = ComponentProps<typeof NextIntlClientProvider>;

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const messages = (l: string) => JSON.parse(read(`messages/${l}.json`));
const LOCALES = ["fr", "en", "he"] as const;
// HTML-escape like react-dom does for text nodes.
const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
const fill = (msg: string, date: string) => msg.replace("{date}", date);

let failures = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures++;
    console.error(`  ✗ ${name}\n    ${(e as Error).message}`);
  }
}

function inProvider(locale: string, el: ReturnType<typeof createElement>) {
  return renderToStaticMarkup(
    createElement(
      NextIntlClientProvider,
      { locale, messages: messages(locale), timeZone: "UTC" } as ProviderProps,
      el,
    ),
  );
}

// ─── the copy, fr / en / he ──────────────────────────────────────────────────
const WANT: Record<(typeof LOCALES)[number], Record<string, string>> = {
  fr: {
    gatePausedSubtitleClosed: "Vos réglages restent, et votre numéro est conservé 30 jours après la pause.",
    activeUntilClosed: "Votre offre est active jusqu'au {date}. Pour la prolonger, écrivez-nous.",
  },
  en: {
    gatePausedSubtitleClosed: "Your settings stay, and your number is kept for 30 days after the pause.",
    activeUntilClosed: "Your plan is active until {date}. To extend it, write to us.",
  },
  he: {
    gatePausedSubtitleClosed: "ההגדרות שלכם נשארות, והמספר שלכם נשמר למשך 30 יום לאחר ההשהיה.",
    activeUntilClosed: "התוכנית שלכם פעילה עד {date}. כדי להאריך אותה, כתבו לנו.",
  },
};
const WANT_BANNER: Record<(typeof LOCALES)[number], string> = {
  fr: "Votre essai est terminé : Tamara est en pause. Le paiement en ligne ouvre bientôt : écrivez-nous pour la réactiver. Vos réglages restent, et votre numéro est conservé {retentionDays, plural, one {# jour} other {# jours}}.",
  en: "Your trial has ended: Tamara is paused. Online payment opens soon: write to us to reactivate her. Your settings stay, and your number is kept for {retentionDays, plural, one {# day} other {# days}}.",
  he: "תקופת הניסיון הסתיימה: Tamara מושהית. התשלום המקוון ייפתח בקרוב: כתבו לנו כדי להפעיל אותה מחדש. ההגדרות שלכם נשארות, והמספר שלכם נשמר למשך {retentionDays, plural, =1 {יום אחד} =2 {יומיים} other {# ימים}}.",
};
// The open-state strings, unchanged.
const OPEN: Record<(typeof LOCALES)[number], Record<string, string>> = {
  fr: {
    gateSubtitle: "Choisissez une formule et entrez votre carte pour continuer à utiliser Tamara.",
    gatePausedSubtitle: "Souscrivez pour réactiver Tamara. Vos réglages restent, et votre numéro est conservé 30 jours après la pause.",
    activeUntilRenewBefore: "Actif jusqu'au {date}. Pour continuer, renouvelez avant cette date.",
  },
  en: {
    gateSubtitle: "Choose a plan and enter your card to keep using Tamara.",
    gatePausedSubtitle: "Subscribe to reactivate Tamara. Your settings stay, and your number is kept for 30 days after the pause.",
    activeUntilRenewBefore: "Active until {date}. To continue, renew before that date.",
  },
  he: {
    gateSubtitle: "בחר חבילה והזן את הכרטיס כדי להמשיך להשתמש ב-Tamara.",
    gatePausedSubtitle: "הצטרפו לתוכנית כדי להפעיל את Tamara מחדש. ההגדרות שלכם נשארות, והמספר שלכם נשמר למשך 30 יום לאחר ההשהיה.",
    activeUntilRenewBefore: "פעיל עד {date}. כדי להמשיך, חדשו לפני תאריך זה.",
  },
};

test("the closed-checkout keys exist in fr / en / he with the exact copy", () => {
  for (const l of LOCALES) {
    const m = messages(l);
    for (const [k, v] of Object.entries(WANT[l])) assert.equal(m.DashboardBilling[k], v, `${l} DashboardBilling.${k}`);
    assert.equal(m.Dashboard.trialExpiredClosed, WANT_BANNER[l], `${l} Dashboard.trialExpiredClosed`);
    // the expired gate has no closed subtitle: the key is gone, not unused
    assert.equal(m.DashboardBilling.gateSubtitleClosed, undefined, `${l} gateSubtitleClosed removed`);
    assert.equal(m.Dashboard.trialSubscribeButtonClosed, undefined, `${l} no trialSubscribeButtonClosed`);
  }
});

test("the open-state keys keep their text", () => {
  for (const l of LOCALES) {
    const m = messages(l);
    for (const [k, v] of Object.entries(OPEN[l])) assert.equal(m.DashboardBilling[k], v, `${l} DashboardBilling.${k}`);
    assert.match(m.Dashboard.trialExpired, l === "fr" ? /Souscrivez pour la réactiver/ : l === "en" ? /Subscribe to reactivate her/ : /הצטרפו לתוכנית/);
  }
});

test("the Hebrew closed copy writes Tamara in Latin letters", () => {
  const he = messages("he");
  for (const s of [he.Dashboard.trialExpiredClosed]) {
    assert.ok(s.includes("Tamara"), s);
    assert.ok(!s.includes("תמרה"), s);
  }
});

// ─── the gate subtitle ───────────────────────────────────────────────────────
test("gateSubtitle picks the closed keys only when closed", () => {
  const t = (k: string) => k;
  assert.equal(gateSubtitle(false, true, t), "gateSubtitle");
  assert.equal(gateSubtitle(true, true, t), "gatePausedSubtitle");
  assert.equal(gateSubtitle(false, false, t), null);
  assert.equal(gateSubtitle(true, false, t), "gatePausedSubtitleClosed");
});

const renderGate = (
  locale: string,
  paused: boolean,
  planCheckoutOpen: boolean,
  plans = billingPlanCards("premium"),
  supportUrl: string | null = mockUrl(locale),
) =>
  inProvider(
    locale,
    createElement(TrialExpiredGate, {
      plans,
      paused,
      pricing: DEFAULT_PLAN_PRICING,
      planCheckoutOpen,
      logoutAction: async () => {},
      supportUrl,
    }),
  );

// The subtitle paragraph, as the gate renders it.
const SUB_P = '<p class="mt-1 text-sm text-[var(--color-muted-foreground)]">';

test("closed: the expired gate renders no subtitle, the paused one only the retention fact", () => {
  for (const l of LOCALES) {
    const m = messages(l).DashboardBilling;
    const expired = renderGate(l, false, false);
    assert.ok(!expired.includes(SUB_P), `${l}: no subtitle on the expired gate`);
    assert.ok(!expired.includes(esc(m.gateSubtitle)), `${l}: no open subtitle when closed`);
    assert.ok(expired.includes(esc(m.checkoutClosed)), `${l}: the closed notice carries 'write to us'`);
    const paused = renderGate(l, true, false);
    assert.ok(paused.includes(`${SUB_P}${esc(m.gatePausedSubtitleClosed)}</p>`), `${l}: paused retention-only subtitle`);
    assert.ok(!paused.includes(esc(m.gatePausedSubtitle)), `${l}: no open paused subtitle when closed`);
    assert.ok(paused.includes(esc(m.checkoutClosed)), `${l}: paused closed notice`);
  }
});

test("closed gate: the support link with the mock number; no number → no link and no 'write to us'", () => {
  for (const l of LOCALES) {
    const m = messages(l);
    const withPhone = renderGate(l, false, false);
    assert.ok(withPhone.includes(`href="${esc(`https://wa.me/${MOCK_PHONE}?text=${encodeURIComponent(m.Support.waGreeting)}`)}"`), `${l}: support href`);
    assert.ok(withPhone.includes(`https://wa.me/${MOCK_PHONE}?text=`), `${l}: the mock number`);
    const none = renderGate(l, false, false, billingPlanCards("premium"), null);
    assert.ok(!none.includes("wa.me"), `${l}: no WhatsApp link without a number`);
    assert.ok(!none.includes(esc(m.Support.waLabel)), `${l}: no support label without a number`);
    assert.ok(!none.includes(esc(m.DashboardBilling.checkoutClosed)), `${l}: no 'write to us' without a number`);
    assert.ok(none.includes(esc(m.DashboardBilling.checkoutClosedNoContact)), `${l}: the sentence that stays true`);
  }
});

test("the no-contact sentences never ask the customer to write", () => {
  const WRITE = /écrivez|write|כתבו/i;
  for (const l of LOCALES) {
    const m = messages(l);
    assert.doesNotMatch(m.DashboardBilling.checkoutClosedNoContact, WRITE, `${l}: checkoutClosedNoContact`);
    assert.doesNotMatch(m.Dashboard.trialExpiredClosedNoContact, WRITE, `${l}: trialExpiredClosedNoContact`);
    assert.match(m.DashboardBilling.checkoutClosed, WRITE, `${l}: checkoutClosed still asks (it is shown only with the link)`);
  }
});

test("open: the gate subtitles are exactly the original ones", () => {
  for (const l of LOCALES) {
    const m = messages(l).DashboardBilling;
    const expired = renderGate(l, false, true);
    assert.ok(expired.includes(`${SUB_P}${esc(m.gateSubtitle)}</p>`), `${l}: open subtitle`);
    const paused = renderGate(l, true, true);
    assert.ok(paused.includes(`${SUB_P}${esc(m.gatePausedSubtitle)}</p>`), `${l}: open paused subtitle`);
    assert.ok(!paused.includes(`${SUB_P}${esc(m.gatePausedSubtitleClosed)}</p>`), `${l}: no closed paused subtitle when open`);
  }
});

// ─── the grid, sized to the card count ───────────────────────────────────────
test("gatePlanGridClass: as many columns as cards, centred, never an empty column", () => {
  assert.equal(gatePlanGridClass(1), "mx-auto mt-5 grid w-full max-w-xs gap-3");
  assert.equal(gatePlanGridClass(2), "mx-auto mt-5 grid w-full max-w-lg gap-3 sm:grid-cols-2");
  assert.equal(gatePlanGridClass(3), "mt-5 grid gap-3 sm:grid-cols-3");
  for (const n of [1, 2, 3]) {
    const cols = Number(gatePlanGridClass(n).match(/sm:grid-cols-(\d)/)?.[1] ?? 1);
    assert.equal(cols, n, `${n} cards -> ${n} columns`);
    // centring is direction-neutral (mx-auto), never a start/end or left/right offset
    assert.doesNotMatch(gatePlanGridClass(n), /\b(ms|me|ml|mr|ps|pe|pl|pr|left|right|start|end|justify-(start|end))-/);
  }
});

test("the gate renders the grid from its plan count (LTR and RTL)", () => {
  for (const l of LOCALES) {
    for (const plans of [billingPlanCards("premium"), billingPlanCards("whatsapp"), billingPlanCards("premium").slice(0, 1)]) {
      for (const open of [false, true]) {
        const html = renderGate(l, false, open, plans);
        assert.ok(html.includes(`<div class="${gatePlanGridClass(plans.length)}">`), `${l}/${plans.length}/${open}: grid class`);
      }
    }
  }
  // the billing grid today: 2 public plans -> 2 centred columns
  assert.equal(billingPlanCards("premium").length, 2);
  const gateSrc = read("app/[locale]/dashboard/billing/trial-expired-gate.tsx");
  assert.match(gateSrc, /className=\{gatePlanGridClass\(plans\.length\)\}/);
  assert.doesNotMatch(gateSrc, /"mt-5 grid gap-3 sm:grid-cols-3">/, "no fixed 3-column grid");
});

// ─── the gate's plan list = the Billing page's ───────────────────────────────
const NON_PUBLIC = PLANS.filter((p) => !p.public);

test("the gate never lists a non-public plan (open or closed)", () => {
  assert.ok(NON_PUBLIC.length > 0, "expected at least one non-public plan");
  for (const current of PLANS.map((p) => p.key).filter((k) => isPublicPlanKey(k)) as PlanKey[]) {
    const plans = billingPlanCards(current);
    for (const p of plans) assert.ok(p.public, `${current}: lists non-public ${p.key}`);
    for (const open of [false, true]) {
      for (const l of LOCALES) {
        const html = renderGate(l, false, open, plans);
        for (const np of NON_PUBLIC) {
          const name = messages(l).Plans[np.key].name as string;
          assert.ok(!html.includes(esc(name)), `${l}/${current}/${open}: renders non-public ${np.key}`);
        }
        for (const p of plans) {
          const name = messages(l).Plans[p.key].name as string;
          assert.ok(html.includes(esc(name)), `${l}/${current}/${open}: lists ${p.key}`);
        }
      }
    }
  }
});

const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const layout = strip(read("app/[locale]/dashboard/layout.tsx"));
const page = strip(read("app/[locale]/dashboard/billing/page.tsx"));

test("the layout passes the gate billing's own filter, never the full PLANS list", () => {
  assert.match(layout, /plans=\{billingPlanCards\(gatePlanKey\)\}/);
  assert.match(layout, /import \{ billingPlanCards \} from "\.\/billing\/plan-cards";/);
  assert.doesNotMatch(layout, /\bPLANS\b/, "the layout must not read PLANS");
  // the same current-plan resolution as the Billing page
  assert.match(layout, /const gatePlanKey = isValidPlanKey\(me\?\.subscriptionPlan\) \? me\.subscriptionPlan : DEFAULT_PLAN_KEY;/);
  assert.match(page, /isValidPlanKey\(me\?\.subscriptionPlan\)\s*\?\s*me\.subscriptionPlan\s*:\s*DEFAULT_PLAN_KEY/);
  assert.match(page, /plans=\{billingPlanCards\(currentPlanKey\)\}/);
});

test("the trial-expired banner says 'write to us' only when closed AND a support number is set", () => {
  assert.match(
    layout,
    /t\(planCheckoutOpen \? "trialExpired" : supportUrl \? "trialExpiredClosed" : "trialExpiredClosedNoContact", TRIAL_END_COPY_VALUES\)/,
  );
  assert.match(layout, /const supportUrl = supportWhatsappUrl\("reception", locale\);/, "the layout builds the link on the server");
  assert.match(layout, /supportUrl=\{supportUrl\}/, "and passes it to the gate");
});

test("the trial banner button: subscribe when open, the support link when closed", () => {
  assert.match(
    layout,
    /\{planCheckoutOpen \? \(\s*<Link\s+href="\/dashboard\/billing"[\s\S]*?\{t\("trialSubscribeButton"\)\}\s*<\/Link>\s*\) : \(\s*<TrialSupportLink href=\{supportUrl\} className="[^"]+" \/>\s*\)\}/,
  );
  assert.equal(layout.split('t("trialSubscribeButton")').length - 1, 1, "the subscribe button exists only in the open branch");
  const link = read("app/[locale]/dashboard/trial-support-link.tsx");
  assert.match(link, /^"use client";/);
  for (const l of LOCALES) {
    const m = messages(l).Support;
    const html = inProvider(l, createElement(TrialSupportLink, { className: "x", href: mockUrl(l) }));
    assert.ok(html.includes(`href="${esc(`https://wa.me/${MOCK_PHONE}?text=${encodeURIComponent(m.waGreeting)}`)}"`), `${l}: support href`);
    assert.equal(inProvider(l, createElement(TrialSupportLink, { className: "x", href: null })), "", `${l}: no number → no button`);
    assert.ok(html.includes(`>${esc(m.waLabel)}</a>`), `${l}: support label`);
    assert.ok(html.includes('target="_blank"') && html.includes('rel="noopener noreferrer"'), `${l}: opens in a new tab`);
    assert.ok(!html.includes(esc(messages(l).Dashboard.trialSubscribeButton)), `${l}: no subscribe label`);
  }
});

// ─── the current-plan card ───────────────────────────────────────────────────
const PAID_UNTIL = "2026-12-15T10:00:00.000Z";
const stats = (over: Partial<RenewalStats> = {}): RenewalStats => ({
  status: "active",
  period: "monthly",
  paidUntil: PAID_UNTIL,
  trialEndsAt: null,
  autoRenew: true,
  cancelledAt: null,
  ...over,
});

test("closedCheckoutView: the renew-before line becomes activeUntilClosed, no Renew, the rest unchanged", () => {
  const STATUSES = ["trialing", "trial_paused", "active", "cancelled", "expired"] as const;
  for (const status of STATUSES)
    for (const autoRenew of [false, true])
      for (const choice of [false, true]) {
        const view = renewalView(stats({ status, autoRenew: choice, trialEndsAt: "2026-12-01T00:00:00.000Z" }), autoRenew);
        const closed = closedCheckoutView(view);
        assert.equal(closed.renewButton, false);
        assert.equal(closed.control, view.control);
        assert.equal(closed.cancelledBanner, view.cancelledBanner);
        if (view.dateLine?.key === "activeUntilRenewBefore")
          assert.deepEqual(closed.dateLine, { key: "activeUntilClosed", date: view.dateLine.date });
        else assert.deepEqual(closed.dateLine, view.dateLine);
        assert.notEqual(closed.dateLine?.key, "activeUntilRenewBefore");
        // No support number on the page: never "write to us", the plain "active until".
        const silent = closedCheckoutView(view, false);
        assert.equal(silent.renewButton, false);
        if (view.dateLine?.key === "activeUntilRenewBefore")
          assert.deepEqual(silent.dateLine, { key: "accessUntil", date: view.dateLine.date });
        else assert.deepEqual(silent.dateLine, view.dateLine);
        assert.notEqual(silent.dateLine?.key, "activeUntilClosed");
      }
});

function renderCard(locale: string, view: RenewalView) {
  function Harness() {
    const t = useTranslations("DashboardBilling");
    return createElement(CurrentPlanCard, {
      stats: { status: "active", paidUntil: PAID_UNTIL, scheduledPlanAt: null },
      view,
      statusLabel: "status",
      planName: "Plan",
      scheduledPlanName: null,
      fmtDate: (iso: string | null) => (iso ? iso.slice(0, 10) : "—"),
      busy: false,
      onResume: () => {},
      onRenew: () => {},
      renewPending: false,
      onClearSchedule: () => {},
      t,
    });
  }
  return inProvider(locale, createElement(Harness));
}

test("the card renders 'write to us' when closed, 'renew before that date' when open", () => {
  for (const l of LOCALES) {
    const m = messages(l).DashboardBilling;
    const view = renewalView(stats(), false);
    const open = renderCard(l, view);
    assert.ok(open.includes(esc(fill(m.activeUntilRenewBefore, "2026-12-15"))), `${l}: open line`);
    assert.ok(!open.includes(esc(fill(m.activeUntilClosed, "2026-12-15"))), `${l}: no closed line when open`);
    assert.equal(open.split(`>${esc(m.renewButton)}</button>`).length - 1, 1, `${l}: one Renew when open`);
    const closed = renderCard(l, closedCheckoutView(view));
    assert.ok(closed.includes(esc(fill(m.activeUntilClosed, "2026-12-15"))), `${l}: closed line`);
    assert.ok(!closed.includes(esc(fill(m.activeUntilRenewBefore, "2026-12-15"))), `${l}: no renew-before line when closed`);
    assert.ok(!closed.includes(`>${esc(m.renewButton)}</button>`), `${l}: no Renew when closed`);
    const silent = renderCard(l, closedCheckoutView(view, false));
    assert.ok(!silent.includes(esc(fill(m.activeUntilClosed, "2026-12-15"))), `${l}: no 'write to us' without a support number`);
    assert.ok(silent.includes(esc(fill(m.accessUntil, "2026-12-15"))), `${l}: the plain active-until line`);
  }
});

test("the billing page uses closedCheckoutView only when closed", () => {
  const client = strip(read("app/[locale]/dashboard/billing/client.tsx"));
  assert.match(client, /view=\{planCheckoutOpen \? view : closedCheckoutView\(view, supportUrl !== null\)\}/);
});

if (failures) {
  console.error(`checkout-closed-copy: ${failures} failed`);
  process.exit(1);
}
console.log("checkout-closed-copy: all passed");
