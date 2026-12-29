import { eq } from "drizzle-orm";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";

import NextLink from "next/link";

import { auth, signOut } from "@/auth";
import { AuroraBackground } from "@/components/AuroraBackground";
import { EmailUnverifiedGuard } from "@/components/EmailUnverifiedGuard";
import { IdleWatcher } from "@/components/IdleWatcher";
import { LocaleSwitcher } from "@/components/marketing/LocaleSwitcher";
import { Logo } from "@/components/ui/Logo";
import { Link } from "@/i18n/navigation";
import { signupTrialSecondsUsed } from "@/lib/agent/session-config/trial-gate";
import { dashboardGateKind } from "@/lib/dashboard-gate";
import { db } from "@/lib/db";
import { displayTimeZone } from "@/lib/display-timezone";
import { resolveDoor } from "@/lib/door";
import { expiredGraceState, expiredGraceView } from "@/lib/expired-grace";
import { TestAccountActionProvider } from "@/components/live-test/test-account-action";
import { graceAction, graceEndsLabel, testAccountAction, type GraceLocale } from "@/lib/grace-banner";
import { isSite } from "@/lib/sites";
import { users } from "@/lib/db/schema";
import { featuresForPlan } from "@/lib/plan-features";
import { getPlanFeatureMatrix } from "@/lib/plan-features-storage";
import { planCheckoutAllowed, planCheckoutMode } from "@/lib/plan-checkout-switch";
import { trialDeferredFrom, trialReusedFrom } from "@/lib/trial-history";
import { getPlanPricingMap } from "@/lib/plan-pricing-storage";
import { DEFAULT_PLAN_KEY, isValidPlanKey } from "@/lib/plans";
import {
  accountTrialApplies,
  TRIAL_PAUSED_STATUS,
  TRIAL_SECONDS_LIMIT,
  TRIAL_WARNING_BEFORE_END_MS,
} from "@/lib/trial";
import { TRIAL_END_COPY_VALUES } from "@/lib/trial-copy";

import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { navBlocks } from "@/lib/dashboard-nav";
import { accountProductNav } from "@/lib/product-gates";
import { hasRecentOrder } from "@/lib/recent-order";
import { UserMenu } from "./user-menu";
import { TrialExpiredGate } from "./billing/trial-expired-gate";
import { GraceBanner } from "./grace-banner";
import { HideWhilePaymentHeld } from "./hide-while-payment-held";
import { billingPlanCards } from "./billing/plan-cards";
import { TrialSupportLink } from "./trial-support-link";
import { WhatsappPlanBanner } from "./whatsapp-plan-banner";
import { supportWhatsappUrl } from "@/lib/support-contact";
import { ConnectGoogleLink } from "@/components/ConnectGoogleLink";
import { GoogleConnectNoticeFromUrl } from "@/components/GoogleConnectNotice";
import { FullMessagesProvider } from "@/components/i18n/FullMessagesProvider";

/**
 * "Sarah Cohen" → "SC" · "salon@prestige.com" → "S" · "" → "?"
 * Affiché dans l'avatar du UserMenu en lieu et place d'une vraie photo.
 */
function getInitials(
  displayName: string | null | undefined,
  email: string | null | undefined,
): string {
  const name = (displayName ?? "").trim();
  if (name) {
    const parts = name.split(/\s+/).slice(0, 2);
    return (
      parts
        .map((p) => p[0] ?? "")
        .join("")
        .toUpperCase() || "?"
    );
  }
  const e = (email ?? "").trim();
  return (e[0] ?? "?").toUpperCase();
}

/**
 * Trial countdown banner data. Null when the user is not trialing. Returns
 * whole days left (when at least one) or an "Xh Ymin" label for the last day,
 * the call minutes left, and an urgency level: critical in the last 2 days
 * (when the warning email goes out) or under 10 call minutes.
 */
function computeTrialCountdown(
  me:
    | {
        trialEndsAt: Date | string | null;
        subscriptionStatus: string | null;
      }
    | undefined,
  trialSecondsUsed = 0,
):
  | {
      expired: boolean;
      daysLeft: number;
      timeLabel: string;
      callMinutesLeft: number;
      urgency: "normal" | "critical";
    }
  | null {
  if (!me?.trialEndsAt) return null;
  if (me.subscriptionStatus !== "trialing") return null;
  const ms = new Date(me.trialEndsAt).getTime() - Date.now();
  // Call minutes left on the trial quota. On arrondit au
  // supérieur pour ne pas afficher "0 min" tant qu'il reste des secondes.
  const callMinutesLeft = Math.max(
    0,
    Math.ceil((TRIAL_SECONDS_LIMIT - trialSecondsUsed) / 60),
  );
  // Épuisé au PREMIER atteint : temps OU minutes (cohérent avec
  // isTrialExhausted côté api/agent/config).
  if (ms <= 0 || trialSecondsUsed >= TRIAL_SECONDS_LIMIT) {
    return { expired: true, daysLeft: 0, timeLabel: "", callMinutesLeft: 0, urgency: "critical" };
  }
  const totalMinutes = Math.floor(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const timeLabel =
    hours > 0
      ? `${hours}h${minutes > 0 ? ` ${minutes}min` : ""}`
      : `${minutes} min`;
  const daysLeft = Math.floor(ms / (24 * 60 * 60 * 1000));
  const urgency =
    ms <= TRIAL_WARNING_BEFORE_END_MS || callMinutesLeft <= 10 ? "critical" : "normal";
  return { expired: false, daysLeft, timeLabel, callMinutesLeft, urgency };
}

type DashboardLayoutProps = {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
};

// Dashboard client components read namespaces that public pages don't ship
// (see i18n/public-namespaces), so the whole dashboard tree gets them all.
export default function DashboardLayout(props: DashboardLayoutProps) {
  return (
    <FullMessagesProvider>
      <DashboardShell {...props} />
    </FullMessagesProvider>
  );
}

async function DashboardShell({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const session = await auth();
  if (!session?.user?.id) redirect(`/${locale}/login`);

  const [me] = await db
    .select()
    .from(users)
    .where(eq(users.id, session.user.id))
    .limit(1);

  if (me && !me.emailVerified) {
    redirect(`/${locale}/verify-email?email=${encodeURIComponent(me.email)}`);
  }

  // Trial countdown — shown as a banner above the page. Pour un tenant en
  // essai, on lit aussi les minutes d'appels consommées (quota 60 min) afin
  // d'afficher les minutes restantes en plus du temps.
  let trialSecondsUsed = 0;
  if (me?.subscriptionStatus === "trialing") {
    // The gate's ONE count (since the latest admin fresh trial, else all time).
    trialSecondsUsed = await signupTrialSecondsUsed(me);
  }
  // SITE10: the account trial's banner and gate are for the sites it applies
  // to (lib/trial.ts accountTrialApplies): a leads account's one trial is its
  // sales trial, served by GET /api/dashboard/leads (lib/leads-dashboard.ts).
  const accountTrial = accountTrialApplies(me?.site);
  const trial = accountTrial ? computeTrialCountdown(me, trialSecondsUsed) : null;

  // Essai terminé et compte non payé → gate bloquant (choix formule + CB).
  // Les admins n'y sont jamais soumis. The decision and its variant live in
  // lib/dashboard-gate.ts (dashboardGateKind): an EXPIRED paid account gets no
  // gate during its grace (lib/expired-grace.ts), the "subscription" gate
  // after it; a trial keeps today's rule (currentPeriodWindow), "trial".
  const gateKind = accountTrial ? dashboardGateKind(me, new Date()) : null;
  const trialOver = gateKind !== null;
  const gatePricing = trialOver ? await getPlanPricingMap() : null;
  // The gate asks « did you just pay? », as the billing page does (lib/payment-return-state.ts).
  const recentOrder = trialOver ? await hasRecentOrder(session.user.id).catch(() => false) : false;
  // The expired-subscription grace (lib/expired-grace.ts, the call gate's own
  // rule) for the OWNER BANNER: { inGrace, graceEndsAt (ISO), refused } and
  // the zone to show graceEndsAt in (the account's display zone). Data only:
  // the banner itself is the FE's (rendered from this field).
  const expiredGrace = me
    ? {
        ...expiredGraceView(expiredGraceState(me, new Date())),
        timeZone: displayTimeZone({ timeZone: me.timeZone, site: isSite(me.site) ? me.site : "reception" }),
      }
    : null;
  // PLAN_CHECKOUT (lib/plan-checkout-switch.ts) decided HERE: the gate only
  // gets the boolean, never the env.
  const planCheckoutOpen = planCheckoutAllowed(planCheckoutMode(), me?.role === "admin");
  // #562 / VP 07/12: a returning e-mail's account (users.trial_reused_at, on
  // the SAME row read above: lib/trial-history.ts trialReusedFrom, the vox
  // pages' rule) never had a trial: its ended banner says so instead of
  // trialExpired / trialExpiredClosed.
  // VP 17/12: a DEFERRED account (users.trial_deferred_at, the same row:
  // lib/trial-history.ts trialDeferredFrom; the history could not be asked at
  // verification) is paused with its trial not started: { cause } | null, for
  // the owner's line (FE). Server-side only (never sent to the browser as
  // is); it is never « already used »: the reused banner is off for it.
  const trialDeferred = me ? trialDeferredFrom(me) : null;
  const trialReusedBanner = !!me && trialDeferred === null && trialReusedFrom(me);
  // The support WhatsApp link (server env, lib/support-contact.ts); null → no support link and no "write to us".
  const supportUrl = supportWhatsappUrl("reception", locale);
  // The gate lists the same plans as the Billing page (billingPlanCards, the
  // checkout's rule): never a non-public plan the account is not already on.
  const gatePlanKey = isValidPlanKey(me?.subscriptionPlan) ? me.subscriptionPlan : DEFAULT_PLAN_KEY;

  const googleConnected = Boolean(me?.googleRefreshToken);
  const planMatrix = await getPlanFeatureMatrix();
  const features = featuresForPlan(planMatrix, me?.subscriptionPlan);
  // The left menu: the account's own product first (its door), owned or
  // preview from its entitlement and the product gates, all computed HERE
  // (lib/product-gates.ts reads the env): the browser only gets the result.
  // An admin's own dashboard: everything owned.
  // SITE10: the account's site decides the gates (a leads account holding
  // sales has its campaigns workspace) and the entries (leads: sales only).
  const nav = await accountProductNav(session.user.id, me?.role, features, me?.site);
  const menuBlocks = navBlocks(resolveDoor(me?.door ?? null), nav.menu, null, nav.trials, me?.site, nav.moved);

  const t = await getTranslations({ locale, namespace: "Dashboard" });
  const tBilling = await getTranslations({ locale, namespace: "DashboardBilling" });

  async function handleLogout() {
    "use server";
    // signOut({ redirectTo }) est ignoré en server action (bug NextAuth v5
    // avec form action). On utilise redirect: false + redirect() Next pour
    // forcer la destination. Sortie = la home page localisée (et pas /login
    // qui forcerait le user à se reconnecter alors qu'il a explicitement
    // demandé à se déconnecter — il vient de cliquer "Se déconnecter").
    await signOut({ redirect: false });
    redirect(`/${locale}`);
  }

  return (
    <div className="relative min-h-screen">
      <AuroraBackground />
      <IdleWatcher />
      {/* #537's client backstop: an API 403 email_unverified → verification. */}
      <EmailUnverifiedGuard site="reception" locale={locale} email={me?.email ?? session.user.email} />
      {trialOver && gatePricing && (
        <TrialExpiredGate
          plans={billingPlanCards(gatePlanKey)}
          gateKind={gateKind ?? "trial"}
          trialDeferred={gateKind === "trial" && trialDeferred !== null}
          paused={me?.subscriptionStatus === TRIAL_PAUSED_STATUS}
          pricing={gatePricing}
          planCheckoutOpen={planCheckoutOpen}
          logoutAction={handleLogout}
          supportUrl={supportUrl}
          recentOrder={recentOrder}
        />
      )}
      <header data-sticky-header="" className="sticky top-0 z-40 border-b border-[var(--color-border)]/60 bg-white/85 backdrop-blur">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-2 px-4 py-3 sm:px-6 sm:py-4">
          <div className="flex items-center gap-4">
            <Link href="/">
              {/* A narrow phone (320): the picture alone, or the bar is wider than the screen. */}
              <Logo className="max-[360px]:[&_[data-wordmark]]:hidden" />
            </Link>
            <span className="hidden h-4 w-px bg-[var(--color-border)] sm:block" />
            <p className="hidden text-sm text-[var(--color-muted-foreground)] sm:block">
              {t("header")}
            </p>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <LocaleSwitcher />
            {me?.role === "admin" && (
              // NextLink raw (pas locale-aware) — /admin n'a pas de version
              // sous [locale] (interface admin volontairement non-i18n).
              // Le Link de @/i18n/navigation préfixerait → /en/admin → 404.
              // On a phone it lives in the avatar's menu: no room for it here.
              <NextLink
                href="/admin"
                className="hidden items-center rounded-full bg-[var(--color-primary)]/10 px-3 py-1.5 text-xs font-medium text-[var(--color-primary)] hover:bg-[var(--color-primary)]/20 sm:inline-flex"
              >
                {t("admin")}
              </NextLink>
            )}
            <UserMenu
              email={session.user.email ?? ""}
              initials={getInitials(me?.displayName, session.user.email)}
              isAdmin={me?.role === "admin"}
              logoutAction={handleLogout}
            />
          </div>
        </div>
      </header>

      {/* Menu + content. The menu is on the start side (right in Hebrew). */}
      <div className="relative z-10 mx-auto flex w-full max-w-7xl flex-col lg:flex-row lg:gap-6 lg:px-6">
        <DashboardSidebar blocks={menuBlocks} />
        <div className="min-w-0 flex-1">
      {/* ?google=error from the OAuth callback: our sentence, never Google's text (W1). */}
      <Suspense fallback={null}>
        <GoogleConnectNoticeFromUrl className="relative z-10 mx-auto w-full max-w-5xl px-6 pt-4" />
      </Suspense>
      {!googleConnected && me?.subscriptionPlan !== "whatsapp" && (
        <div className="relative z-10 mx-auto w-full max-w-5xl px-6 pt-4">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800 sm:text-sm">
            <span>{t("googleNotConnected")}</span>
            <ConnectGoogleLink className="whitespace-nowrap rounded-full bg-[var(--color-foreground)] px-3 py-1 text-[11px] font-medium text-white">
              {t("connectButton")}
            </ConnectGoogleLink>
          </div>
        </div>
      )}

      {/* VP 18/12: an expired PAID subscription in its grace: the assistant still answers incoming calls
          until graceEndsAt (the account's zone); the gate waits for refused (gateKind). */}
      {expiredGrace?.inGrace && expiredGrace.graceEndsAt ? (
        <HideWhilePaymentHeld>
        <GraceBanner
          text={tBilling("graceText", { date: graceEndsLabel(expiredGrace.graceEndsAt, locale as GraceLocale, expiredGrace.timeZone) })}
          action={graceAction(planCheckoutOpen, `/${locale}/dashboard/billing`, supportUrl)}
          renewLabel={tBilling("graceRenew")}
          contactLabel={tBilling("graceContact")}
        />
        </HideWhilePaymentHeld>
      ) : null}

      {/* Checkout closed: the banner without its upgrade link (whatsapp-plan-banner.tsx). */}
      {me?.subscriptionPlan === "whatsapp" && <HideWhilePaymentHeld><WhatsappPlanBanner planCheckoutOpen={planCheckoutOpen} /></HideWhilePaymentHeld>}

      {trial != null && (
        <div
          className={`relative z-10 mx-auto w-full max-w-5xl px-6 pt-4 ${
            trial.urgency === "critical"
              ? trial.expired
                ? "text-red-700"
                : "text-amber-700"
              : "text-[var(--color-muted-foreground)]"
          }`}
        >
          <div
            className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2 text-xs sm:text-sm ${
              trial.urgency === "critical"
                ? trial.expired
                  ? "border-red-200 bg-red-50"
                  : "border-amber-200 bg-amber-50"
                : "border-[var(--color-border)] bg-white"
            }`}
          >
            <span>
              {trial.expired ? (
                trialReusedBanner
                  ? t("trialReused")
                  : t(planCheckoutOpen ? "trialExpired" : supportUrl ? "trialExpiredClosed" : "trialExpiredClosedNoContact", TRIAL_END_COPY_VALUES)
              ) : (
                <>
                  {t("trialRemainingMessage", {
                    label:
                      trial.daysLeft >= 1
                        ? t("trialDaysLabel", { days: trial.daysLeft })
                        : trial.timeLabel,
                  })}
                  {" · "}
                  {t("trialCallMinutesLeft", { min: trial.callMinutesLeft })}
                  {" · "}
                  {trial.urgency === "critical"
                    ? t("trialPauseNotice")
                    : t("trialFounderCall")}
                </>
              )}
            </span>
            <HideWhilePaymentHeld>
            {planCheckoutOpen ? (
              <Link
                href="/dashboard/billing"
                className="rounded-full bg-[var(--color-foreground)] px-3 py-1 text-[11px] font-medium text-white hover:bg-[var(--color-primary)]"
              >
                {t("trialSubscribeButton")}
              </Link>
            ) : (
              // Checkout closed: no subscribe button, the support link instead.
              <TrialSupportLink href={supportUrl} className="whitespace-nowrap rounded-full bg-[var(--color-foreground)] px-3 py-1 text-[11px] font-medium text-white hover:bg-[var(--color-primary)]" />
            )}
            </HideWhilePaymentHeld>
          </div>
        </div>
      )}

      {/* Wrapper relative z-10 → le contenu passe au-dessus du mesh aurora
       *  (qui est en `fixed z-0`). Sans ça, le content static serait derrière. */}
      <div className="relative z-10">
        <TestAccountActionProvider action={testAccountAction(planCheckoutOpen, `/${locale}/dashboard/billing`, supportUrl)}>{children}</TestAccountActionProvider>
      </div>
        </div>
      </div>
    </div>
  );
}
