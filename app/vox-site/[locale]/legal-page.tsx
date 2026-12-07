// V11: the three legal pages (footer). Each renders its text from the ONE
// content file (content/vox-legal.ts) and is EMPTY-STATE SAFE: a text not
// supplied yet (null: a publisher field it needs is unset in
// lib/vox-legal-config.ts; or nothing but blank paragraphs) shows only the
// placeholder sentence. Plain text only (headings, paragraphs, lists). The
// placeholder is noindex always; a real text follows SITE_INDEXABLE
// (voxLegalMetadata). The one link: « Nous écrire » in a `contact` section,
// to the LIVE support contact (lib/support-contact.ts, the WhatsApp; the
// e-mail too where the section allows it), plain text while none is set.
import type { Metadata } from "next";
import type { ReactNode } from "react";

import { voxT } from "@/components/vox/i18n";
import type { VoxLocale } from "@/components/vox/locales";
import { PageHead } from "@/components/vox/Section";
import { voxSupportHref, type VoxSupportContacts } from "@/components/vox/support";
import type { VoxPricing } from "@/components/vox/pricing";
import {
  VOX_LEGAL,
  VOX_LEGAL_CONTACT_LABEL,
  VOX_LEGAL_TEXTS,
  voxLegalContent,
  type VoxLegalContent,
  type VoxLegalPage,
  type VoxLegalSection,
  type VoxLegalText,
} from "@/content/vox-legal";
import { supportWhatsappUrl } from "@/lib/support-contact";
import { VOX_LEGAL_CONFIG } from "@/lib/vox-legal-config";
import { voxSupportEmail } from "@/lib/vox-support-email";

import { requireVox } from "./guard";
import { voxPageMetadata, voxPublicPageMetadata } from "./page-metadata";
import { loadVoxPricing } from "./pricing-source";

/** The text to show, or null when the page must show the placeholder. */
export function voxLegalText(content: VoxLegalContent, page: VoxLegalPage, locale: VoxLocale): VoxLegalText | null {
  const text = content[page][locale];
  if (!text) return null;
  const sections = text.sections
    .map((s) => ({
      heading: s.heading?.trim() || undefined,
      paragraphs: s.paragraphs.map((p) => p.trim()).filter(Boolean),
      items: (s.items ?? []).filter((i) => (i.lead + i.text).trim()),
      contact: s.contact,
    }))
    .filter((s) => s.paragraphs.length > 0 || s.items.length > 0);
  return sections.length ? { sections } : null;
}

const NO_CONTACT: VoxSupportContacts = { email: null, waUrl: null };

type ContactLink = { href: string; whatsapp: boolean };

/** A section's « Nous écrire » link (the WhatsApp first), or null (no link) while its contact is unset. */
export function voxLegalContactLink(kind: VoxLegalSection["contact"], contact: VoxSupportContacts, subject: string): ContactLink | null {
  if (!kind) return null;
  if (contact.waUrl) return { href: contact.waUrl, whatsapp: true };
  const mail = kind === "any" ? voxSupportHref(subject, contact.email) : null;
  return mail ? { href: mail, whatsapp: false } : null;
}

/** A paragraph, its quoted « Nous écrire » label turned into the link when there is one. */
function withContact(p: string, locale: VoxLocale, link: ContactLink | null): ReactNode {
  const { open, words, close } = VOX_LEGAL_CONTACT_LABEL[locale];
  const at = link ? p.indexOf(open + words + close) : -1;
  if (!link || at < 0) return p;
  const { href } = link;
  return (
    <>
      {p.slice(0, at + open.length)}
      {link.whatsapp ? (
        <a className="vx-lnk" href={href} target="_blank" rel="noopener noreferrer" data-support-wa>
          {words}
        </a>
      ) : (
        <a className="vx-lnk" href={href} data-support>
          {words}
        </a>
      )}
      {p.slice(at + open.length + words.length)}
    </>
  );
}

export function LegalContent({
  locale,
  page,
  content = VOX_LEGAL,
  contact = NO_CONTACT,
}: {
  locale: VoxLocale;
  page: VoxLegalPage;
  content?: VoxLegalContent;
  /** The live support contacts (the page's server builds them); none → no link. */
  contact?: VoxSupportContacts;
}) {
  const t = voxT(locale);
  const text = voxLegalText(content, page, locale);
  const subject = t("start.ask.subject");
  return (
    <div data-vox-legal={page} data-legal-state={text ? "text" : "placeholder"}>
      <PageHead label={t(`shell.footer.legalLabel`)} title={t(`legal.pages.${page}.h1`)} />
      <div className="vx-wrap vx:pb-13">
        <div className="vx-grid">
          {text ? (
            text.sections.map((s, i) => (
              <section key={i} className="vx-intro">
                {s.heading ? <h2 className="vx:text-h3 vx:m-0 vx:mb-4">{s.heading}</h2> : null}
                {s.paragraphs.map((p, j) => (
                  <p key={j} className="vx:m-0 vx:mt-4 vx:first:mt-0">
                    {withContact(p, locale, voxLegalContactLink(s.contact, contact, subject))}
                  </p>
                ))}
                {s.items?.length ? (
                  <ul className="vx:m-0 vx:mt-4 vx:first:mt-0 vx:ps-6 vx:list-disc">
                    {s.items.map((item, j) => (
                      <li key={j} className="vx:mt-2 vx:first:mt-0">
                        <em>{item.lead}</em>
                        {item.text}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </section>
            ))
          ) : (
            <p className="vx-intro" data-legal-placeholder>
              {t("legal.placeholder")}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

type Env = Record<string, string | undefined>;

/**
 * A legal page's metadata. The placeholder (no real text in this locale) is
 * noindex ALWAYS; a real text is a PUBLIC page: indexable only when
 * SITE_INDEXABLE names vox (Task G, voxPublicPageMetadata).
 */
export function voxLegalMetadata(page: VoxLegalPage, locale: VoxLocale, content: VoxLegalContent = VOX_LEGAL, env: Env = process.env): Metadata {
  const t = voxT(locale);
  const title = t(`legal.pages.${page}.title`);
  const description = t(`legal.pages.${page}.description`);
  return voxLegalText(content, page, locale) ? voxPublicPageMetadata(title, description, env) : voxPageMetadata(title, description);
}

export function legalMetadata(page: VoxLegalPage) {
  return async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
    const locale = await requireVox((await params).locale);
    return voxLegalMetadata(page, locale);
  };
}

/**
 * A legal page's route. The terms read the SAME price source as /tarifs
 * (pricing-source.ts loadVoxPricing, per request): its § 3 / § 4 figures are
 * the catalogue in force; a failed read → /tarifs' « unavailable » sentence.
 */
export function legalPage(page: VoxLegalPage, loadPricing: () => Promise<VoxPricing | null> = () => loadVoxPricing()) {
  return async function VoxLegalRoute({ params }: { params: Promise<{ locale: string }> }) {
    const locale = await requireVox((await params).locale);
    const content = page === "terms" ? voxLegalContent(VOX_LEGAL_CONFIG, VOX_LEGAL_TEXTS, await loadPricing()) : VOX_LEGAL;
    return <LegalContent locale={locale} page={page} content={content} contact={{ email: voxSupportEmail(), waUrl: supportWhatsappUrl("vox", locale) }} />;
  };
}
