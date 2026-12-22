import type { Metadata } from "next";

import { voxT } from "@/components/vox/i18n";
import { PageHead } from "@/components/vox/Section";
import { PricingSection } from "@/components/vox/sections";
import { supportWhatsappUrl } from "@/lib/support-contact";
import { voxSupportEmail } from "@/lib/vox-support-email";

import { requireVox } from "../guard";
import { withVoxAlternates } from "../indexed-metadata";
import { voxPublicPageMetadata } from "../page-metadata";
import { extraAgentOrderable, loadVoxPricing, pricingDescriptionKey, voxOrdersOn } from "../pricing-source";

// V2: "/tarifs", C3's § 6 in FULL: the yellow price block, the arithmetic by
// number of agents, the shared minutes and overage, the trial, and how to
// activate while online payment is closed. Monthly prices only. Every amount comes from
// the catalogue in force (pricing-source.ts → components/vox/pricing.ts).
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const locale = await requireVox((await params).locale);
  const t = voxT(locale);
  return withVoxAlternates(voxPublicPageMetadata("pricing", t("pages.pricing.title"), t(pricingDescriptionKey())), "pricing", locale);
}

export default async function VoxPricingPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await requireVox((await params).locale);
  const t = voxT(locale);
  const pricing = await loadVoxPricing();
  return (
    <>
      <PageHead label={t("pages.pricing.rail")} title={t("pages.pricing.h1")} lede={t("pages.pricing.lede")} />
      <PricingSection locale={locale} tabl={1} pricing={pricing} ordersOn={voxOrdersOn()} extraOrderable={extraAgentOrderable()} supportEmail={voxSupportEmail()} supportUrl={supportWhatsappUrl("vox", locale)} />
    </>
  );
}
