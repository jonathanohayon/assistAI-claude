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

  // ── vox: the billing page AND the « Mes agents » landing (VP 18/12), × checkout open / closed / no contact ──
  const { VoxGraceBanner } = await import("../../app/vox-site/[locale]/compte/billing-render");
  const { voxT } = await import("../../components/vox/i18n");
  const grace = { inGrace: true, graceEndsAt: AT };
  const vox = (o: { onBilling: boolean; ordersOn: boolean; supportUrl?: string | null; inGrace?: boolean }) => {
    const el = VoxGraceBanner({
      grace: { ...grace, inGrace: o.inGrace ?? true },
      timeZone: "Asia/Jerusalem",
      ordersOn: o.ordersOn,
      supportUrl: o.supportUrl === undefined ? WA : o.supportUrl,
      onBilling: o.onBilling,
      locale: "fr",
      t: voxT("fr"),
    });
    return el ? renderToStaticMarkup(el) : "";
  };
  for (const onBilling of [true, false]) {
    const page = onBilling ? "billing" : "landing";
    const closed = vox({ onBilling, ordersOn: false });
    assert.ok(closed.includes("21 décembre") && closed.includes("01:30") && !closed.includes("20 décembre"), `vox ${page}: the account's zone (presence: not UTC)`);
    assert.ok(closed.includes("Votre assistant répond encore aux appels entrants"), `vox ${page}: VP's sentence`);
    assert.ok(closed.includes('data-grace-action="contact"') && closed.includes(WA), `vox ${page}: checkout closed → the support contact`);
    assert.ok(!vox({ onBilling, ordersOn: false, supportUrl: null }).includes("data-grace-action"), `vox ${page}: closed + no contact → the sentence alone`);
    assert.equal(vox({ onBilling, ordersOn: false, inGrace: false }), "", `vox ${page}: not in grace → nothing`);
    const open = vox({ onBilling, ordersOn: true });
    if (onBilling) assert.ok(!open.includes("data-grace-action"), "vox billing: checkout open → no self-link");
    else {
      assert.ok(open.includes('data-grace-action="renew"') && open.includes('href="/fr/compte/facturation"') && open.includes("Renouveler l&#x27;abonnement"), "vox landing: checkout open → a same-site link to billing");
      assert.doesNotMatch(open, /https?:\/\//, "vox landing: the renew link is same-site");
    }
  }
  // Both pages mount it, each with its own flag.
  const landing = readFileSync("app/vox-site/[locale]/compte/render.tsx", "utf8");
  assert.match(landing, /<VoxGraceBanner[\s\S]*?grace=\{expiredGrace\}[\s\S]*?onBilling=\{false\}/, "landing mounts it (onBilling false)");
  const billing = readFileSync("app/vox-site/[locale]/compte/billing-render.tsx", "utf8");
  assert.match(billing, /<VoxGraceBanner grace=\{data\.expiredGrace\}[^>]*onBilling /, "billing mounts it (onBilling)");
  console.log("ok: vox billing + landing × open / closed / no contact: the account's zone; renew → billing from the landing only; contact when closed");

  // ── the landing's data: fail-open ──
  const { loadVoxAccount } = await import("../../app/vox-site/[locale]/compte/account-source");
  type Deps = Parameters<typeof loadVoxAccount>[1];
  const page = { limits: { inTrial: false }, connectors: [] } as unknown as Awaited<ReturnType<Deps["loadPage"]>>;
  const base: Deps = { userId: async () => "u1", isAdmin: async () => false, loadPage: async () => page, env: {} } as unknown as Deps;
  const inGrace = { inGrace: true, graceEndsAt: AT, refused: false };
  try {
    assert.deepEqual((await loadVoxAccount("fr", { ...base, loadExpiredGrace: async () => inGrace })).expiredGrace, inGrace, "landing data: the grace view");
    assert.equal((await loadVoxAccount("fr", { ...base, loadExpiredGrace: async () => { throw new Error("db down"); } })).expiredGrace.inGrace, false, "landing data: a read error → no banner");
    assert.equal((await loadVoxAccount("fr", base)).expiredGrace.inGrace, false, "landing data: no dep → no banner");
    console.log("ok: vox landing data: the grace view; fail-open on error / no dep");
  } catch (e) {
    // loadVoxAccount needs more of the page than this stub gives: report precisely rather than pass blind.
    throw new Error(`landing data check could not run: ${e instanceof Error ? e.message : String(e)}`);
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
