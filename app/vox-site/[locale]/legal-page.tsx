// V11: the three legal pages (footer). Each renders its text from the ONE
// content file (content/vox-legal.ts) and is EMPTY-STATE SAFE: a text not
// supplied yet (null: a publisher field it needs is unset in
// lib/vox-legal-config.ts; or nothing but blank paragraphs) shows only the
// placeholder sentence. Plain text only (headings, paragraphs, lists). The placeholder is noindex always;
// a real text follows SITE_INDEXABLE (voxLegalMetadata).
import type { Metadata } from "next";

import { voxT } from "@/components/vox/i18n";
import type { VoxLocale } from "@/components/vox/locales";
import { PageHead } from "@/components/vox/Section";
import { VOX_LEGAL, type VoxLegalContent, type VoxLegalPage, type VoxLegalText } from "@/content/vox-legal";

import { requireVox } from "./guard";
import { voxPageMetadata, voxPublicPageMetadata } from "./page-metadata";

/** The text to show, or null when the page must show the placeholder. */
export function voxLegalText(content: VoxLegalContent, page: VoxLegalPage, locale: VoxLocale): VoxLegalText | null {
  const text = content[page][locale];
  if (!text) return null;
  const sections = text.sections
    .map((s) => ({
      heading: s.heading?.trim() || undefined,
      paragraphs: s.paragraphs.map((p) => p.trim()).filter(Boolean),
      items: (s.items ?? []).filter((i) => (i.lead + i.text).trim()),
    }))
    .filter((s) => s.paragraphs.length > 0 || s.items.length > 0);
  return sections.length ? { sections } : null;
}

export function LegalContent({ locale, page, content = VOX_LEGAL }: { locale: VoxLocale; page: VoxLegalPage; content?: VoxLegalContent }) {
  const t = voxT(locale);
  const text = voxLegalText(content, page, locale);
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
                    {p}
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

export function legalPage(page: VoxLegalPage) {
  return async function VoxLegalRoute({ params }: { params: Promise<{ locale: string }> }) {
    const locale = await requireVox((await params).locale);
    return <LegalContent locale={locale} page={page} />;
  };
}
