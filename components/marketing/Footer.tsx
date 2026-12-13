"use client";

import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";

import { Logo } from "@/components/ui/Logo";

import { LEGAL_NOTICE_PATH } from "./legal-path";
import { PublisherSentence } from "@/components/marketing/PublisherSentence";

export function Footer({
  anchorBase = "",
  tagline,
}: {
  /** Prefix of the home-section links: "" on the home, "/" elsewhere (the
   *  sections live on the home page). */
  anchorBase?: string;
  /** The page's own one-line description; omitted = the home's (Footer.tagline). Set = the plain copyright line too. */
  tagline?: string;
} = {}) {
  const t = useTranslations("Footer");
  const locale = useLocale();

  const CATEGORIES = [
    {
      title: t("categories.product"),
      links: [
        { label: t("links.demo"), href: `${anchorBase}#demo` },
        { label: t("links.features"), href: `${anchorBase}#features` },
        { label: t("links.how"), href: `${anchorBase}#how` },
      ],
    },
    {
      title: t("categories.account"),
      links: [
        { label: t("links.login"), href: "/login" },
        { label: t("links.dashboard"), href: "/dashboard" },
      ],
    },
    {
      title: t("categories.industries"),
      links: [
        { label: t("links.medical"), href: `${anchorBase}#industries` },
        { label: t("links.beauty"), href: `${anchorBase}#industries` },
        { label: t("links.barbers"), href: `${anchorBase}#industries` },
      ],
    },
  ];

  return (
    <footer className="relative border-t border-white/40 bg-white/40 backdrop-blur">
      <div className="mx-auto w-full max-w-6xl px-6 py-14">
        <div className="grid grid-cols-2 gap-10 md:grid-cols-4">
          <div className="col-span-2">
            <Logo />
            <p className="mt-4 max-w-xs text-sm leading-relaxed text-[#475569]">
              {tagline ?? t("tagline")}
            </p>
          </div>
          {CATEGORIES.map((cat) => (
            <div key={cat.title}>
              <p className="text-xs font-semibold uppercase tracking-widest text-[#be185d]">
                {cat.title}
              </p>
              <ul className="mt-4 space-y-2.5">
                {cat.links.map((l) => (
                  <li key={l.label}>
                    <Link
                      href={l.href}
                      className="text-sm text-[#475569] transition-colors hover:text-[#18181b]"
                    >
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="mt-12 flex flex-wrap items-center justify-between gap-4 border-t border-[#e2e8f0] pt-6 text-xs text-[#475569]">
          {/* A page with its own line (the landing pages) also gets the plain copyright: the home's names the receptionist. */}
          <p>{t(tagline ? "copyrightPlain" : "copyright", { year: new Date().getFullYear() })}</p>
          {/* The publisher (legal mention, approved wording) and the legal notice: same weight as the copyright. */}
          <p data-footer-publisher>
            <PublisherSentence sentence={t("publisher")} />
          </p>
          <Link href={`/${locale}${LEGAL_NOTICE_PATH}`} className="transition-colors hover:text-[#18181b]" data-footer-legal>
            {t("links.legal")}
          </Link>
        </div>
      </div>
    </footer>
  );
}
