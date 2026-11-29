import type { Metadata } from "next";

import { voxT } from "@/components/vox/i18n";
import { PageHead } from "@/components/vox/Section";
import { ContractSection, EndBand, HowSection, ModesSection, SettingsSection } from "@/components/vox/sections";

import { requireVox } from "../guard";
import { voxPageMetadata } from "../page-metadata";
import { loadVoxPricing } from "../pricing-source";

// V2: "/fonctionnement", the detailed half of C3 (§ 2 to § 5: steps,
// settings, the two roles, the contract with C3's fig. 5 limit rule).
// Same sections as the landing; this page owns its h1.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const locale = await requireVox((await params).locale);
  const t = voxT(locale);
  return voxPageMetadata(t("pages.how.title"), t("pages.how.description"));
}

export default async function VoxHowItWorks({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await requireVox((await params).locale);
  const t = voxT(locale);
  const pricing = await loadVoxPricing();
  return (
    <>
      <PageHead label={t("pages.how.rail")} title={t("pages.how.h1")} lede={t("pages.how.lede")} />
      <HowSection locale={locale} n={1} fig={1} maxAgents={pricing?.maxAgents ?? null} flush />
      <SettingsSection locale={locale} n={2} tabl={1} />
      <ModesSection locale={locale} n={3} />
      <ContractSection locale={locale} n={4} tabl={2} fig={2} />
      <EndBand locale={locale} />
    </>
  );
}
