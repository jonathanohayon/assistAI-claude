import type { Metadata } from "next";

import { voxT } from "@/components/vox/i18n";
import { VoxMotion } from "@/components/vox/motion/VoxMotion";
import { PageHead } from "@/components/vox/Section";
import { ContractSection, ModesSection, SettingsSection, TimingSection } from "@/components/vox/sections";

import { requireVox } from "../guard";
import { withVoxAlternates } from "../indexed-metadata";
import { voxPublicPageMetadata } from "../page-metadata";

// V2: "/fonctionnement", the FULL technical half of C3: the settings sheet,
// the two roles, the HTTP contract and the time limits. The landing only
// carries short versions of these, with links here. This page owns its h1.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const locale = await requireVox((await params).locale);
  const t = voxT(locale);
  return withVoxAlternates(voxPublicPageMetadata("how", t("pages.how.title"), t("pages.how.description")), "how", locale);
}

export default async function VoxHowItWorks({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await requireVox((await params).locale);
  const t = voxT(locale);
  return (
    <>
      <PageHead label={t("pages.how.rail")} title={t("pages.how.h1")} lede={t("pages.how.lede")} />
      <SettingsSection locale={locale} n={1} tabl={1} />
      <ModesSection locale={locale} n={2} />
      <ContractSection locale={locale} n={3} tabl={2} />
      <TimingSection locale={locale} n={4} tabl={3} />
      {/* J2: the motion layer (renders nothing on the server; reduced motion = this static page). */}
      <VoxMotion />
    </>
  );
}
