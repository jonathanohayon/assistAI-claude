import type { Metadata } from "next";

import type { VoxBillingQuery } from "@/components/vox/billing-order";
import { voxT } from "@/components/vox/i18n";

import { requireVox } from "../../guard";
import { voxPageMetadata } from "../../page-metadata";
import { renderBillingPage } from "../billing-render";
import { defaultVoxBillingDeps } from "../billing-source";

// V9: "/compte/facturation", the account's billing, READ-ONLY while online
// payment is closed. Behind the vox session (no session → /connexion).
// Rendered per request: every read is the server's (billing-source.ts); the
// product-orders switch reaches the page as V2's boolean. noindex like every
// vox page.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const locale = await requireVox((await params).locale);
  const t = voxT(locale);
  return voxPageMetadata(t("account.meta.billingTitle"), t("account.meta.billingDescription"));
}

export default async function VoxBillingPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<VoxBillingQuery> }) {
  // The query: the return from the payment page (?paid=1, ?payment=failed | cancelled), a question the server answers.
  return renderBillingPage((await params).locale, await defaultVoxBillingDeps(), undefined, await searchParams);
}
