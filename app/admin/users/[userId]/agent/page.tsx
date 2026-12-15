import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ConnectPageContent } from "@/app/[locale]/dashboard/agent/connect-view";
import { requireAdminPage } from "@/lib/auth/require-admin-page";
import { numberStandingView } from "@/lib/admin/number-standing-view";
import { connectPageView } from "@/lib/connect-page-view";
import { loadAdminNumberStanding } from "@/lib/connectors/number-cost";
import { loadConnectorsMount } from "@/lib/connectors/mount";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { siteLabel } from "@/lib/site-labels";
import { accountSite } from "@/lib/site-url";
import { planCheckoutAllowed, planCheckoutMode } from "@/lib/plan-checkout-switch";
import { loadProductPage } from "@/lib/product-gates";
import { movedOfferOrigin } from "@/lib/sites-live";
import { supportWhatsappUrl } from "@/lib/support-contact";
import { clientAgentEnabled, clientAgentMode } from "@/lib/tools/client-agent-switch";

import { NumberStandingBlock } from "../NumberStandingBlock";

export const dynamic = "force-dynamic";

// Admin tenant view, menu entry "Connecter vos agents" (connect): the SAME
// decision as the tenant's own page (lib/connect-page-view.ts), from the
// TENANT's menu and the TENANT's CLIENT_AGENT result, the viewer being an
// admin: the TENANT's connectors list (C1b, loaded for that account), every
// request scoped with asUserId, where it can show for that account; otherwise the closed product's preview (header, no
// "Prévenez-moi", the admin line, the sample brick). Never a title alone. The
// title is the product's one name key (DashboardNav.connect), in French like
// the rest of the admin. Gate: requireAdminPage. showAdminLabel: the cards keep
// the admin-written number label here, and only here (never on the tenant's
// own page). Above it, the NUMBER STANDING block (#723): why this account can
// or cannot take a phone number, read like the claim reads it
// (loadAdminNumberStanding), with the fresh-trial button where the route
// would accept.
export default async function AdminTenantConnectPage(props: { params: Promise<{ userId: string }> }) {
  await requireAdminPage();
  const { userId } = await props.params;
  const t = await getTranslations({ locale: "fr", namespace: "DashboardNav" });
  const [target] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId)).limit(1);
  if (!target) redirect("/admin");
  const { menu, trials, trialTerms, moved } = await loadProductPage(userId);
  const view = connectPageView({
    menu: menu.connect,
    showClientAgent: clientAgentEnabled(clientAgentMode(), target.role === "admin"),
    isAdmin: true,
  });
  const connectors = view.kind === "brick" ? await loadConnectorsMount(userId, { adminViewer: true }) : null;
  const numberFacts = await loadAdminNumberStanding(userId);
  return (
    <main className="mx-auto w-full max-w-3xl px-4 pb-20 pt-6 sm:px-6">
      {numberFacts && (
        <NumberStandingBlock userId={userId} siteName={siteLabel(accountSite(numberFacts.site), "fr")} view={numberStandingView(numberFacts)} />
      )}
      <ConnectPageContent
        view={view}
        title={t("connect")}
        trial={trials.connect}
        trialTerms={trialTerms}
        asUserId={userId}
        connectors={connectors}
        showAdminLabel
        voxOrigin={moved.includes("connect") ? movedOfferOrigin("connect") : null}
        // What the TENANT sees: PLAN_CHECKOUT for the tenant's role; the admin's French support link.
        checkout={{ open: planCheckoutAllowed(planCheckoutMode(), target.role === "admin"), supportUrl: supportWhatsappUrl("reception", "fr") }}
      />
    </main>
  );
}
