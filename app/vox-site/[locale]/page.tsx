import type { Metadata } from "next";

import { voxT } from "@/components/vox/i18n";
import { ContractShortSection, EndBand, HowSection, MeetingSection, PricingShortSection, TechSection } from "@/components/vox/sections";
import { VoxMotion } from "@/components/vox/motion/VoxMotion";
import { Hero } from "@/components/vox/skin";

import { requireVox } from "./guard";
import { loadVoxPricing } from "./pricing-source";
import { voxPublicPageMetadata } from "./page-metadata";

// J1: the vox landing in the F4 look (mockup vox-F4.html). Promise first:
// the hero (the phone scene), § La réunion (being built, said so), § the
// three steps; then the developer material LOWER, "Pour les développeurs":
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
  return voxPublicPageMetadata(t("meta.title"), t("meta.description"));
}

export default async function VoxHome({ params }: { params: Promise<{ locale: string }> }) {
  // The layout guards already; the page guards too so it never renders alone.
  const locale = await requireVox((await params).locale);
  const pricing = await loadVoxPricing();
  const t = voxT(locale);
  return (
    <>
      {/* J3 seam: the flagged hero blocks arrive through Hero's `extras` (none in J1). */}
      <Hero locale={locale} pricing={pricing} />
      <MeetingSection locale={locale} n={1} />
      <HowSection locale={locale} n={2} />
      <TechSection locale={locale} n={3} fig={2} label={t("promise.developers")} />
      <ContractShortSection locale={locale} n={4} flush={false} />
      <PricingShortSection locale={locale} n={5} pricing={pricing} />
      <EndBand locale={locale} />
      {/* J2: the motion layer (renders nothing on the server; reduced motion = this static page). */}
      <VoxMotion />
    </>
  );
}
