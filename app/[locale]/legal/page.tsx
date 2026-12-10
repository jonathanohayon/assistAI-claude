import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Footer } from "@/components/marketing/Footer";
import { Nav } from "@/components/marketing/Nav";
import { SITE_HOSTING } from "@/content/site-hosting";
import { supportContact } from "@/lib/support-contact";

// aitamara.com's legal notice (« Mentions légales » / "Legal notice" /
// « מידע משפטי »), linked from the public footer, modelled on vox's
// (app/vox-site/[locale]/mentions-legales). Three sections, nothing else:
//   - the publisher: the approved sentence (messages Footer.publisher, the
//     same key the footer and vox's notice read);
//   - the contact: ONLY what the site already shows, the support WhatsApp
//     link (lib/support-contact.ts, SUPPORT_WHATSAPP, its own label);
//     no number set → no contact section (never an invented contact);
//   - the hosting: vox's sentence verbatim (content/site-hosting.ts), in the
//     locales its draft has (fr, en); none in he.
// No registration, tax or company number, no address, no phone shown.
// Static per locale (read at build, like the home's support link).
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Footer" });
  return { title: t("links.legal") };
}

const H2 = "font-display text-lg text-[var(--color-foreground)]";
const P = "mt-2 text-sm leading-relaxed text-[#334155]";

export default async function LegalNoticePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const footer = await getTranslations({ locale, namespace: "Footer" });
  const t = await getTranslations({ locale, namespace: "LegalNotice" });
  const contact = supportContact("reception", locale);
  const hosting = SITE_HOSTING[locale as keyof typeof SITE_HOSTING];
  return (
    <div className="flex min-h-screen flex-col bg-[var(--color-background)]">
      {/* No section links: this page isn't the home. */}
      <Nav nav={{ links: [], signupHref: "/signup" }} overLight />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 pb-20 pt-28 sm:px-6" data-legal-notice>
        <h1 className="font-display text-2xl tracking-tight text-[var(--color-foreground)] sm:text-3xl">{footer("links.legal")}</h1>
        <section className="mt-8">
          <h2 className={H2}>{t("publisherHeading")}</h2>
          <p className={P} data-legal-publisher>
            {footer("publisher")}
          </p>
        </section>
        {contact ? (
          <section className="mt-8">
            <h2 className={H2}>{t("contactHeading")}</h2>
            <p className={P}>
              <a href={contact.whatsappUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-[#0e7490] underline-offset-2 hover:underline" data-legal-contact>
                {contact.label}
              </a>
            </p>
          </section>
        ) : null}
        {hosting ? (
          <section className="mt-8">
            <h2 className={H2}>{t("hostingHeading")}</h2>
            <p className={P} data-legal-hosting>
              {hosting}
            </p>
          </section>
        ) : null}
      </main>
      <Footer anchorBase="/" />
    </div>
  );
}
