import { eq } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { Suspense, type ReactNode } from "react";
import { notFound, redirect } from "next/navigation";

import { auth } from "@/auth";
import { EmailUnverifiedGuard } from "@/components/EmailUnverifiedGuard";
import { GoogleConnectNoticeFromUrl } from "@/components/GoogleConnectNotice";
import { isVoxLocale } from "@/components/vox/locales";
import { companyName } from "@/lib/business";
import { db } from "@/lib/db";
import { agentConfigs, phoneNumbers, users } from "@/lib/db/schema";
import { getAccountDoor } from "@/lib/door";
import { onboardingScreen, previewHref } from "@/lib/onboarding-route";
import { LEADS_ONBOARDING_NEXT, onboardingPageFor } from "@/lib/onboarding-site";
import { accountProducts } from "@/lib/products";
import { publicOffer } from "@/lib/public-offer";
import { siteHostMap } from "@/lib/site-resolve";
import { siteOrigin } from "@/lib/sites";
import { TRIAL_COPY_VALUES } from "@/lib/trial-copy";

import { DoorWelcome } from "./door-welcome";
import { OnboardingHeader } from "./onboarding-header";
import { WizardCard } from "./wizard-card";

export const dynamic = "force-dynamic";

type Language = "fr" | "he" | "en";

export default async function OnboardingPage(props: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { locale } = await props.params;
  const session = await auth();
  if (!session?.user?.id) redirect(`/${locale}/login`);

  // Email verification gate : bouncer si pas encore verify.
  const [meCheck] = await db
    .select({ email: users.email, emailVerified: users.emailVerified, site: users.site })
    .from(users)
    .where(eq(users.id, session.user.id))
    .limit(1);
  // SITE6: this wizard buys a reception number; it is for reception accounts
  // only. A vox account goes to the vox site (its number comes with its first
  // agent, B5); a leads account (SITE10) buys nothing and goes straight to
  // the campaigns dashboard (its e-mail gate is the dashboard layout's).
  const page = onboardingPageFor(meCheck?.site);
  if (page === "vox") {
    const origin = siteOrigin("vox", siteHostMap());
    if (!origin) notFound();
    redirect(`${origin}/${isVoxLocale(locale) ? locale : "fr"}`);
  }
  if (page === "leads") redirect(`/${locale}${LEADS_ONBOARDING_NEXT}`);
  if (meCheck && !meCheck.emailVerified) {
    redirect(`/${locale}/verify-email?email=${encodeURIComponent(meCheck.email)}`);
  }

  const [existing] = await db
    .select()
    .from(phoneNumbers)
    .where(eq(phoneNumbers.userId, session.user.id))
    .limit(1);

  if (existing) {
    // The Google OAuth callback's default return is /onboarding: keep its
    // failure status (our fixed value only) so the dashboard says what
    // happened (components/GoogleConnectNotice.tsx).
    const google = (await props.searchParams)?.google;
    redirect(google === "error" ? "/dashboard?google=error" : "/dashboard");
  }

  // Prefill: the company name and the agent's main language.
  const [config] = await db
    .select({ primaryLanguage: agentConfigs.primaryLanguage, business: agentConfigs.business })
    .from(agentConfigs)
    .where(eq(agentConfigs.userId, session.user.id))
    .limit(1);

  // defaultCountry : hébreu → Israël, sinon France.
  const defaultCountry: "FR" | "IL" = locale === "he" ? "IL" : "FR";

  // initialLanguage : préférence agent si définie, sinon mappée sur la locale,
  // sinon fr.
  const isLang = (v: string | null | undefined): v is Language =>
    v === "fr" || v === "he" || v === "en";
  const initialLanguage: Language = isLang(config?.primaryLanguage)
    ? config!.primaryLanguage
    : isLang(locale)
      ? locale
      : "fr";

  // Only a name the owner already gave (the company sheet), never
  // users.display_name: a Google sign-up puts the person's own name there, and
  // left untouched it would be said to callers as the company's.
  const initialCompanyName = companyName(config?.business);

  const t = await getTranslations({ locale, namespace: "Onboarding" });

  // The door decides the first screen (lib/onboarding-route.ts). Reception,
  // no door, or a usable product: the wizard, exactly as before. A sales or
  // connect door whose product is not usable yet: the welcome screen, and no
  // number is searched or bought unless the account opens the wizard itself.
  const door = await getAccountDoor(session.user.id);
  let welcome: ReactNode = null;
  if (door !== "reception" && onboardingScreen(door, publicOffer().available) === "welcome") {
    const { notifyRequested } = await accountProducts(session.user.id);
    welcome = (
      <DoorWelcome
        door={door}
        previewHref={previewHref(door)}
        notifyRecorded={notifyRequested.includes(door)}
        initialCompanyName={initialCompanyName}
        initialLanguage={isLang(locale) ? locale : "fr"}
        defaultCountry={defaultCountry}
        email={session.user.email}
        trialLabel={t("trialLabel", TRIAL_COPY_VALUES)}
        voxHref={siteOrigin("vox", siteHostMap())}
      />
    );
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center px-4 py-12">
      {/* #537's client backstop: an API 403 email_unverified → verification. */}
      <EmailUnverifiedGuard site="reception" locale={locale} email={meCheck?.email ?? session.user.email} />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10 gradient-mesh"
      />

      <div className="w-full max-w-2xl">
        {/* ?google=error from the OAuth callback: our sentence, never Google's text (W1). */}
        <Suspense fallback={null}>
          <GoogleConnectNoticeFromUrl className="mb-4" />
        </Suspense>
        {welcome ?? (
          <>
            <OnboardingHeader
              email={session.user.email}
              trialLabel={t("trialLabel", TRIAL_COPY_VALUES)}
            />
            <WizardCard
              sectionHeader={t("sectionHeader")}
              title={t("title")}
              subtitle={t("subtitle")}
              initialLanguage={initialLanguage}
              initialCompanyName={initialCompanyName}
              defaultCountry={defaultCountry}
            />
          </>
        )}
      </div>
    </main>
  );
}
