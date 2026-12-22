import { eq } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";

import { auth } from "@/auth";
import {
  DEFAULT_CAPABILITIES_DIRECTIVE,
  DEFAULT_PROMPT_BLOCK_ORDER,
} from "@/lib/agent-prompt-defaults";
import { buildAgentPromptPreview } from "@/lib/agent-prompt-preview";
import { renderCapabilitiesDirective } from "@/lib/capabilities";
import { supportWhatsappUrl } from "@/lib/support-contact";
import { computeHeroStats } from "@/lib/dashboard-hero";
import { db } from "@/lib/db";
import { agentConfigs, calls, campaignContacts, phoneNumbers, users } from "@/lib/db/schema";
import { resolveDoor } from "@/lib/door";
import { featuresForPlan } from "@/lib/plan-features";
import type { ProductMenu } from "@/lib/product-menu";
import type { ProductEntry } from "@/lib/product-values";
import type { TrialCtaTrial } from "@/lib/trial-cta";
import { clientAgentEnabled, clientAgentMode } from "@/lib/tools/client-agent-switch";
import { parseTools } from "@/lib/tools/store";
import { getPlanFeatureMatrix } from "@/lib/plan-features-storage";
import { PLANS, type PlanKey } from "@/lib/plans";
import {
  getCapabilitiesDirectiveByPlan,
  getConfigBlocksDirectiveByPlan,
  getGlobalInstructionsByPlan,
  getHangupDirectiveByPlan,
  getPerCallContextTemplateByPlan,
  getPromptBlockOrderByPlan,
  getSpokenPhoneDirectiveByPlan,
  getSpokenTimeDirectiveByPlan,
} from "@/lib/settings";
import { spokenCompanyName } from "@/lib/spoken-company-name";
import { getTileToggles } from "@/lib/tile-toggles";

import { SetupChecklist } from "@/components/dashboard/SetupChecklist";
import { connectStepView, productStepView } from "@/components/dashboard/setup-checklist-ui";

import type { ServedVoice } from "@/components/bricks/voice/voice-ui";
import { playsRecordedGreeting } from "@/lib/opener-engine";
import { voiceChoiceFor } from "@/lib/voice/choice-load";
import { currentInboundVoice, voiceForViewer } from "@/lib/voice/store";
import { browserVoice } from "@/lib/voice/voice-slugs";
import { currentCompanySheet } from "@/lib/knowledge/store";
import { shownInboundPersona } from "@/lib/persona/store";
import { ownerWhatsappInvalid } from "@/lib/owner-whatsapp";
import { ConfigForm, DEFAULT_BUSINESS } from "../config-form";
import { sectionShowsHero, type ConfigSection } from "./sections";

/**
 * The configuration screen of one menu page (reception, Mon agent, sales,
 * Votre agent): the server part of what /dashboard was before the menu, with
 * the SAME gate (signed-in tenant, own config only) and the same props. The
 * page picks its tiles with `section` (./sections.ts); `before` renders above
 * the form (e.g. the "Votre agent" cards).
 */
export async function TenantConfigPage({
  locale,
  section,
  before,
  gridHeading = true,
  products,
}: {
  locale: string;
  section: ConfigSection;
  /**
   * The account's menu and per-product trials, from the page's own
   * loadProductPage read (lib/product-gates.ts, the sidebar's rule): the
   * checklist's product steps follow it. No second read here; without it
   * the product steps are not listed (never an upsell by default).
   */
  products?: { menu: ProductMenu; trials: Record<ProductEntry, TrialCtaTrial> };
  before?: React.ReactNode;
  /** Off on a product page shown as a preview (its header replaces it). */
  gridHeading?: boolean;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect(`/${locale}/login`);
  const withHome = sectionShowsHero(section);

  const [config] = await db
    .select()
    .from(agentConfigs)
    .where(eq(agentConfigs.userId, session.user.id))
    .limit(1);

  const [me] = await db
    .select({
      role: users.role,
      subscriptionPlan: users.subscriptionPlan,
      googleRefreshToken: users.googleRefreshToken,
      companySheet: users.companySheet,
      displayName: users.displayName,
      door: users.door,
    })
    .from(users)
    .where(eq(users.id, session.user.id))
    .limit(1);
  const isAdmin = me?.role === "admin";
  const planKey: PlanKey =
    me?.subscriptionPlan && PLANS.some((p) => p.key === me.subscriptionPlan)
      ? (me.subscriptionPlan as PlanKey)
      : PLANS[0].key;
  const tPlans = await getTranslations({ locale, namespace: "Plans" });
  const planLabel = tPlans.has(`${planKey}.name`)
    ? tPlans(`${planKey}.name`)
    : (PLANS.find((p) => p.key === planKey)?.name ?? planKey);

  // Matrice feature×plan → features actives pour ce tenant. Sert au gating
  // de la tuile "Centre d'appels sortant" (visible partout, activée premium).
  const planMatrix = await getPlanFeatureMatrix();
  const features = featuresForPlan(planMatrix, me?.subscriptionPlan);

  // Numéro Twilio principal du tenant — mis en avant en bandeau rose
  // gradient en haut du dashboard. Premier truc que le user voit après
  // login. Si pas de numéro (compte fraîchement créé pas encore en
  // onboarding/provision), on n'affiche pas la bannière du tout.
  const [primaryPhone] = await db
    .select({ phoneNumber: phoneNumbers.phoneNumber })
    .from(phoneNumbers)
    .where(eq(phoneNumbers.userId, session.user.id))
    .limit(1);

  const t = await getTranslations({ locale, namespace: "DashboardConfig" });

  if (!config) {
    return (
      <main className="mx-auto w-full max-w-6xl px-6 py-12">
        <div className="rounded-2xl border border-[var(--color-border)] bg-white p-6 text-sm text-[var(--color-muted-foreground)]">
          {t("noConfigPre")}{" "}
          <code className="rounded bg-[var(--color-muted)] px-1.5 py-0.5 font-mono text-xs">
            npm run db:seed
          </code>{" "}
          {t("noConfigPost")}
        </div>
      </main>
    );
  }

  // Locale-aware date format. Map nos locales i18n vers BCP47.
  const dateLocale = locale === "he" ? "he-IL" : locale === "en" ? "en-US" : "fr-FR";
  const lastUpdated = new Date(config.updatedAt).toLocaleString(dateLocale, {
    dateStyle: "long",
    timeStyle: "short",
  });

  // Stats hero — see lib/dashboard-stats.ts (real durations and bookings).
  const stats = withHome ? await computeHeroStats(session.user!.id!) : undefined;

  // Construit la preview des blocs admin hérités (pour le popup de la
  // checkbox). On lit les directives system per-plan + admin block et
  // on assemble dans l'ordre per-plan, puis on filtre pour ne garder que
  // les blocs admin-managed (exclut persona + language).
  const [
    globalByPlan,
    spokenTimeByPlan,
    spokenPhoneByPlan,
    hangupByPlan,
    perCallContextByPlan,
    configBlocksByPlan,
    blockOrderByPlan,
  ] = await Promise.all([
    getGlobalInstructionsByPlan(),
    getSpokenTimeDirectiveByPlan(),
    getSpokenPhoneDirectiveByPlan(),
    getHangupDirectiveByPlan(),
    getPerCallContextTemplateByPlan(),
    getConfigBlocksDirectiveByPlan(),
    getPromptBlockOrderByPlan(),
  ]);
  // Bloc capacités rendu (placeholders substitués selon les toggles du tenant)
  // — affiché en fin d'aperçu, identique à ce qu'envoie /api/agent/config.
  const tileToggles = await getTileToggles(session.user.id);
  const capabilitiesTemplate =
    (await getCapabilitiesDirectiveByPlan())[planKey] ??
    DEFAULT_CAPABILITIES_DIRECTIVE;
  const capabilitiesRendered = renderCapabilitiesDirective(capabilitiesTemplate, {
    calendar: Boolean(features.calendar) && tileToggles.calendar,
    crm: Boolean(features.crm) && tileToggles.customers,
    orders: Boolean(features.crm) && tileToggles.orders,
  });
  const promptBlocksPreview = buildAgentPromptPreview({
    config,
    globalForPlan: globalByPlan[planKey] ?? "",
    planKey,
    spokenTime: spokenTimeByPlan[planKey] ?? "",
    spokenPhone: spokenPhoneByPlan[planKey] ?? "",
    hangup: hangupByPlan[planKey] ?? "",
    perCallContextTemplate: perCallContextByPlan[planKey] ?? "",
    configBlocks: configBlocksByPlan[planKey] ?? "",
    blockOrder: blockOrderByPlan[planKey] ?? [...DEFAULT_PROMPT_BLOCK_ORDER],
    capabilities: capabilitiesRendered,
  });
  const ADMIN_INHERIT_BLOCKS = new Set([
    "spoken_time",
    "spoken_phone",
    "hangup",
    "per_call_context",
    "config_blocks",
    "admin_global",
  ]);
  // The plan's shared directives are admin-only: never serialized into a
  // tenant's page (the field that shows them renders for admins only, but a
  // prop reaches the browser whether it renders or not).
  const adminInheritablePreview = isAdmin
    ? promptBlocksPreview
        .filter((b) => ADMIN_INHERIT_BLOCKS.has(b.id))
        .map((b) => `═══ ${b.label} ═══\n\n${b.content}`)
        .join("\n\n")
    : "";

  // État réel du tenant → checklist de setup en haut du dashboard.
  const hasPhone = Boolean(primaryPhone);
  const googleConnected = Boolean(me?.googleRefreshToken);
  // "Scanner mon site" terminé = l'agent a des infos métier. On ne se limite
  // pas au nom (le scan peut remplir services/centres/base de connaissances
  // sans extraire un nom net) : n'importe quelle donnée métier renseignée coche
  // l'étape.
  const biz = (
    config as unknown as {
      business?: {
        identity?: { name?: string };
        services?: unknown[];
        centres?: unknown[];
        knowledgeBase?: string;
      };
    }
  ).business;
  const businessFilled = Boolean(
    biz?.identity?.name?.trim().length ||
      (biz?.services?.length ?? 0) > 0 ||
      (biz?.centres?.length ?? 0) > 0 ||
      biz?.knowledgeBase?.trim().length,
  );
  // A number that can't receive messages is still to do.
  const whatsappSet = Boolean(config?.ownerWhatsapp?.trim().length) && !ownerWhatsappInvalid(config?.ownerWhatsapp);

  // The door's own first steps, decided by the MENU (owned / soon / try),
  // the sidebar's rule, never a plan feature:
  // - "import contacts" (sales): menu.sales;
  // - "paste your agent's address" (connect): the Connect page's decision
  //   (menu.connect and whether the "Votre agent IA" brick can show).
  const door = resolveDoor(me?.door ?? null);
  const [contactsRow] =
    withHome && door === "sales"
      ? await db
          .select({ id: campaignContacts.id })
          .from(campaignContacts)
          .where(eq(campaignContacts.userId, session.user.id))
          .limit(1)
      : [];
  // - "test it live" (sales): the live test panel, free and ungated like the
  //   panel; done once the account has had a call.
  const [anyCall] =
    withHome && door === "sales"
      ? await db.select({ id: calls.id }).from(calls).where(eq(calls.userId, session.user.id)).limit(1)
      : [];
  const clientAgentVisible = clientAgentEnabled(clientAgentMode(), isAdmin);
  const storedTools = parseTools(config.toolsConfig);
  const clientAgentSet = storedTools.ok && storedTools.value.clientAgent.url.trim() !== "";

  return (
    <main className="mx-auto w-full max-w-6xl px-4 pb-20 pt-6 sm:px-6 sm:pt-8">
      {/* Checklist de setup. Tant que tout n'est pas configuré → liste d'étapes.
          Une fois complet → carte "Félicitations + tips" (masquable). Le
          composant gère lui-même le rendu null quand masquée. */}
      {before}
      {withHome && (
      <SetupChecklist
        hasPhone={hasPhone}
        googleConnected={googleConnected}
        businessFilled={businessFilled}
        whatsappSet={whatsappSet}
        forwardingVerified={Boolean(config?.forwardingVerifiedAt)}
        door={door}
        contacts={door === "sales" && products ? { done: Boolean(contactsRow), view: productStepView(products.menu.sales, products.trials.sales) } : undefined}
        liveTest={door === "sales" ? { done: Boolean(anyCall) } : undefined}
        clientAgent={
          door === "connect" && products
            ? {
                done: clientAgentSet,
                view: connectStepView({ menu: products.menu.connect, showClientAgent: clientAgentVisible, isAdmin, trial: products.trials.connect }),
              }
            : undefined
        }
      />
      )}
      <ConfigForm
        section={section}
        gridHeading={gridHeading}
        supportUrl={supportWhatsappUrl("reception", locale)}
        door={door}
        initial={{
          // Served as the API serves it (tenants: supplier fields removed);
          // the form fills in defaults in the browser.
          // Persona as stored (P3), else derived from the legacy columns.
          personaConfig: shownInboundPersona(config.personaConfig, config),
          // The account's company sheet (S4), else built from the business JSON.
          companySheet: currentCompanySheet(me?.companySheet, config.business),
          // #666: the voice by its slug (the save maps it back, lib/voice/route-writes.ts).
          voiceConfig: browserVoice(voiceForViewer(currentInboundVoice(config.voiceConfig, config), isAdmin)) as ServedVoice,
          // V8c: our ids only (tenant-safe), same as GET /api/dashboard/config.
          voiceChoice: await voiceChoiceFor(config, isAdmin),
          recordedGreeting: await playsRecordedGreeting(config),
          instructions: config.instructions,
          greetingInstructions: config.greetingInstructions,
          maxResponseTokens: config.maxResponseTokens,
          ownerWhatsapp: config.ownerWhatsapp,
          ownerWhatsappInvalid: ownerWhatsappInvalid(config.ownerWhatsapp),
          transferNumber: config.transferNumber ?? "",
          primaryLanguage: config.primaryLanguage ?? "fr",
          reminderEnabled: config.reminderEnabled ?? false,
          ownerDigestEnabled: config.ownerDigestEnabled ?? true,
          inheritAdminGlobals: config.inheritAdminGlobals ?? true,
          personality: config.personality ?? {},
          agentName: config.agentName ?? "",
          aiDisclosureEnabled: config.aiDisclosureEnabled ?? true,
          aiDisclosureText: config.aiDisclosureText ?? "",
          // Champ `business` ajouté en parallèle par la migration schema
          // (jsonb). Tant que la colonne n'est pas en place, on retombe sur
          // DEFAULT_BUSINESS. `config` est typé Drizzle donc on lit le
          // champ via cast unknown pour rester safe vis-à-vis du JIT type.
          business: (() => {
            const maybe = (config as unknown as { business?: unknown })
              .business;
            if (
              maybe &&
              typeof maybe === "object" &&
              Array.isArray((maybe as { centres?: unknown }).centres)
            ) {
              return maybe as typeof DEFAULT_BUSINESS;
            }
            return DEFAULT_BUSINESS;
          })(),
        }}
        isAdmin={isAdmin}
        features={features}
        adminInheritablePreview={adminInheritablePreview}
        planLabel={planLabel}
        primaryPhone={primaryPhone?.phoneNumber ?? null}
        lastUpdatedLabel={lastUpdated}
        accountName={(await spokenCompanyName({ id: session.user.id, displayName: me?.displayName ?? null }, null)).name}
        stats={stats}
      />
    </main>
  );
}
