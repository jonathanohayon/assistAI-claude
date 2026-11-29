import type { Metadata } from "next";

import { voxT } from "@/components/vox/i18n";
import {
  ContractSection,
  EndBand,
  Hero,
  HowSection,
  ModesSection,
  PricingSection,
  SettingsSection,
  TechSection,
} from "@/components/vox/sections";

import { requireVox } from "./guard";
import { loadVoxPricing } from "./pricing-source";
import { voxPageMetadata } from "./page-metadata";

// V2: the vox landing, C3's sections in C3's order (mockup vox-C3.html).
// LAUNCH GATE 5: no latency figure; the hero figure shows the contract's
// limits only. Prices come from the catalogue in force (pricing-source.ts).
// Metadata is guarded too: Next resolves a page's metadata even when the
// layout answers 404, so a static `metadata` would leak the title into the
// 404 payload of a direct /vox-site request.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const locale = await requireVox((await params).locale);
  const t = voxT(locale);
  return voxPageMetadata(t("meta.title"), t("meta.description"));
}

export default async function VoxHome({ params }: { params: Promise<{ locale: string }> }) {
  // The layout guards already; the page guards too so it never renders alone.
  const locale = await requireVox((await params).locale);
  const pricing = await loadVoxPricing();
  return (
    <>
      <Hero locale={locale} />
      <TechSection locale={locale} n={1} fig={2} />
      <HowSection locale={locale} n={2} fig={3} maxAgents={pricing?.maxAgents ?? null} />
      <SettingsSection locale={locale} n={3} tabl={1} />
      <ModesSection locale={locale} n={4} />
      <ContractSection locale={locale} n={5} tabl={2} />
      <PricingSection locale={locale} n={6} tabl={3} pricing={pricing} />
      <EndBand locale={locale} />
    </>
  );
}
