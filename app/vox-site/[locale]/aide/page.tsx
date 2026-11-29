import type { Metadata } from "next";

import { voxT } from "@/components/vox/i18n";

import { requireVox } from "../guard";
import { HelpContent } from "./HelpContent";

// V3: the vox public help (/<locale>/aide on the vox host). Signed out, no
// account, no database read. noindex until launch (as the whole vox tree),
// with its own per-locale title and description. Metadata is guarded like
// the home's, so a direct /vox-site request never leaks the title.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const locale = await requireVox((await params).locale);
  const t = voxT(locale);
  return { title: t("help.meta.title"), description: t("help.meta.description"), robots: { index: false, follow: false } };
}

export default async function VoxHelpPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await requireVox((await params).locale);
  return <HelpContent locale={locale} />;
}
