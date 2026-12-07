import { Fragment, type ReactNode } from "react";

import {
  HOME_SLOT_ORDER,
  type HomeContent,
  type HomeSlotId,
} from "@/lib/marketing/home-content";

import { CTA } from "./CTA";
import { FAQ } from "./FAQ";
import { FeatureBentoSection } from "./FeatureBentoSection";
import { Footer } from "./Footer";
import { Hero } from "./Hero";
import { Industries } from "./Industries";
import { IntegrationsStrip } from "./IntegrationsStrip";
import { Journey } from "./Journey";
import { ContractSection } from "./landing/ContractSection";
import { DOOR_TONE, DoorHero } from "./landing/DoorHero";
import { FactStrip } from "./landing/FactStrip";
import { LandingSteps } from "./landing/LandingSteps";
import { LandingUseCases } from "./landing/LandingUseCases";
import { SixModules } from "./landing/SixModules";
import { TalkToUs } from "./landing/TalkToUs";
import { Nav } from "./Nav";
import { OutboundCalling } from "./OutboundCalling";
import { Pricing } from "./Pricing";
import { Proof } from "./Proof";
import { RespectReducedMotion } from "./RespectReducedMotion";
import { SupportFab } from "./SupportFab";
import type { RuntimeSupport } from "./use-runtime-support-url";
import { TrustStrip } from "./TrustStrip";
import { TryDemo } from "./TryDemo";

/** One renderer per slot. The mapped type makes it exhaustive: a new slot in
 *  HomeContent does not compile until it has a renderer here. A slot with
 *  two shapes (the home's baked component, or a landing page's copy) picks
 *  its component from the shape; the home's shape renders exactly what it
 *  did before. */
type SlotContext = { supportUrl: string | null; supportRuntime?: RuntimeSupport };

const RENDERERS: {
  [K in HomeSlotId]: (slot: NonNullable<HomeContent[K]>, ctx: SlotContext) => ReactNode;
} = {
  // The home keeps its video hero; a landing page gets its own door (DoorHero).
  hero: (slot) => (slot.media === "video" ? <Hero stats={slot.stats} copy={slot.copy} /> : <DoorHero {...slot} />),
  proofStrip: (slot) => ("facts" in slot ? <FactStrip label={slot.label} facts={slot.facts} /> : <IntegrationsStrip />),
  showcase: (slot) => <OutboundCalling copy={slot.copy} />,
  demo: (slot) => <TryDemo demo={slot.demo} />,
  how: (slot) => ("steps" in slot ? <LandingSteps {...slot} /> : <Journey />),
  contract: (slot) => <ContractSection {...slot} />,
  features: () => <FeatureBentoSection />,
  modules: (slot) => <SixModules {...slot} />,
  useCases: (slot) => ("items" in slot ? <LandingUseCases {...slot} /> : <Industries />),
  proof: () => <Proof />,
  // Prices are fetched on the client (the page is prerendered).
  pricing: () => <Pricing />,
  talk: (slot, ctx) => <TalkToUs {...slot} href={ctx.supportUrl} runtime={ctx.supportRuntime} />,
  trust: () => <TrustStrip />,
  faq: (slot) => ("items" in slot ? <FAQ heading={slot} items={slot.items} /> : <FAQ faqKeys={slot.keys} />),
  cta: (slot) => ("copy" in slot ? <CTA copy={slot.copy} /> : <CTA />),
};

/** A light landing door under the nav: its links start dark (the home's
 *  video and the dark door keep white links until scrolled). */
function heroIsLight(content: HomeContent): boolean {
  const hero = content.hero;
  return !!hero && hero.media !== "video" && DOOR_TONE[hero.media] === "light";
}

function renderSlot<K extends HomeSlotId>(id: K, content: HomeContent, ctx: SlotContext) {
  const slot = content[id];
  if (!slot) return null;
  return <Fragment key={id}>{RENDERERS[id](slot as NonNullable<HomeContent[K]>, ctx)}</Fragment>;
}

/**
 * The public home page, rendered from a content object: Nav, the filled
 * slots in HOME_SLOT_ORDER, then Footer and the support button. The unlisted
 * landing pages (/sales, /connect) are other content objects on this same
 * skeleton. `supportUrl` is the support WhatsApp link, built on the server
 * by the page (lib/support-contact.ts); null → no support button and
 * no "Let's talk" section.
 */
export function HomePage({ content, supportUrl, supportRuntime }: { content: HomeContent; supportUrl: string | null; supportRuntime?: RuntimeSupport }) {
  const ctx: SlotContext = { supportUrl, supportRuntime };
  return (
    <RespectReducedMotion>
      <main className="noise-grain relative flex flex-col overflow-x-hidden">
        <Nav nav={content.nav} overLight={heroIsLight(content)} />
        {HOME_SLOT_ORDER.map((id) => renderSlot(id, content, ctx))}
        <Footer anchorBase={content.nav ? "/" : ""} tagline={content.footerTagline} />
        <SupportFab href={supportUrl} runtime={supportRuntime} />
      </main>
    </RespectReducedMotion>
  );
}
