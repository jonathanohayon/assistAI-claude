import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/auth";
import { verifiedWriteGate } from "@/lib/api/auth-guards";
import { safeErrorResponse } from "@/lib/api/safe-error";
import { db } from "@/lib/db";
import { inboundContractRefresh } from "@/lib/agent-config-contracts";
import { agentConfigs, phoneNumbers, users } from "@/lib/db/schema";
import { sendWelcomeEmail } from "@/lib/email";
import { logEvent } from "@/lib/logger";
import { welcomeEmailCrashedEvent, welcomeEmailFailedEvent } from "@/lib/provider-failure-events";
import { leadsOnboardingBody, onboardingProvisionFor } from "@/lib/onboarding-site";
import { countryOpen, numberIsFrom, requestedCountry } from "@/lib/phone/number-country";
import { provisionNumber } from "@/lib/phone/provision";
import { twilioProvider } from "@/lib/phone/twilio-provider";
import { accountSite } from "@/lib/site-url";
import { featuresForPlan } from "@/lib/plan-features";
import { getPlanFeatureMatrix } from "@/lib/plan-features-storage";
import { auditCode } from "@/lib/events/audit-events";
import { computeTrialEndsAt } from "@/lib/trial";
import { searchAvailableNumbers } from "@/lib/twilio-numbers";
import { siteOnlyRefusal } from "@/lib/api/site-guard";

interface ProvisionBody {
  /** Required: ISO 3166-1 alpha-2. */
  countryCode?: string;
  areaCode?: string;
  /** If set, skip search and try to purchase this exact number, of countryCode. */
  phoneNumber?: string;
  label?: string;
  /** Default greeting language for this tenant's agent: 'fr' | 'he' | 'en'. */
  primaryLanguage?: string;
}

// POST /api/onboarding/provision
//   1. Find an available Twilio number (or use the explicit one).
//   2. Buy it + attach to the shared SIP trunk.
//   3. Add it to the LiveKit inbound trunk's allowed numbers list.
//   4. Persist phone_numbers row linked to the current user.
//   5. If anything fails after the purchase, delete the phone_numbers row of
//      step 4 (it is written BEFORE persist's transaction: routing needs it
//      before the trunk serves the number) and release the number to avoid
//      paying for an orphan. A row left behind would route calls to a number
//      we no longer hold and answer the sign-up's retry with a 409.
export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // Verified e-mail before any write (lib/api/verified-gate.ts).
  const unverified = await verifiedWriteGate();
  if (unverified) return unverified;
  // Site guard (lib/api/site-guard.ts, reception + leads only): any other site's account → 404, before anything else.
  const siteRefusal = await siteOnlyRefusal(session.user.id, ["reception", "leads"]);
  if (siteRefusal) return siteRefusal;

  // SITE6: only a reception account buys a number at onboarding. A vox
  // account takes its number when its first agent is added (B5): the site
  // guard above answers it 404; the 409 below stays as a second check. A
  // leads account (SITE10) has its short path: no number, ever (it never
  // gets an inbound reception route), straight to the campaigns dashboard.
  // Both answered BEFORE any Twilio / LiveKit call or write.
  const [siteRow] = await db
    .select({ site: users.site })
    .from(users)
    .where(eq(users.id, session.user.id))
    .limit(1);
  const path = onboardingProvisionFor(siteRow?.site);
  if (path === "leads") return NextResponse.json(leadsOnboardingBody());
  if (path === "refused") {
    return NextResponse.json({ error: "wrong_site" }, { status: 409 });
  }

  // The country is required (never guessed); without phoneNumber, a number of
  // that country is searched.
  const body = ((await req.json().catch(() => null)) ?? {}) as ProvisionBody;
  const countryCode = requestedCountry(body.countryCode);
  if (!countryCode) return NextResponse.json({ error: "country_required" }, { status: 400 });
  if (!countryOpen(countryCode)) return NextResponse.json({ error: "country_not_open" }, { status: 409 });
  if (body.phoneNumber && !numberIsFrom(countryCode, body.phoneNumber)) {
    return NextResponse.json({ error: "number_country_mismatch" }, { status: 400 });
  }
  const areaCode = body.areaCode?.trim();

  // Refuse to provision a 2nd number for the same tenant — keep onboarding
  // simple. They can add more from /admin later.
  const existing = await db
    .select()
    .from(phoneNumbers)
    .where(eq(phoneNumbers.userId, session.user.id))
    .limit(1);
  if (existing.length > 0) {
    return NextResponse.json(
      {
        error: "Ce compte a déjà un numéro provisionné.",
        phoneNumber: existing[0].phoneNumber,
      },
      { status: 409 },
    );
  }

  // Step 1: pick a number
  let phoneToBuy = body.phoneNumber;
  if (!phoneToBuy) {
    try {
      const available = await searchAvailableNumbers({
        countryCode,
        areaCode,
        limit: 1,
        voiceEnabled: true,
      });
      if (available.length === 0) {
        return NextResponse.json(
          {
            error: `Aucun numéro disponible (${countryCode}${areaCode ? ` / area ${areaCode}` : ""})`,
          },
          { status: 404 },
        );
      }
      phoneToBuy = available[0].phoneNumber;
    } catch (e) {
      // The tenant's event says what failed; the raw detail is admin-only
      // (lib/api/safe-error.ts), and the wire carries the code only.
      await logEvent({
        source: "web",
        event: "provision_search_failed",
        message: "Recherche numéro échouée",
        level: "error",
        userId: session.user.id,
        metadata: { countryCode, areaCode },
      });
      return safeErrorResponse({ code: "number_unavailable", route: "onboarding/provision:search", error: e, userId: session.user.id });
    }
  }

  // Steps 2-4 (lib/phone/provision.ts): purchase; then LiveKit + DB and every
  // step below in `persist`. If any of them fails, the Twilio number is
  // released so we don't pay for an orphan.
  const userId = session.user.id;
  const provisioned = await provisionNumber({
    provider: twilioProvider,
    phoneNumber: phoneToBuy,
    friendlyName: `${session.user.email} — onboarding`,
    persist: async (purchased) => {
      await db.insert(phoneNumbers).values({
        userId,
        phoneNumber: purchased.phoneNumber,
        label: body.label?.trim() ?? "Numéro principal",
        twilioSid: purchased.sid,
        countryCode,
      });

      // Persist primary language preference on the agent config (if one exists).
      // The migrate script creates the row before onboarding, so this is just
      // an UPDATE — silently skipped if no config row yet.
      // The language is a persona column: persona_config (and voice_config)
      // are refreshed in the same update (lib/agent-config-contracts.ts), from
      // the row read in the same transaction (locked).
      const primaryLanguage = body.primaryLanguage;
      if (primaryLanguage && ["fr", "he", "en"].includes(primaryLanguage)) {
        await db.transaction(async (tx) => {
          const [cur] = await tx.select().from(agentConfigs).where(eq(agentConfigs.userId, userId)).for("update");
          if (!cur) return;
          await tx
            .update(agentConfigs)
            .set({ primaryLanguage, ...inboundContractRefresh(cur, { primaryLanguage }), updatedAt: new Date() })
            .where(eq(agentConfigs.userId, userId));
        });
      }

      // Refresh trial start so onboarding ⇒ first day of trial.
      const [me] = await db
        .select({
          id: users.id,
          email: users.email,
          subscriptionPlan: users.subscriptionPlan,
          locale: users.locale,
          trialEndsAt: users.trialEndsAt,
          site: users.site,
        })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      const trialStarted = !!me && !me.trialEndsAt;
      if (me && !me.trialEndsAt) {
        await db
          .update(users)
          .set({
            trialEndsAt: computeTrialEndsAt(),
            subscriptionStatus: "trialing",
          })
          .where(eq(users.id, userId));
      }

      await logEvent({
        source: "web",
        event: "provision_success",
        message: "provision_success",
        userId,
        // Audit row (lib/events/audit-events.ts): the number bought, by its provider SID
        // (never the number itself, VP 17/12); trialStarted = this provisioning started the trial.
        metadata: {
          twilioSid: auditCode(purchased.sid),
          countryCode: auditCode(countryCode),
          trialStarted,
        },
      });

      // Welcome email best-effort : si Resend échoue ou si l'utilisateur n'a
      // plus de row (cas limite : compte supprimé entre la query au-dessus et
      // ici), on log et on continue. Le success de l'onboarding ne dépend
      // PAS de l'email — il a son numéro, c'est l'essentiel.
      if (me?.email) {
        try {
          const planMatrix = await getPlanFeatureMatrix();
          const features = featuresForPlan(planMatrix, me.subscriptionPlan);
          const trialEndsForEmail = me.trialEndsAt ?? computeTrialEndsAt();
          // me.locale lit la valeur saved at signup (depuis URL /he/signup etc).
          // Plus fiable que getLocale() ici car la requête vient du client en
          // fetch sur /api/onboarding/provision (pas de locale prefix dans l'URL).
          // No personName: the account stores no person's name, and
          // me.displayName is the business name (lib/email-greeting.ts).
          const res = await sendWelcomeEmail(me.email, {
            phoneNumber: purchased.phoneNumber,
            planKey: me.subscriptionPlan,
            features,
            trialEndsAt: trialEndsForEmail,
            locale: me.locale,
            site: accountSite(me.site),
          });
          if (!res.ok) {
            await logEvent({
              source: "web",
              event: "welcome_email_failed",
              level: "warn",
              userId,
              // A closed outcome, never the e-mail supplier's text (lib/provider-failure-events.ts).
              ...welcomeEmailFailedEvent(me.id, res.error),
            });
          } else {
            await logEvent({
              source: "web",
              event: "welcome_email_sent",
              message: `Welcome email envoyé à ${me.id}`,
              userId,
              metadata: { emailId: res.id, fallback: res.fallback },
            });
          }
        } catch (e) {
          await logEvent({
            source: "web",
            event: "welcome_email_crashed",
            level: "error",
            userId,
            // A closed outcome, never the thrown text (lib/provider-failure-events.ts).
            ...welcomeEmailCrashedEvent(e),
          });
        }
      }
    },
    // The failure path (lib/phone/provision.ts step 5): THIS account's row for
    // THIS purchase only. The SID is in the match, so a row another account
    // holds for the same E.164 (the insert then failed on the unique index)
    // is never touched.
    discard: async (purchased) => {
      await db
        .delete(phoneNumbers)
        .where(
          and(
            eq(phoneNumbers.userId, userId),
            eq(phoneNumbers.phoneNumber, purchased.phoneNumber),
            eq(phoneNumbers.twilioSid, purchased.sid),
          ),
        );
    },
  });

  if (!provisioned.ok && provisioned.stage === "purchase") {
    await logEvent({
      source: "web",
      event: "provision_purchase_failed",
      message: "Achat numéro échoué",
      level: "error",
      userId,
      metadata: { tenantLine: phoneToBuy },
    });
    return safeErrorResponse({ code: "number_unavailable", route: "onboarding/provision:purchase", error: provisioned.error, userId });
  }
  if (!provisioned.ok) {
    // The number was already released (best effort) and its row deleted
    // (best effort) by provisionNumber.
    await logEvent({
      source: "web",
      event: "provision_rollback",
      message: "Provision rollback",
      level: "error",
      userId,
      metadata: {
        tenantLine: provisioned.purchased.phoneNumber,
        twilioSid: provisioned.purchased.sid,
        released: provisioned.released,
        rowRemoved: provisioned.discarded,
      },
    });
    return safeErrorResponse({ code: "number_unavailable", route: "onboarding/provision:rollback", error: provisioned.error, userId });
  }

  const { purchased } = provisioned;
  return NextResponse.json({
    ok: true,
    phoneNumber: purchased.phoneNumber,
    twilioSid: purchased.sid,
    countryCode,
  });
}
