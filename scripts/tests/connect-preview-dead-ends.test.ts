// Three dead ends of "Connecter vos agents" with the production switches on
// (VP decisions):
//   1. The connect preview (tenant page AND admin tenant view) never links to
//      the subscription page ("Voir l'offre" sold nothing of connect, and in
//      the admin view it opened the ADMIN's own billing). Vox not live for
//      the account: only "Bientôt disponible.", no link at all. Vox live:
//      "Cette fonction est maintenant sur Vox Tamara", linking to the vox
//      origin and nowhere else. The state comes from the server
//      (lib/sites-live.ts movedOfferOrigin), never a client env read.
//   2. A connector card whose controls are "soon" (disabled) never shows an
//      instruction the customer cannot follow: the pill keeps "À terminer",
//      ONE neutral line "Les réglages de cet agent arrivent bientôt.". A card
//      whose controls work (the legacy card) keeps the actionable line.
// Mock data only, no request.
// Run with:  npx tsx scripts/tests/connect-preview-dead-ends.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { NextIntlClientProvider } from "next-intl";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ConnectPageContent } from "../../app/[locale]/dashboard/agent/connect-view";
import { ConnectorCard } from "../../components/connectors/ConnectorsList";
import { cardActionsMode } from "../../components/connectors/use-connectors";
import { connectPageView } from "../../lib/connect-page-view";
import { connectorsListView, type ConnectorCardView } from "../../lib/connectors/list-view";
import { MOCK_EXTRA_PRICE, MOCK_NOW, MOCK_PAGES } from "../../lib/connectors/mock";
import { movedOfferOrigin } from "../../lib/sites-live";
import type { TrialCtaTrial } from "../../lib/trial-cta";

type ProviderProps = ComponentProps<typeof NextIntlClientProvider>;

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const code = (p: string) => read(p).replace(/^\s*\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
const messages = (l: string) => JSON.parse(read(`messages/${l}.json`));
const LOCALES = ["fr", "en", "he"] as const;
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const TERMS = { days: 14, minutes: 30 };
const VOX = "https://vox.example.test";
const HOSTS = "reception=aitamara.example.test;vox=vox.example.test;leads=leads.example.test";

const html = (l: string, node: ReactNode) =>
  renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: ROUTER as never },
      createElement(NextIntlClientProvider, { locale: l, messages: messages(l), timeZone: "UTC", now: new Date(MOCK_NOW) } as ProviderProps, node),
    ),
  );
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
const hrefs = (out: string) => [...out.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);

// ── 1. The connect preview, tenant and admin, both vox states ─────────────
const VIEWERS = { tenant: false, admin: true } as const;
const TRIALS: Record<string, TrialCtaTrial> = { offer: undefined, used: { state: "used" } };
for (const l of LOCALES) {
  const nav = messages(l).DashboardNav;
  const sentence = nav.connectMovedToVox as string;
  assert.ok(sentence.includes("<link>Vox Tamara</link>"), `${l}: the sentence names Vox Tamara in Latin letters`);
  const [before] = sentence.split("<link>");
  for (const [who, isAdmin] of Object.entries(VIEWERS)) {
    const view = connectPageView({ menu: { state: "preview", cta: "try" }, showClientAgent: true, isAdmin });
    assert.equal(view.kind, "preview");
    for (const [trialName, trial] of Object.entries(TRIALS)) {
      const at = `${l}/${who}/${trialName}`;
      const props = { view, title: nav.connect, trialTerms: TERMS, trial, asUserId: isAdmin ? "00000000-0000-4000-8000-0000000000aa" : null };
      // Vox not live (today): "Bientôt disponible." only.
      const soon = html(l, createElement(ConnectPageContent, { ...props, voxOrigin: null }));
      const soonHeader = soon.slice(0, soon.indexOf("</header>"));
      assert.equal(hrefs(soonHeader).length, 0, `${at} not live: no link at all in the header`);
      assert.ok(!soon.includes("/dashboard/billing"), `${at} not live: no billing link`);
      assert.ok(!soon.includes(esc(nav.previewOffer)), `${at} not live: no "Voir l'offre"`);
      assert.ok(!soon.includes(esc(before)), `${at} not live: no vox sentence`);
      assert.ok(!soon.includes("Vox Tamara"), `${at} not live: Vox is not named`);
      assert.ok(soonHeader.includes(`data-offer-moved="soon">${esc(nav.previewSoon)}</p>`), `${at} not live: "Bientôt disponible."`);
      // Vox live: the sentence, linking to the vox origin only.
      const live = html(l, createElement(ConnectPageContent, { ...props, voxOrigin: VOX }));
      const liveHeader = live.slice(0, live.indexOf("</header>"));
      assert.deepEqual(hrefs(liveHeader), [VOX], `${at} live: one link, to the vox origin`);
      assert.ok(!live.includes("/dashboard/billing"), `${at} live: no billing link`);
      assert.ok(!live.includes(esc(nav.previewOffer)), `${at} live: no "Voir l'offre"`);
      assert.ok(liveHeader.includes(esc(before)) && liveHeader.includes(`href="${VOX}"`) && liveHeader.includes(">Vox Tamara</a>"), `${at} live: the sentence and its link`);
      assert.ok(!liveHeader.includes(`data-offer-moved="soon"`), `${at} live: not the "soon" line`);
      assert.ok(!live.includes("target=\"_blank\""), `${at} live: opens normally`);
      if (trialName === "used") assert.ok(soon.includes(esc(nav.previewTrialUsed)) && live.includes(esc(nav.previewTrialUsed)), `${at}: the ended trial is still said`);
    }
  }
  // HE brand: Latin "Tamara", never the Hebrew spelling.
  assert.ok(!sentence.includes("תמרה") && !messages(l).ConnectorsList.setupSoon.includes("תמרה"), `${l}: no Hebrew spelling of Tamara`);
}
// The other product pages keep their offer link (ProductPreviewHeader without movedOffer).
assert.match(code("components/dashboard/ProductPreviewHeader.tsx"), /<Link href="\/dashboard\/billing" className=\{BUTTON\}>/, "reception keeps its offer link");

// The server decides: movedOfferOrigin from SITES_LIVE + SITE_HOSTS (no client read).
assert.equal(movedOfferOrigin("connect", {}), null, "nothing live: null");
assert.equal(movedOfferOrigin("connect", { SITES_LIVE: "leads", SITE_HOSTS: HOSTS }), null, "leads live: connect has not moved");
assert.equal(movedOfferOrigin("connect", { SITES_LIVE: "vox", SITE_HOSTS: undefined }), null, "vox live without a host: not moved");
assert.equal(movedOfferOrigin("connect", { SITES_LIVE: "vox", SITE_HOSTS: HOSTS }), "https://vox.example.test", "vox live: its origin");
assert.equal(movedOfferOrigin("sales", { SITES_LIVE: "vox,leads", SITE_HOSTS: HOSTS }), "https://leads.example.test");
// Both pages pass it, for the account the offer moved off only (movedEntries), from the server.
const VOX_PROP = /voxOrigin=\{moved\.includes\("connect"\) \? movedOfferOrigin\("connect"\) : null\}/;
assert.match(code("app/[locale]/dashboard/agent/page.tsx"), VOX_PROP, "tenant page passes voxOrigin");
assert.match(code("app/admin/users/[userId]/agent/page.tsx"), VOX_PROP, "admin tenant view passes voxOrigin");
assert.match(code("app/[locale]/dashboard/agent/connect-view.tsx"), /movedOffer=\{\{ origin: voxOrigin \}\}/, "the preview always replaces the offer link");
for (const f of ["app/[locale]/dashboard/agent/connect-view.tsx", "components/dashboard/ProductPreviewHeader.tsx"])
  assert.doesNotMatch(code(f), /process\.env|SITES_LIVE|SITE_HOSTS/, `${f}: no env read on the client`);
console.log("ok: 1. connect preview: no billing link; soon line / vox sentence by the server flag, tenant + admin");

// ── 2. The card's setup line: soon → neutral; live → actionable ───────────
const cardsOf = (page: (typeof MOCK_PAGES)[keyof typeof MOCK_PAGES]): ConnectorCardView[] => {
  const v = connectorsListView({ page, extraPrice: MOCK_EXTRA_PRICE.EUR, basePrice: null });
  if (v.kind !== "list") throw new Error("list");
  return v.cards;
};
for (const l of LOCALES) {
  const c = messages(l).ConnectorsList;
  // A real connector, setup incomplete: its controls are "soon" (no route yet).
  const row = cardsOf(MOCK_PAGES.rowsWithSetup).find((x) => x.pill === "setup_incomplete")!;
  assert.equal(cardActionsMode(row), "soon");
  const soon = html(l, createElement(ConnectorCard, { card: row, now: MOCK_NOW, actions: { mode: "soon" } }));
  assert.ok(soon.includes(`data-pill="setup_incomplete"`) && soon.includes(esc(c.pill.setup_incomplete)), `${l} soon: the state pill stays`);
  assert.ok(soon.includes(`data-setup-line="soon">${esc(c.setupSoon)}</p>`), `${l} soon: the neutral line`);
  for (const [k, v] of Object.entries(c.setupLine as Record<string, string>)) assert.ok(!soon.includes(esc(v)), `${l} soon: no "${k}" instruction`);
  assert.ok(!soon.includes(esc(c.actionsSoon)), `${l} soon: one line, not two`);
  assert.match(soon, /id="([^"]+)" class="[^"]*" data-setup-line="soon"[\s\S]*aria-describedby="\1"/, `${l} soon: the line describes the disabled controls`);
  // Every named issue and the generic one: the same neutral line when soon.
  for (const issue of ["no_secret", "secret_unreadable", "unsafe_url", "no_number", undefined] as const) {
    const card: ConnectorCardView = { ...row, setupLine: issue ?? "generic" };
    const out = html(l, createElement(ConnectorCard, { card, now: MOCK_NOW, actions: { mode: "soon" } }));
    assert.ok(out.includes(esc(c.setupSoon)) && !out.includes(esc(c.setupLine[issue ?? "generic"])), `${l} soon/${issue ?? "generic"}: neutral`);
  }
  // A soon card with nothing to finish keeps today's line.
  const online = cardsOf(MOCK_PAGES.rowsWithSetup).find((x) => x.pill === "online")!;
  const onlineOut = html(l, createElement(ConnectorCard, { card: online, now: MOCK_NOW, actions: { mode: "soon" } }));
  assert.ok(onlineOut.includes(esc(c.actionsSoon)) && !onlineOut.includes(esc(c.setupSoon)), `${l} soon, online: unchanged`);
  // The legacy card: its controls work ("live"), the actionable line stays.
  const legacy = cardsOf(MOCK_PAGES.derivedSetupNoSecret)[0];
  assert.equal(cardActionsMode(legacy), "live");
  const live = html(l, createElement(ConnectorCard, { card: legacy, now: MOCK_NOW, actions: { mode: "live" } }));
  assert.ok(live.includes(`data-setup-line="no_secret">${esc(c.setupLine.no_secret)}</p>`), `${l} live: "Générez un secret…" kept`);
  assert.ok(!live.includes(esc(c.setupSoon)), `${l} live: no neutral line`);
}
assert.equal(messages("fr").ConnectorsList.setupSoon, "Les réglages de cet agent arrivent bientôt.");
assert.equal(messages("en").ConnectorsList.setupSoon, "This agent's settings are coming soon.");
console.log("ok: 2. card setup line: neutral when the controls are soon, actionable when live");
