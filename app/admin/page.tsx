import { and } from "drizzle-orm";
import Link from "next/link";
import { redirect } from "next/navigation";

import { signOut } from "@/auth";
import { IdleWatcher } from "@/components/IdleWatcher";
import { Logo } from "@/components/ui/Logo";
import { adminUsersFiltered, adminUsersWhere, parseAdminUsersQuery } from "@/lib/admin/users-list";
import { numberCountriesForAdmin } from "@/lib/connectors/number-countries";
import { db } from "@/lib/db";
import { phoneNumbers, users } from "@/lib/db/schema";
import { getPlanFeatureMatrix } from "@/lib/plan-features-storage";
import { getPlanPricingMap } from "@/lib/plan-pricing-storage";
import { productNames } from "@/lib/product-names";
import { siteLabels } from "@/lib/site-labels";
import { accountSite } from "@/lib/site-url";
import { getStyleOpenedLastFlips } from "@/lib/admin/style-opened-last-flips";
import { getStyleOpened } from "@/lib/voice/style-opened";
import frMessages from "@/messages/fr.json";
import {
  getConfigBlocksDirectiveByPlan,
  getGlobalInstructionsByPlan,
  getCapabilitiesDirectiveByPlan,
  getGreetingFallbackTemplateByPlan,
  getHangupDirectiveByPlan,
  getOnboardingGreetingByPlan,
  getOnboardingTemplateByPlan,
  getPerCallContextTemplateByPlan,
  getPromptBlockOrderByPlan,
  getSpokenPhoneDirectiveByPlan,
  getSpokenTimeDirectiveByPlan,
  getSummaryPromptByPlan,
} from "@/lib/settings";

import { AdminShell } from "./admin-shell";
import { NumberCountriesPanel } from "./number-countries-panel";
import { requireAdminPage } from "@/lib/auth/require-admin-page";
import { notTryAccount } from "@/lib/voice-try/predicate";

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireAdminPage();

  // SITE8: ?site= and ?q= filter the users list on the server
  // (lib/admin/users-list.ts); every site's accounts are listed otherwise.
  const sp = await searchParams;
  const listQuery = parseAdminUsersQuery(sp);
  // Never the vox try account (#669): not a customer (list, tiles, site counts).
  const allUsers = await db
    .select()
    .from(users)
    .where(notTryAccount(users.id))
    .orderBy(users.createdAt);
  const listedUsers = adminUsersFiltered(listQuery)
    ? await db.select().from(users).where(and(adminUsersWhere(listQuery), notTryAccount(users.id))).orderBy(users.createdAt)
    : allUsers;
  const allNumbers = await db.select().from(phoneNumbers);
  const [
    globalInstructionsByPlan,
    onboardingTemplateByPlan,
    onboardingGreetingByPlan,
    summaryPromptByPlan,
    planFeatures,
    planPricing,
    spokenTimeByPlan,
    spokenPhoneByPlan,
    hangupByPlan,
    perCallContextByPlan,
    configBlocksByPlan,
    promptBlockOrderByPlan,
    greetingFallbackByPlan,
    capabilitiesByPlan,
    styleOpened,
    styleOpenedLastFlips,
  ] = await Promise.all([
    getGlobalInstructionsByPlan(),
    getOnboardingTemplateByPlan(),
    getOnboardingGreetingByPlan(),
    getSummaryPromptByPlan(),
    getPlanFeatureMatrix(),
    getPlanPricingMap(),
    getSpokenTimeDirectiveByPlan(),
    getSpokenPhoneDirectiveByPlan(),
    getHangupDirectiveByPlan(),
    getPerCallContextTemplateByPlan(),
    getConfigBlocksDirectiveByPlan(),
    getPromptBlockOrderByPlan(),
    getGreetingFallbackTemplateByPlan(),
    getCapabilitiesDirectiveByPlan(),
    getStyleOpened(),
    getStyleOpenedLastFlips(),
  ]);

  // Group numbers per user.
  const byUser = new Map<string, typeof allNumbers>();
  for (const n of allNumbers) {
    const list = byUser.get(n.userId) ?? [];
    list.push(n);
    byUser.set(n.userId, list);
  }

  const toRow = (u: (typeof allUsers)[number]) => ({
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    role: u.role,
    subscriptionPlan: u.subscriptionPlan,
    subscriptionStatus: u.subscriptionStatus,
    createdAt: u.createdAt,
    site: accountSite(u.site),
    numbers: byUser.get(u.id) ?? [],
  });
  // `rows` = every account (tile summary, transcripts explorer); `listRows` =
  // the users list as filtered.
  const rows = allUsers.map(toRow);
  const listRows = listedUsers.map(toRow);

  async function handleLogout() {
    "use server";
    await signOut({ redirect: false });
    redirect("/");
  }

  return (
    <main className="min-h-screen">
      <IdleWatcher />
      <header className="sticky top-0 z-40 border-b border-[var(--color-border)]/60 bg-white/85 backdrop-blur">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-4">
            <Link href="/">
              <Logo />
            </Link>
            <span className="hidden h-4 w-px bg-[var(--color-border)] sm:block" />
            <p className="hidden text-sm text-[var(--color-muted-foreground)] sm:block">
              Admin · gestion des tenants
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Link
              href="/dashboard"
              className="text-xs text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]"
            >
              Mon dashboard
            </Link>
            <span className="hidden text-xs text-[var(--color-muted-foreground)] sm:inline">
              {me.email}
            </span>
            <form action={handleLogout}>
              <button className="rounded-full border border-[var(--color-border)] bg-white px-3 py-1.5 text-xs font-medium text-[var(--color-foreground)] shadow-xs transition-colors hover:bg-[var(--color-muted)]">
                Déconnexion
              </button>
            </form>
          </div>
        </div>
      </header>

      <section className="mx-auto w-full max-w-6xl px-6 pt-10">
        <p className="text-xs font-semibold uppercase tracking-widest text-[var(--color-primary)]">
          Admin
        </p>
        <h1 className="mt-2 font-display text-3xl tracking-tight text-[var(--color-foreground)] sm:text-4xl">
          Console d&apos;administration
        </h1>
        <p className="mt-3 max-w-2xl text-sm text-[var(--color-muted-foreground)]">
          Deux niveaux de configuration : les <strong>réglages partagés</strong>{" "}
          en haut (s&apos;appliquent à tous les tenants) et la{" "}
          <strong>configuration par tenant</strong> en bas (assigner numéros,
          éditer la persona, choisir le modèle).
        </p>
      </section>

      <section className="mx-auto w-full max-w-6xl px-6 pb-20 pt-8">
        <AdminShell
          globalInstructionsByPlan={globalInstructionsByPlan}
          onboardingTemplateByPlan={onboardingTemplateByPlan}
          onboardingGreetingByPlan={onboardingGreetingByPlan}
          summaryPromptByPlan={summaryPromptByPlan}
          spokenTimeByPlan={spokenTimeByPlan}
          spokenPhoneByPlan={spokenPhoneByPlan}
          hangupByPlan={hangupByPlan}
          perCallContextByPlan={perCallContextByPlan}
          configBlocksByPlan={configBlocksByPlan}
          promptBlockOrderByPlan={promptBlockOrderByPlan}
          greetingFallbackByPlan={greetingFallbackByPlan}
          capabilitiesByPlan={capabilitiesByPlan}
          planFeatures={planFeatures}
          styleOpened={styleOpened}
          styleOpenedLastFlips={styleOpenedLastFlips}
          voiceCountsCopy={frMessages.AdminVoiceCounts}
          currentUserEmail={me.email ?? null}
          planPricing={planPricing}
          rows={rows}
          listRows={listRows}
          listQuery={listQuery}
          siteLabels={siteLabels("fr")}
          initialTile={sp.tile === "users" || adminUsersFiltered(listQuery) ? "users" : null}
          currentUserId={me.id}
          productNames={await productNames("fr")}
        />
        <NumberCountriesPanel list={await numberCountriesForAdmin()} />
      </section>
    </main>
  );
}
