// Closed-checkout dead ends (PLAN_CHECKOUT, lib/plan-checkout-switch.ts).
// VP rule (03/12): forward-looking copy is not policed; only a false present
// fact or a dead end is fixed. While the checkout is CLOSED:
//   1. The connectors add card's trial lock (ConnectorsList.add.trial) no
//      longer says "Activez votre offre pour en ajouter." (there is no offer
//      to activate): "Pour en ajouter, écrivez-nous." with "écrivez-nous" a
//      link to the support WhatsApp (supportContact("reception", locale));
//      with NO contact set, that sentence is omitted (the trial fact alone).
//   2. The WhatsApp-plan banner has no "Passer à Globale ou Premium →" link.
// OPEN: every string and link exactly as before. fr / en / he, both states.
// Renders the REAL AddConnectorCard / EmptyConnectorsCard / ConnectPageContent
// / WhatsappPlanBanner. Mock data only (a fake support number).
// Run with:  npx tsx scripts/tests/checkout-closed-dead-ends.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { NextIntlClientProvider } from "next-intl";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ConnectPageContent } from "../../app/[locale]/dashboard/agent/connect-view";
import { WhatsappPlanBanner } from "../../app/[locale]/dashboard/whatsapp-plan-banner";
import { AddConnectorCard, EmptyConnectorsCard } from "../../components/connectors/ConnectorsList";
import { connectorBasePrice, type AddCheckout } from "../../lib/connectors/list-view";
import { MOCK_EXTRA_PRICE, MOCK_NOW, MOCK_PAGES } from "../../lib/connectors/mock";
import { DEFAULT_PRODUCT_CATALOGUE } from "../../lib/product-catalogue";
import { supportContact } from "../../lib/support-contact";

type ProviderProps = ComponentProps<typeof NextIntlClientProvider>;

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const messages = (l: string) => JSON.parse(read(`messages/${l}.json`));
const LOCALES = ["fr", "en", "he"] as const;
type Locale = (typeof LOCALES)[number];
// HTML-escape like react-dom does for text and attributes.
const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const html = (l: string, node: ReactNode) =>
  renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: ROUTER as never },
      createElement(NextIntlClientProvider, { locale: l, messages: messages(l), timeZone: "UTC", now: new Date(MOCK_NOW) } as ProviderProps, node),
    ),
  );

// A mock support number (never a real one); the link target is supportContact's own.
const MOCK_PHONE = "15550000000";
const contactUrl = (l: string) => {
  const c = supportContact("reception", l, { SUPPORT_WHATSAPP: MOCK_PHONE });
  assert.ok(c, "mock contact");
  return c.whatsappUrl;
};
const OPEN: AddCheckout = { open: true, supportUrl: null };
const closed = (l: string): AddCheckout => ({ open: false, supportUrl: contactUrl(l) });
const CLOSED_NO_CONTACT: AddCheckout = { open: false, supportUrl: null };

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

// ─── the copy ────────────────────────────────────────────────────────────────
const WANT: Record<Locale, { trial: string; trialClosed: string; trialClosedNoContact: string; fact: string; write: string; activate: string }> = {
  fr: {
    trial: "{max, plural, one {# agent} other {# agents}} pendant l'essai. Activez votre offre pour en ajouter.",
    trialClosed: "{max, plural, one {# agent} other {# agents}} pendant l'essai. Pour en ajouter, <contact>écrivez-nous</contact>.",
    trialClosedNoContact: "{max, plural, one {# agent} other {# agents}} pendant l'essai.",
    fact: "1 agent pendant l'essai.",
    write: "écrivez-nous",
    activate: "Activez votre offre pour en ajouter.",
  },
  en: {
    trial: "{max, plural, one {# agent} other {# agents}} during the trial. Activate your plan to add more.",
    trialClosed: "{max, plural, one {# agent} other {# agents}} during the trial. To add more, <contact>write to us</contact>.",
    trialClosedNoContact: "{max, plural, one {# agent} other {# agents}} during the trial.",
    fact: "1 agent during the trial.",
    write: "write to us",
    activate: "Activate your plan to add more.",
  },
  he: {
    trial: "{max, plural, one {סוכן אחד} other {# סוכנים}} בתקופת הניסיון. הפעילו את המנוי כדי להוסיף עוד.",
    trialClosed: "{max, plural, one {סוכן אחד} other {# סוכנים}} בתקופת הניסיון. כדי להוסיף עוד, <contact>כתבו לנו</contact>.",
    trialClosedNoContact: "{max, plural, one {סוכן אחד} other {# סוכנים}} בתקופת הניסיון.",
    fact: "סוכן אחד בתקופת הניסיון.",
    write: "כתבו לנו",
    activate: "הפעילו את המנוי כדי להוסיף עוד.",
  },
};
const LEAD: Record<Locale, string> = { fr: "Pour en ajouter,", en: "To add more,", he: "כדי להוסיף עוד," };

test("the keys: open text unchanged, closed text exact, in fr / en / he", () => {
  for (const l of LOCALES) {
    const add = messages(l).ConnectorsList.add;
    assert.equal(add.trial, WANT[l].trial, `${l} add.trial (open) unchanged`);
    assert.equal(add.trialClosed, WANT[l].trialClosed, `${l} add.trialClosed`);
    assert.equal(add.trialClosedNoContact, WANT[l].trialClosedNoContact, `${l} add.trialClosedNoContact`);
  }
});

test("the Hebrew brand guard: no Hebrew-script Tamara in the new strings", () => {
  const add = messages("he").ConnectorsList.add;
  for (const s of [add.trialClosed, add.trialClosedNoContact]) assert.ok(!s.includes("תמרה"), s);
});

// ─── 1. the add card's trial lock ────────────────────────────────────────────
const TRIAL = { kind: "trial", max: 1 } as const;
const linkTo = (out: string, href: string) => out.match(new RegExp(`<a [^>]*href="${esc(href).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*>([^<]*)</a>`));

for (const l of LOCALES) {
  for (const [label, render] of [
    ["add card", (c: AddCheckout) => html(l, createElement(AddConnectorCard, { add: TRIAL, checkout: c }))],
    ["empty card", (c: AddCheckout) => html(l, createElement(EmptyConnectorsCard, { add: TRIAL, offer: { kind: "trial" }, checkout: c }))],
  ] as const) {
    test(`${l} ${label}, OPEN: today's sentence, no link`, () => {
      const out = render(OPEN);
      assert.ok(out.includes(esc(`${WANT[l].fact} ${WANT[l].activate}`)), out);
      assert.ok(!out.includes("data-add-contact") && !out.includes("wa.me"), "no contact link");
      assert.ok(!out.includes(esc(LEAD[l])), "no closed sentence");
    });
    test(`${l} ${label}, OPEN (prop absent): the same as open`, () => {
      const out =
        label === "add card"
          ? html(l, createElement(AddConnectorCard, { add: TRIAL }))
          : html(l, createElement(EmptyConnectorsCard, { add: TRIAL, offer: { kind: "trial" } }));
      assert.ok(out.includes(esc(WANT[l].activate)), out);
    });
    test(`${l} ${label}, CLOSED + contact: "write to us" links to supportContact's URL`, () => {
      const out = render(closed(l));
      assert.ok(!out.includes(esc(WANT[l].activate)), "no 'activate your plan'");
      assert.ok(out.includes(esc(`${WANT[l].fact} ${LEAD[l]} `)), out);
      const m = linkTo(out, contactUrl(l));
      assert.ok(m, `link to ${contactUrl(l)}: ${out}`);
      assert.equal(m[1], esc(WANT[l].write), "the link's words");
      assert.ok(/target="_blank"/.test(m[0]) && /rel="noopener noreferrer"/.test(m[0]), "opens a new tab safely");
      assert.equal(out.split("<a ").length - 1, 1, "one link");
    });
    test(`${l} ${label}, CLOSED + no contact: the sentence is absent`, () => {
      const out = render(CLOSED_NO_CONTACT);
      assert.ok(out.includes(`>${esc(WANT[l].fact)}</p>`), out);
      assert.ok(!out.includes(esc(LEAD[l])) && !out.includes(esc(WANT[l].write)), "no 'write to us'");
      assert.ok(!out.includes(esc(WANT[l].activate)), "no 'activate your plan'");
      assert.ok(!out.includes("<a "), "no link");
    });
  }

  test(`${l} the max lock is the same open or closed`, () => {
    const max = { kind: "max", max: 5 } as const;
    const a = html(l, createElement(AddConnectorCard, { add: max, checkout: OPEN }));
    const b = html(l, createElement(AddConnectorCard, { add: max, checkout: closed(l) }));
    assert.equal(a, b);
  });

  test(`${l} the live Connect page passes the checkout down (ConnectPageContent → list)`, () => {
    const connectors = {
      page: MOCK_PAGES.oneTrialLocked,
      extraPrice: MOCK_EXTRA_PRICE.EUR,
      basePrice: connectorBasePrice(DEFAULT_PRODUCT_CATALOGUE, "EUR"),
      now: MOCK_NOW,
    };
    const page = (checkout?: AddCheckout) =>
      html(l, createElement(ConnectPageContent, { view: { kind: "brick" }, title: "t", trialNote: null, connectors, checkout }));
    assert.ok(page(OPEN).includes(esc(WANT[l].activate)), "open");
    assert.ok(page().includes(esc(WANT[l].activate)), "absent = open");
    const c = page(closed(l));
    assert.ok(linkTo(c, contactUrl(l)) && !c.includes(esc(WANT[l].activate)), "closed + contact");
    const n = page(CLOSED_NO_CONTACT);
    assert.ok(!n.includes(esc(LEAD[l])) && !n.includes(esc(WANT[l].activate)), "closed, no contact");
  });
}

// ─── 2. the WhatsApp-plan banner ─────────────────────────────────────────────
for (const l of LOCALES) {
  const d = messages(l).Dashboard;
  test(`${l} WhatsApp-plan banner, OPEN: the upgrade link to Billing`, () => {
    const out = html(l, createElement(WhatsappPlanBanner, { planCheckoutOpen: true }));
    assert.ok(out.includes(esc(d.whatsappPlanLabel)) && out.includes(esc(d.whatsappPlanDesc)), "label + desc");
    const m = out.match(/<a [^>]*href="([^"]+)"[^>]*>([^<]*)<\/a>/);
    assert.ok(m, out);
    assert.match(m[1], /\/dashboard\/billing$/);
    assert.equal(m[2], esc(d.upgradeLink));
  });
  test(`${l} WhatsApp-plan banner, CLOSED: no upgrade link, no replacement`, () => {
    const out = html(l, createElement(WhatsappPlanBanner, { planCheckoutOpen: false }));
    assert.ok(out.includes(esc(d.whatsappPlanLabel)) && out.includes(esc(d.whatsappPlanDesc)), "label + desc stay");
    assert.ok(!out.includes(esc(d.upgradeLink)), "no upgrade words");
    assert.ok(!out.includes("<a ") && !out.includes("billing"), "no link");
    const open = html(l, createElement(WhatsappPlanBanner, { planCheckoutOpen: true }));
    assert.equal(out, open.replace(/<a [^>]*>[^<]*<\/a>/, ""), "only the link differs");
  });
}

// ─── the wiring: each server page decides the switch ────────────────────────
test("the layout renders the banner with planCheckoutOpen; both Connect pages pass the checkout", () => {
  const layout = read("app/[locale]/dashboard/layout.tsx");
  assert.match(layout, /<WhatsappPlanBanner planCheckoutOpen=\{planCheckoutOpen\} \/>/);
  assert.ok(!layout.includes('t("upgradeLink")'), "the layout no longer draws the link itself");
  for (const p of ["app/[locale]/dashboard/agent/page.tsx", "app/admin/users/[userId]/agent/page.tsx"]) {
    const s = read(p);
    assert.match(s, /checkout=\{\{ open: planCheckoutAllowed\(planCheckoutMode\(\), [^)]+\), supportUrl: supportWhatsappUrl\("reception", [^)]+\) \}\}/, p);
  }
});

if (failures > 0) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log("\nall passed");
