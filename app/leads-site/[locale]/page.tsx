import type { Metadata } from "next";
import Link from "next/link";

import { leadsT } from "@/components/leads/i18n";
import { leadsHref } from "@/components/leads/routes";

import { requireLeads } from "./guard";
import { leadsPageMetadata } from "./page-metadata";

// H: the leads landing SKELETON (placeholder until the leads design): one
// h1, one lede, one sign-in link. No claim, no figure, no price.
//
// The dashboard will plug in behind the sign-in (not built): it reads
// GET /api/dashboard/leads → { site, dispatchMode: "off" | "dry" | "on",
// sales, nav }; the menu is sales + billing + settings only; in off / dry the
// sales base purchase answers 409 sales_not_open (shown as "aperçu"), and a
// test call without a caller id answers 409 no_caller_id.
//
// Metadata is guarded too: Next resolves a page's metadata even when the
// layout answers 404, so a static title would leak into the 404 payload.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const locale = await requireLeads((await params).locale);
  const t = leadsT(locale);
  return leadsPageMetadata(t("meta.title"), t("meta.description"));
}

export default async function LeadsHome({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await requireLeads((await params).locale);
  const t = leadsT(locale);
  return (
    <section className="ld-wrap ld-hero">
      <h1 className="ld-h1">{t("home.title")}</h1>
      <p className="ld-lede">{t("home.lede")}</p>
      <Link className="ld-btn" href={leadsHref(locale, "login")}>
        {t("home.login")}
      </Link>
    </section>
  );
}
