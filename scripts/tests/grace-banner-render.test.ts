// The grace banner's RENDER on both sites (VP 18/12), on top of grace-banner.test.ts (the pure part).
//   reception: app/[locale]/dashboard/grace-banner.tsx, rendered by the dashboard layout from expiredGrace;
//   vox: VoxGraceBanner on the billing page, from VoxBillingData.expiredGrace + account.timeZone.
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { GraceBanner } from "../../app/[locale]/dashboard/grace-banner";
import { graceAction } from "../../lib/grace-banner";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const WA = "https://wa.me/33199000123";
const AT = "2026-12-20T23:30:00.000Z"; // 21/12 01:30 in Asia/Jerusalem

async function main() {
  // ── reception: the three action states ──
  const { NextIntlClientProvider } = await import("next-intl");
  const fr = (await import("../../messages/fr.json")).default;
  const render = (action: ReturnType<typeof graceAction>) =>
    renderToStaticMarkup(
      h(NextIntlClientProvider, { locale: "fr", messages: fr }, h(GraceBanner, { text: "T", action, renewLabel: "RENEW", contactLabel: "CONTACT" })),
    );
  const open = render(graceAction(true, "/fr/dashboard/billing", WA));
  assert.ok(open.includes('data-grace-action="renew"') && open.includes('href="/fr/dashboard/billing"') && open.includes("RENEW") && !open.includes("CONTACT"), "reception: checkout open → renew");
  const closed = render(graceAction(false, "/dashboard/billing", WA));
  assert.ok(closed.includes('data-grace-action="contact"') && closed.includes(WA) && !closed.includes("RENEW"), "reception: checkout closed → the support contact, never « Renouveler »");
  const none = render(graceAction(false, "/dashboard/billing", null));
  assert.ok(!none.includes("data-grace-action") && none.includes('role="status"'), "reception: closed + no contact → the sentence alone");
  // The layout renders it ONLY in grace, with the account's zone (source pin: the layout is a server
  // component reading the DB; its pure parts are tested here and in grace-banner.test.ts).
  const layout = readFileSync("app/[locale]/dashboard/layout.tsx", "utf8");
  assert.match(layout, /expiredGrace\?\.inGrace && expiredGrace\.graceEndsAt \?/, "layout: only in grace");
  assert.match(layout, /graceEndsLabel\(expiredGrace\.graceEndsAt, locale as GraceLocale, expiredGrace\.timeZone\)/, "layout: the account's zone");
  assert.match(layout, /graceAction\(planCheckoutOpen, `\/\$\{locale\}\/dashboard\/billing`, supportUrl\)/, "layout: the gate's own pay switch, a localized href");
  console.log("ok: reception: renew / contact / none by the checkout switch; the layout renders it in grace only, in the account's zone");

  // ── vox: on the billing page ──
  const { VoxGraceBanner } = await import("../../app/vox-site/[locale]/compte/billing-render");
  const { voxT } = await import("../../components/vox/i18n");
  type D = Parameters<typeof VoxGraceBanner>[0]["data"];
  const data = (over: Partial<{ inGrace: boolean; ordersOn: boolean; supportUrl: string | null }>) =>
    ({
      expiredGrace: { inGrace: over.inGrace ?? true, graceEndsAt: AT, refused: false },
      ordersOn: over.ordersOn ?? false,
      supportUrl: over.supportUrl === undefined ? WA : over.supportUrl,
      account: { timeZone: "Asia/Jerusalem" },
    }) as unknown as D;
  const vox = (d: D) => {
    const el = VoxGraceBanner({ data: d, locale: "fr", t: voxT("fr") });
    return el ? renderToStaticMarkup(el) : "";
  };
  const vClosed = vox(data({}));
  assert.ok(vClosed.includes("21 décembre") && vClosed.includes("01:30"), "vox: the account's zone (next day in Jerusalem)");
  assert.ok(vClosed.includes("Votre assistant répond encore aux appels entrants"), "vox: VP's sentence");
  assert.ok(vClosed.includes('data-grace-action="contact"') && vClosed.includes(WA), "vox: checkout closed → the support contact");
  const vOpen = vox(data({ ordersOn: true }));
  assert.ok(!vOpen.includes("data-grace-action"), "vox: checkout open → no link (the banner is ON the billing page)");
  assert.ok(!vox(data({ supportUrl: null })).includes("data-grace-action"), "vox: closed + no contact → the sentence alone");
  assert.equal(vox(data({ inGrace: false })), "", "vox: not in grace → nothing");
  // Presence: UTC would read the 20th.
  assert.ok(!vClosed.includes("20 décembre"), "presence: not the server's UTC");
  console.log("ok: vox billing: in grace only, the account's zone, contact when checkout is closed, no self-link when open");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
