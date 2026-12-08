import type { Metadata } from "next";

import { voxT } from "@/components/vox/i18n";
import { supportWhatsappUrl } from "@/lib/support-contact";
import { voxSupportEmail } from "@/lib/vox-support-email";

import { requireVox } from "../guard";
import { withVoxAlternates } from "../indexed-metadata";
import { voxPublicPageMetadata } from "../page-metadata";
import { HelpContent } from "./HelpContent";

// V3: the vox public help (/<locale>/aide on the vox host). Signed out, no
// account, no database read. Indexable only when SITE_INDEXABLE names vox (Task G),
// with its own per-locale title and description. Metadata is guarded like
// the home's, so a direct /vox-site request never leaks the title.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const locale = await requireVox((await params).locale);
  const t = voxT(locale);
  // Task G: a PUBLIC page (SITE_INDEXABLE decides, page-metadata.ts).
  return withVoxAlternates(voxPublicPageMetadata("help", t("help.meta.title"), t("help.meta.description")), "help", locale);
}

export default async function VoxHelpPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await requireVox((await params).locale);
  return <HelpContent locale={locale} supportEmail={voxSupportEmail()} supportUrl={supportWhatsappUrl("vox", locale)} />;
}
