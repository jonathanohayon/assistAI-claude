import type { Metadata } from "next";

import { AgentTester } from "@/components/vox/AgentTester";
import { DemoCall } from "@/components/vox/DemoCall";
import { voxT } from "@/components/vox/i18n";
import { ListenPlayer } from "@/components/vox/ListenPlayer";
import { FeatureGrid } from "@/components/vox/FeatureGrid";
import { VOX_SAMPLE_AGENT_LIVE } from "@/components/vox/sample-agent";
import { ContractShortSection, EndBand, PricingShortSection, TechSection } from "@/components/vox/sections";
import { VoxMotion } from "@/components/vox/motion/VoxMotion";
import { Hero } from "@/components/vox/skin";

import { requireVox } from "./guard";
import { voxHeroFlags } from "./hero-flags";
import { loadVoxPricing } from "./pricing-source";
import { withVoxAlternates } from "./indexed-metadata";
import { voxPublicPageMetadata } from "./page-metadata";

// The vox landing, direction C (Jonathan 13/12, board « Accueil C »): the
// hero (try card + the hands-free photo with its conversation), the feature
// grid (a number per agent, the POST / JSON pair, the microphone, the meeting
// « Bientôt », three languages); then the developer material LOWER, "Pour
// les développeurs" (J1's meeting section and three steps left the landing:
// the grid's meeting card and the hero's photo carry them now):
// V2's sections, each in its SHORT version with a link (the full contract
// and time limits live on /fonctionnement, the full pricing on /tarifs: no
// section body on two pages). Static, server-rendered, complete without JS.
// LAUNCH GATE 5: no latency figure, no benchmark. Prices come from the
// catalogue in force (pricing-source.ts).
// Metadata is guarded too: Next resolves a page's metadata even when the
// layout answers 404, so a static `metadata` would leak the title into the
// 404 payload of a direct /vox-site request.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const locale = await requireVox((await params).locale);
  const t = voxT(locale);
  return withVoxAlternates(voxPublicPageMetadata("home", t("meta.title"), t("meta.description")), "home", locale);
}

export default async function VoxHome({ params }: { params: Promise<{ locale: string }> }) {
  // The layout guards already; the page guards too so it never renders alone.
  const locale = await requireVox((await params).locale);
  const pricing = await loadVoxPricing();
  const t = voxT(locale);
  // J3: the three flagged hero blocks, each read on the SERVER (hero-flags.ts)
  // and passed through Hero's `extras`; a flag off = the extra is absent =
  // nothing rendered (the Hero renders no wrapper for an absent extra).
  const flags = voxHeroFlags();
  const extras = {
    // The try card's sample option: the code constant (Task C), never an env switch.
    tryField: flags.tester ? <AgentTester locale={locale} sampleAgent={VOX_SAMPLE_AGENT_LIVE} /> : undefined,
    listen: flags.listen ? <ListenPlayer src={flags.listen} /> : undefined,
    demo: flags.demo ? <DemoCall locale={locale} e164={flags.demo} /> : undefined,
  };
  return (
    <>
      <Hero locale={locale} pricing={pricing} extras={extras} />
      <FeatureGrid locale={locale} n={1} />
      <TechSection locale={locale} n={2} fig={1} label={t("promise.developers")} />
      <ContractShortSection locale={locale} n={3} flush={false} />
      <PricingShortSection locale={locale} n={4} pricing={pricing} />
      <EndBand locale={locale} />
      {/* J2: the motion layer (renders nothing on the server; reduced motion = this static page). */}
      <VoxMotion />
    </>
  );
}
