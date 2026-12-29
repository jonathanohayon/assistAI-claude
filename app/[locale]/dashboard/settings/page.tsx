import { eq } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";

import { auth } from "@/auth";
import { Link } from "@/i18n/navigation";
import { db } from "@/lib/db";
import { phoneNumbers, users } from "@/lib/db/schema";
import { displayTimeZone } from "@/lib/display-timezone";
import { paidTimeLeft } from "@/lib/paid-time-left";
import { getLocalizedPlan } from "@/lib/plan-i18n";
import type { Site } from "@/lib/sites";

import { RoleRow, SubscriptionLine } from "./account-lines";
import { AgentUrlCard } from "./agent-url-section";
import { ApiKeyCard } from "./api-key-section";
import { DeleteAccountSection } from "./delete-account-section";
import { PasswordSection } from "./password-section";
import { DeveloperModeSwitch } from "@/components/bricks/DeveloperModeSwitch";

export const dynamic = "force-dynamic";

export default async function SettingsPage(props: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await props.params;
  const session = await auth();
  if (!session?.user?.id) redirect(`/${locale}/login`);

  const [me] = await db
    .select()
    .from(users)
    .where(eq(users.id, session.user.id))
    .limit(1);
  if (!me) redirect(`/${locale}/login`);

  if (!me.emailVerified) {
    redirect(`/${locale}/verify-email?email=${encodeURIComponent(me.email)}`);
  }

  const numbers = await db
    .select()
    .from(phoneNumbers)
    .where(eq(phoneNumbers.userId, me.id));

  const plan = getLocalizedPlan(locale, me.subscriptionPlan);
  const isAdmin = me.role === "admin";

  const t = await getTranslations({ locale, namespace: "DashboardSettings" });
  const tBilling = await getTranslations({ locale, namespace: "DashboardBilling" });
  const dateLocale = locale === "he" ? "he-IL" : locale === "en" ? "en-US" : "fr-FR";

  // The paid time still ahead, for the deletion's confirmation; the day in the account's zone.
  const paidUntil = paidTimeLeft(me, new Date());
  const paidUntilDay = paidUntil
    ? paidUntil.toLocaleDateString(dateLocale, { day: "numeric", month: "long", year: "numeric", timeZone: displayTimeZone({ timeZone: me.timeZone, site: me.site as Site }) })
    : null;

  return (
    <main>
      <section className="mx-auto w-full max-w-3xl px-4 pt-6 sm:px-6 sm:pt-10">
        <p className="text-xs font-semibold uppercase tracking-widest text-[var(--color-primary)]">
          {t("header")}
        </p>
        <h1 className="mt-2 font-display text-3xl tracking-tight text-[var(--color-foreground)] sm:text-4xl">
          {t("title")}
        </h1>
        <p className="mt-3 text-sm text-[var(--color-muted-foreground)]">
          {t("subtitle")}
        </p>
      </section>

      <section className="mx-auto w-full max-w-3xl space-y-5 px-4 py-8 sm:px-6 sm:py-10">
        {/* Profil */}
        <div className="rounded-2xl border border-[var(--color-border)] bg-white p-5 shadow-sm sm:p-6">
          <h2 className="font-display text-lg text-[var(--color-foreground)]">
            {t("profileSection")}
          </h2>
          <dl className="mt-4 space-y-3 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-[var(--color-muted-foreground)]">{t("profileEmail")}</dt>
              <dd className="min-w-0 text-right font-medium text-[var(--color-foreground)] [overflow-wrap:anywhere]">
                {me.email}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-[var(--color-muted-foreground)]">{t("profileName")}</dt>
              <dd className="text-right text-[var(--color-foreground)]">
                {me.displayName || "—"}
              </dd>
            </div>
            <RoleRow role={me.role} label={t("profileRole")} />
            <div className="flex justify-between gap-4">
              <dt className="text-[var(--color-muted-foreground)]">
                {t("profileSignup")}
              </dt>
              <dd className="text-right text-[var(--color-foreground)]">
                {new Date(me.createdAt).toLocaleDateString(dateLocale, {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                })}
              </dd>
            </div>
          </dl>
        </div>

        {/* Mot de passe — utile surtout pour les comptes Google sans mdp. */}
        <div className="rounded-2xl border border-[var(--color-border)] bg-white p-5 shadow-sm sm:p-6">
          <h2 className="font-display text-lg text-[var(--color-foreground)]">
            {t("passwordSection")}
          </h2>
          <p className="mt-1 text-xs text-[var(--color-muted-foreground)]">
            {t("passwordDesc")}
          </p>
          <PasswordSection hasPassword={me.passwordHash !== ""} />
        </div>

        {/* Display: account-level developer mode (shared by every brick). */}
        <div className="rounded-2xl border border-[var(--color-border)] bg-white p-5 shadow-sm sm:p-6">
          <h2 className="font-display text-lg text-[var(--color-foreground)]">
            {t("developerSection")}
          </h2>
          <div className="mt-4">
            <DeveloperModeSwitch />
          </div>
        </div>

        {/* Abonnement */}
        <div className="rounded-2xl border border-[var(--color-border)] bg-white p-5 shadow-sm sm:p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="font-display text-lg text-[var(--color-foreground)]">
                {t("subscriptionSection")}
              </h2>
              <SubscriptionLine currentPlanLabel={t("currentPlan")} planName={plan.name} status={me.subscriptionStatus} statusWord={(k) => tBilling(k)} />
            </div>
            <Link
              href="/dashboard/billing"
              className="whitespace-nowrap rounded-full bg-[var(--color-foreground)] px-4 py-2 text-xs font-medium text-white hover:bg-[var(--color-primary)]"
            >
              {t("manageButton")}
            </Link>
          </div>
        </div>

        {/* Numéros */}
        {numbers.length > 0 && (
          <div className="rounded-2xl border border-[var(--color-border)] bg-white p-5 shadow-sm sm:p-6">
            <h2 className="font-display text-lg text-[var(--color-foreground)]">
              {t("phoneNumbersSection")}
            </h2>
            <ul className="mt-3 space-y-1.5 text-sm">
              {numbers.map((n) => (
                <li
                  key={n.id}
                  className="inline-flex items-center gap-2 rounded-full bg-[var(--color-muted)] px-3 py-1 font-mono text-xs"
                >
                  <span dir="ltr">{n.phoneNumber}</span>
                  {n.label && (
                    <span className="text-[var(--color-muted-foreground)]">
                      · {n.label}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* API key for the public v1 API. Level-3 content: rendered only in
            developer mode (admins always). */}
        <ApiKeyCard isAdmin={isAdmin} />

        {/* The agent's public URL (AgentUrl.title: using the Tamara agent
            from the customer's own phone system), level-3 like the API key:
            rendered only in developer mode (admins always). Anchor:
            #agent-url. Moved here from "Connecter vos agents" (VP, 23/11).
            Never for a leads account (its routes answer 404). */}
        <AgentUrlCard isAdmin={isAdmin} site={me.site} />

        {/* Danger zone */}
        <div className="rounded-2xl border border-red-200 bg-red-50/50 p-5 shadow-sm sm:p-6">
          <h2 className="font-display text-lg text-red-900">{t("dangerZone")}</h2>
          <p className="mt-1 text-sm text-red-800/80">
            {t("dangerDesc")}
          </p>
          {/* VP 18/12: what survives a deletion, in its own smaller, muted paragraph, so the warning above
              ends on « Action irréversible. » (text-xs = the page's small size; slate-600 ≥ 4.5:1 here). */}
          <p className="mt-2 text-xs text-slate-600" data-danger-kept>
            {t("dangerKept")}
          </p>
          {isAdmin ? (
            <p className="mt-4 rounded-lg bg-white/60 px-3 py-2 text-xs text-red-800 ring-1 ring-inset ring-red-200">
              {t("adminCannotDelete")}
            </p>
          ) : (
            <DeleteAccountSection email={me.email} paidUntilDay={paidUntilDay} />
          )}
        </div>
      </section>
    </main>
  );
}
