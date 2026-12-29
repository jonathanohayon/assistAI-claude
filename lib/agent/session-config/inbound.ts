// The /api/agent/config handler, MOVED VERBATIM from its route file (A3) so the
// legacy route and the single session-config route run the SAME code: the
// legacy response stays byte-identical. SERVER-ONLY.

import { NextRequest, NextResponse } from "next/server";

import { requireInternalSecret } from "@/lib/api/auth-guards";
import { getAgentBrain, toWorkerWebhook } from "@/lib/agent-brain";
import { servedAgentWebhook } from "@/lib/agent-brain-guard";
import { alertAdmins } from "@/lib/alerts";
import { alertLegacyBrainOverlapSafely } from "@/lib/agent/legacy-brain-overlap";
import { logEvent } from "@/lib/logger";
import { reportTenantFallback } from "@/lib/tenant-fallback";
import { resolveInboundTenantWith } from "@/lib/tenant-resolution";
import { workerRuntimeConfig } from "@/lib/agent/worker-runtime-config";
import { inboundSessionInstructions, type InboundInstructionsInput } from "@/lib/agent/session-instructions";
import { isLeadAgentCall, LEAD_AGENT_PER_CALL_CONTEXT, leadAgentGreeting, leadAgentInstructions } from "@/lib/agent/lead-agent";
import { sampleKeyTermsField } from "@/lib/agent/sample-key-terms";
import { publishedDemo } from "@/lib/demo-agent/published";
import { isSampleAgentUrl } from "@/lib/sample-agent";
import { signSampleUrl } from "@/lib/sample-agent-token";
import { storedVoiceRow } from "@/lib/voice/read";
import type { DecideDeps } from "@/lib/engine-override-load";
import { inboundCallLanguages, inboundServedEngine, inboundServedVoice } from "@/lib/agent/inbound-served-engine";
import { getClientProfile } from "@/lib/loyalty-profile";
import { effectiveGreeting } from "@/lib/ai-disclosure";
import { noteOldDefaultGreeting } from "@/lib/old-default-greeting-event";
import { isOldDefaultGreeting } from "@/lib/old-default-greetings";
import { noteGoogleNameNotSaid } from "@/lib/google-name-event";
import { noteCallWithoutTimeZone } from "@/lib/no-time-zone-event";
import { spokenCompanyName } from "@/lib/spoken-company-name";
import { markForwardingTestCall } from "@/lib/forwarding-test-db";
import { getTileToggles } from "@/lib/tile-toggles";
import { clientAgentCallField, receptionistCallFields } from "@/lib/tools/adapters";
import { servedGreetingFallbackTemplate } from "@/lib/voice-try/greeting-fallback";
import { voiceTryConfigRefusal } from "@/lib/voice-try/started";
import { ccTryInboundRefusal } from "@/lib/cc-voice-try/started";
import { openClientAgentTools } from "@/lib/tools/client-agent-secret";
import { clientAgentEnabled, clientAgentMode } from "@/lib/tools/client-agent-switch";
import { checkAgentUrl, type CheckOptions, type Resolver } from "@/lib/net/safe-url";
import { reportUnreadableSecret, type UnreadableReporter } from "@/lib/crypto/unreadable-secret";
import type { OnFallback } from "@/lib/tenant-resolution";
import { inboundTrialRefusal, trialExhaustedBody } from "@/lib/agent/session-config/trial-gate";
import { receptionistCapabilities } from "@/lib/tools/store";
import { featuresForPlan } from "@/lib/plan-features";
import { getPlanFeatureMatrix } from "@/lib/plan-features-storage";
import { PLANS, type PlanKey } from "@/lib/plans";
import { fireSafely } from "@/lib/agent/fire-safely";
import { canDeliverOwnerRecapSafely, hasOwnerChannelSafely } from "@/lib/owner-channel";
import { callerIsAccountStaffSafely } from "@/lib/caller-staff";
import { accountSite } from "@/lib/site-url";
import { calendarPlacesField } from "@/lib/booking-hours-config";
import { timeZoneField } from "@/lib/account-timezone";
import { connectorAlertLabel } from "@/lib/connectors/alert-name";
import { voiceEngineOf } from "@/lib/voice/choice";
import { resolveCallRouteSafely, type ConnectorRouteDeps } from "@/lib/connectors/route-load";
import { connectorRouteField } from "@/lib/connectors/route-token";
import { clientAgentSecretMissing } from "@/lib/connectors/serving-checks";
import { CLIENT_AGENT_OFF } from "@/lib/tools/contract";
import { inboundTestVoice, type VoiceTestResolution } from "@/lib/live-test/voice-test-call";
import { parseVoiceTestParam, VOICE_TEST_PARAM } from "@/lib/live-test/voice-test-profile";
import { receptionDraftSessionRow } from "@/lib/live-test/reception-draft";
import {
  getCapabilitiesDirectiveByPlan,
  getConfigBlocksDirectiveByPlan,
  getGlobalInstructionsByPlan,
  getGreetingFallbackTemplateByPlan,
  getHangupDirectiveByPlan,
  getPerCallContextTemplateByPlan,
  getPromptBlockOrderByPlan,
  getSpokenPhoneDirectiveByPlan,
  getSpokenTimeDirectiveByPlan,
} from "@/lib/settings";

/** The dedup key of the "client agent enabled without a secret" admin alert. */
export const clientAgentNoSecretAlertKey = (userId: string) => `client_agent_no_secret:${userId}`;

/** DNS budget of the serve-time webhook check (call setup path). */
const SERVE_DNS_TIMEOUT_MS = 500;
import {
  resolveTenantByPhone,
  resolveTenantByUserId,
} from "@/lib/tenant";

// Read-only endpoint consumed by the LiveKit agent worker at session start,
// gated by INTERNAL_SECRET.
// Routes by `?phone=<called number>` to load the right tenant's config.
//
// Effective instructions = [global system prompt set by admin] + [tenant persona]
// — that way every tenant inherits cross-cutting rules (anti-silence, tool
// description, response length, etc.) without each having to re-paste them.
export async function handleInboundConfig(req: NextRequest): Promise<Response> {
  // Worker-only, like every other /api/agent/* route: the response carries a
  // tenant's full prompt, business data and external-brain webhook secret.
  // The worker sends x-internal-secret on every call (src/web-api.ts).
  const auth = requireInternalSecret(req);
  if (!auth.ok) return auth.response;
  // The vox home's voice try only (lib/voice-try/started.ts); null for every other call.
  const tryRefusal = await voiceTryConfigRefusal(req);
  if (tryRefusal) return tryRefusal;
  // The call-center demo's voice try, likewise (lib/cc-voice-try/started.ts).
  const ccTryRefusal = await ccTryInboundRefusal(req);
  if (ccTryRefusal) return ccTryRefusal;
  return buildInboundConfig(req.nextUrl.searchParams, LIVE_INBOUND_EFFECTS);
}

/**
 * Every side effect and network step of the inbound resolver, injected so the
 * dashboard's agentState (lib/agent-state/compute.ts) can run the SAME
 * resolver as a dry run: no event, no alert, no forwarding mark, no DNS.
 */
export interface InboundEffects {
  logEvent: typeof logEvent;
  /** The engine decision's reads (tests inject failures); unset = the real ones. */
  engineDeps?: DecideDeps;
  alertAdmins: (args: Parameters<typeof alertAdmins>[0]) => Promise<unknown>;
  onFallback: OnFallback;
  markForwardingTestCall: typeof markForwardingTestCall;
  getClientProfile: typeof getClientProfile;
  /** Reporter for a sealed secret that can't be opened (E1). */
  reportUnreadable: UnreadableReporter;
  /** Options of the serve-time url checks (DNS budget, or an injected resolver). */
  urlCheck: CheckOptions;
  /**
   * B2: the connector routing reads (tests inject failures); unset = the real
   * ones; null = routing bypassed (tests: the pre-B2 path, no lookup).
   */
  connectorDeps?: ConnectorRouteDeps | null;
  /**
   * M4: the microphone test's voice resolution (tests inject a spy / a
   * throw); unset = the real one (voiceTestVoiceSafely). Only ever called
   * for a session carrying a test marker (inboundTestVoice).
   */
  voiceTest?: VoiceTestResolution;
  /** Counts an account still holding one of our old default greetings (once per account); unset = not counted (dry run). */
  noteOldDefaultGreeting?: (userId: string) => Promise<void>;
  /** Counts a Google account whose name the greeting no longer says (once per account); unset = not counted (dry run). */
  noteGoogleNameNotSaid?: (userId: string) => Promise<void>;
  /** Counts an account called with no time zone stored (once per account); unset = not counted (dry run). */
  noteCallWithoutTimeZone?: (userId: string, site: string | null) => Promise<void>;
}

/** The real effects: what the worker's call gets. */
export const LIVE_INBOUND_EFFECTS: InboundEffects = {
  logEvent,
  alertAdmins: (args) => alertAdmins(args),
  onFallback: reportTenantFallback,
  markForwardingTestCall,
  getClientProfile,
  reportUnreadable: reportUnreadableSecret,
  urlCheck: { dnsTimeoutMs: SERVE_DNS_TIMEOUT_MS },
  noteOldDefaultGreeting,
  noteGoogleNameNotSaid,
  noteCallWithoutTimeZone,
};

/** Dry run: no lookup at all; the url checks see a DNS failure (the safe outcome). */
const noDnsResolver: Resolver = async () => {
  throw new Error("dry run: no DNS");
};

/**
 * Dry-run effects: nothing is written, alerted or looked up. A refused
 * webhook / client agent never changes the status (the call still gets the
 * normal Tamara), so skipping DNS can't change whether the config builds.
 */
export const DRY_INBOUND_EFFECTS: InboundEffects = {
  logEvent: async () => {},
  alertAdmins: async () => false,
  onFallback: () => {},
  markForwardingTestCall: async () => false,
  getClientProfile: async () => null,
  reportUnreadable: () => {},
  urlCheck: { resolver: noDnsResolver },
};

/**
 * The inbound session config for these query params (phone / userId /
 * caller / forwardedFrom), the caller already authenticated.
 */
export async function buildInboundConfig(params: URLSearchParams, fx: InboundEffects): Promise<Response> {
  const phone = params.get("phone");
  // Phase 2 (web LiveTest via LiveKit) : le worker passe `userId` extrait
  // du `participant.metadata` JSON pour cibler directement le bon tenant
  // sans chercher un phone_number row. Prioritaire sur `phone` si présent.
  const userId = params.get("userId");
  // Inline resolution so we can log WHICH path was taken — silent fallback
  // to default tenant has burned us before (calendar tools used the wrong
  // user's Google credentials → "Google not connected" symptom).
  // SITE6: there is no default tenant. A userId miss or no identifier is
  // reported (tenant_fallback_used + alert) and answered 404 "No tenant".
  const lookup = await resolveInboundTenantWith(
    { origin: "agent_config", phone, userId },
    {
      byUserId: resolveTenantByUserId,
      byPhone: resolveTenantByPhone,
      onFallback: fx.onFallback,
    },
  );
  const { resolution, tenant } = lookup;
  if (resolution === "unknown_number") {
    // Refuse rather than serve another tenant. The worker hangs up on 404.
    await fx.logEvent({
      source: "tenant",
      event: "unknown_dialed_number",
      message: "Appel refusé : aucun tenant pour le numéro appelé",
      level: "error",
      metadata: { toNumber: phone },
    });
    return NextResponse.json({ error: "unknown_number" }, { status: 404 });
  }
  if (!tenant) {
    return NextResponse.json({ error: "No tenant" }, { status: 404 });
  }

  // ── Plafond essai gratuit : 60 min d'appels OU 24h, au premier atteint ──
  // Pour un tenant `trialing`, on refuse de servir la config (403) dès qu'une
  // des deux limites est franchie → le worker ne démarre pas l'agent. La
  // suppression complète (compte + numéro Twilio) à 24h reste gérée par le
  // cron trial-cleanup ; ce gate coupe en amont quand les 60 min sont
  // atteintes avant la fin des 24h.
  // Admins are exempt: the prod admin is `trialing` with no end date, and the
  // 60-min cap would cut their own number once call durations are recorded.
  // Trialing OR paused (trial ended, not paid): a paused account must be
  // refused too, so it can't skip this block on its status.
  // The decision lives in lib/agent/session-config/trial-gate.ts, shared with
  // the dashboard's agentState (lib/agent-state/compute.ts).
  // An EXPIRED paid account is refused the same way once its grace
  // (lib/expired-grace.ts EXPIRED_GRACE_DAYS after paid_until) is over: the
  // same 403 body (the worker hangs up on 403 trial_exhausted), the event's
  // `cause` says why ("expired").
  // The body carries the account's call language (fr / en / he, else no key):
  // the worker plays its refusal recording in it.
  {
    const refusal = await inboundTrialRefusal(tenant.user);
    if (refusal) {
      const { trialSecondsUsed, cause } = refusal;
      await fx.logEvent({
        source: "tenant",
        event: "trial_exhausted_block",
        message:
          cause === "expired"
            ? `Appel refusé : abonnement expiré, délai de grâce terminé, pour ${tenant.user.id}`
            : `Appel refusé : essai épuisé (${Math.round(trialSecondsUsed / 60)} min utilisées) pour ${tenant.user.id}`,
        level: "warn",
        userId: tenant.user.id,
        metadata:
          cause === "expired"
            ? { cause, paidUntil: tenant.user.paidUntil }
            : { cause, trialSecondsUsed, trialEndsAt: tenant.user.trialEndsAt },
      });
      return NextResponse.json(trialExhaustedBody(tenant.config), { status: 403 });
    }
  }

  // ── Connector routing (B2): which client agent THIS call gets ──────────
  // Zero connector rows (or the CLIENT_AGENT switch off: no query) = "legacy",
  // today's behaviour exactly. Started now, awaited before the capabilities;
  // it never rejects (fail-open: an error = Tamara alone + one admin alert).
  const clientAgentSwitchOn = clientAgentEnabled(clientAgentMode(), tenant.user.role === "admin");
  // M4: a vox microphone test session (web, by userId): the worker forwards
  // the metadata inside the signed LiveKit token as `voiceTest`. Absent / unreadable → null → this
  // payload is byte-identical to today's.
  const voiceTest = userId && !phone ? parseVoiceTestParam(params.get(VOICE_TEST_PARAM)) : null;
  const routePromise = resolveCallRouteSafely({
    accountId: tenant.user.id,
    // Resolved by userId (web LiveTest / call_me): no dialed number.
    phone: userId ? null : phone,
    switchOn: clientAgentSwitchOn,
    toolsConfig: tenant.config.toolsConfig,
    deps: fx.connectorDeps,
    alert: fx.alertAdmins,
    // M4: route to the tested connector (this account's only); else as today.
    ...(voiceTest?.connectorId ? { testConnectorId: voiceTest.connectorId } : {}),
  });

  // ── Parallel DB roundtrips ─────────────────────────────────────────────
  // Toutes les lectures suivantes sont indépendantes. Promise.all les
  // groupe en parallèle → on économise ~6x le coût round-trip vs sériel.
  // logEvent reste awaited pour ne pas perdre l'insert si Railway tue
  // la fonction avant le flush.
  const [
    ,
    globalByPlan,
    planMatrix,
    spokenTimeByPlan,
    spokenPhoneByPlan,
    hangupByPlan,
    perCallContextByPlan,
    configBlocksByPlan,
    blockOrderByPlan,
    greetingFallbackByPlan,
  ] = await Promise.all([
    fx.logEvent({
      source: "tenant",
      event: "agent_config_loaded",
      message: `Config chargée pour ${tenant.user.id} via ${resolution} (userId=${userId ?? "(none)"}, googleConnected=${Boolean(tenant.user.googleRefreshToken)})`,
      level:
        resolution === "phone_match" || resolution === "user_match"
          ? "info"
          : "warn",
      userId: tenant.user.id,
      metadata: {
        resolution,
        // The tenant's own dialled line (kept in clear, lib/event-pii.ts).
        toNumber: phone,
        requestUserId: userId,
        hasGoogle: Boolean(tenant.user.googleRefreshToken),
        hasCalendarId: Boolean(tenant.user.googleCalendarId),
      },
    }),
    getGlobalInstructionsByPlan(),
    getPlanFeatureMatrix(),
    getSpokenTimeDirectiveByPlan(),
    getSpokenPhoneDirectiveByPlan(),
    getHangupDirectiveByPlan(),
    getPerCallContextTemplateByPlan(),
    getConfigBlocksDirectiveByPlan(),
    getPromptBlockOrderByPlan(),
    getGreetingFallbackTemplateByPlan(),
  ]);

  const { config } = tenant;
  // Préfixe global per-plan : permet d'avoir des règles transverses
  // différentes selon Basique / Globale / Premium (ex. ton commercial
  // différent, mentions légales spécifiques). Fallback sur le préfixe du
  // plan whatsapp/Basique si plan inconnu (ex. legacy admin "essential").
  const planKey: PlanKey =
    tenant.user.subscriptionPlan &&
    PLANS.some((p) => p.key === tenant.user.subscriptionPlan)
      ? (tenant.user.subscriptionPlan as PlanKey)
      : PLANS[0].key;
  // perCallContextTemplate follows the same inheritAdminGlobals rule as the
  // admin blocks of the instructions (see lib/agent/session-instructions.ts).
  const inherits = config.inheritAdminGlobals !== false;
  const perCallContextTemplate = inherits
    ? perCallContextByPlan[planKey] ?? ""
    : "";
  // Features activées pour le plan de ce tenant (matrice admin). Le worker
  // utilise cette map pour décider quels tools enregistrer (cf. recent
  // session : règles métier déterministes côté tools, pas dans le prompt).
  const planFeatures = featuresForPlan(planMatrix, tenant.user.subscriptionPlan);

  // Toggles par tuile CRM (pilotés par le tenant) : ne peuvent que DÉSACTIVER
  // une feature autorisée par le plan. Le worker n'enregistre alors plus les
  // tools correspondants, et le prompt annonce la capacité comme désactivée.
  const tileToggles = await getTileToggles(tenant.user.id);
  const route = await routePromise;
  if (route.kind !== "legacy") {
    // fireSafely: an event sink that throws never fails nor changes the config.
    void fireSafely(() =>
      fx.logEvent({
        source: "tenant",
        event: "connector_route",
        message: `Appel routé pour ${tenant.user.id} : ${route.kind}`,
        level: route.kind === "reception" && route.failed ? "error" : "info",
        userId: tenant.user.id,
        metadata: {
          kind: route.kind,
          connectorId: route.kind === "connector" ? route.connectorId : null,
          failed: route.kind === "reception" && route.failed === true,
          accountAgentIgnored: route.kind === "reception" && route.accountAgentIgnored === true,
        },
      }),
    );
  }
  // Tools brick (T1): ONE function decides what the call gets — the same the
  // screen will show. Orders (record_order) ride on the CRM plan feature and
  // the "Commandes" toggle; transfer on the number (served below).
  const { capabilities, tools } = receptionistCapabilities(
    tenant.config,
    tileToggles,
    Boolean(tenant.user.googleRefreshToken),
    planFeatures,
    // T5: the CLIENT_AGENT switch for this account (off = nothing changes).
    clientAgentSwitchOn,
    // B2: "legacy" = the account-level setting (undefined, as before); a
    // connector's number = that connector's agent; any other number = none.
    route.kind === "legacy" ? undefined : route.kind === "connector" ? route.serving.clientAgent : CLIENT_AGENT_OFF,
  );
  const { features, ordersEnabled } = receptionistCallFields(capabilities, planFeatures);

  // Template "capacités" éditable par plan depuis /admin.
  const capabilitiesByPlan = await getCapabilitiesDirectiveByPlan();

  // The ONE language of the call: the stored preferred language of a connector
  // agent (a start language) else the primaryLanguage of the account else "fr".
  // It feeds the language directive of the instructions, the primaryLanguage served to the
  // worker (greeting, per-call context, lock line) and the v2 sentence.
  // fromAgent false (the receptionist, an agent without one) → the served
  // runtime untouched and the spoken list as is: the bytes of today.
  // M4: the microphone test's UNSAVED profile over the tested connector's
  // SAVED voice, only when the marker names a connectorId AND the route IS
  // that connector (a live enabled row of userId). No connectorId, another
  // one, any failure → null → the saved voice below, unchanged: an ACCOUNT
  // voice is never edited by a tenant. Never written. Resolved HERE, before
  // the call's language: a test of a draft language runs in that language
  // (its engine, the fallback included, as the save would serve it: #598).
  const testVoice = await inboundTestVoice(
    voiceTest,
    { userId: tenant.user.id, routedConnectorId: route.kind === "connector" ? route.connectorId : null, ownerRole: tenant.user.role },
    fx.voiceTest,
  );
  // The stored voice of the routed connector read as v2 (null: no connector /
  // no voice); a microphone test's edited v2 in its place (no test: today's).
  const savedAgentVoiceV2 = route.kind === "connector" && route.serving.voice ? (route.serving.voiceV2 ?? null) : null;
  const agentVoiceV2 = testVoice ? testVoice.v2 : savedAgentVoiceV2;
  // (lib/agent/inbound-served-engine.ts, also the prompt preview's.)
  const { callLanguage, callSpoken } = inboundCallLanguages(config, agentVoiceV2);

  // Strip internal IDs — the agent only needs the runtime values.
  // personaConfig (P3) stays out of the worker payload: calls still read the
  // legacy persona columns until the reader switch. Same for the Tools
  // store (T3): calls read the tile toggles + transferNumber.
  // The hidden columns (ids, personaConfig, Tools store, owner recap email)
  // live in ONE list: lib/agent/worker-runtime-config.ts.
  const { updatedAt, ...runtime } = workerRuntimeConfig(config);
  // The ONE language of the call served as primaryLanguage (same key position;
  // `runtime` is a fresh object). A call in the language of the account → the row value.
  if (callLanguage.fromAgent) runtime.primaryLanguage = callLanguage.language;
  // Greeting fallback per-plan : utilisé par le worker quand
  // agent_configs.greeting_instructions est vide. Placeholder
  // `{agent_name}` substitué côté worker (cf. agent.ts).
  // The vox try account (#669) never gets one: its first line is its own
  // instructions' opening line (lib/voice-try/greeting-fallback.ts).
  const greetingFallbackTemplate = servedGreetingFallbackTemplate(tenant.user.id, greetingFallbackByPlan, planKey);

  // ── Cerveau de l'agent : persona Tamara, ou agent externe du tenant ──
  // Réglage par tenant (dashboard). Quand il est actif, le worker cesse
  // d'utiliser la persona assemblée ci-dessus : il transcrit, POSTe chaque
  // tour au endpoint du tenant, et prononce la réponse.
  //
  // AGENT_WEBHOOK_URL reste accepté comme surcharge globale, utile pour
  // tester un endpoint sur tous les tenants sans toucher à leurs réglages.
  // Loyalty v1: who is calling (worker passes `caller`, the From number).
  // Capped at 300 ms and null-safe: never delays or breaks the config.
  const clientProfilePromise = fx.getClientProfile(
    tenant.user.id,
    params.get("caller"),
  );
  // The name the greeting says: at most one indexed read, capped, never rejects.
  const spokenNamePromise = spokenCompanyName(tenant.user, tenant.config.business);
  // Forwarding setup check: an inbound PHONE call (?phone=, not the web
  // LiveTest) during the tenant's test window verifies forwarding.
  // Fire-and-forget, never delays the config.
  if (phone && !userId) {
    // fireSafely: a sync throw is caught too (a bare `void` only ignores the promise).
    void fireSafely(() =>
      fx.markForwardingTestCall(tenant.user.id, {
        forwardedFrom: params.get("forwardedFrom"),
        via: "call_start",
      }),
    );
  }
  const brain = await getAgentBrain(tenant.user.id, fx.reportUnreadable);
  const envOverride = process.env.AGENT_WEBHOOK_URL;
  const candidateWebhook =
    envOverride && envOverride.startsWith("http")
      ? {
          url: envOverride,
          ...(process.env.AGENT_WEBHOOK_SECRET
            ? { secret: process.env.AGENT_WEBHOOK_SECRET }
            : {}),
        }
      : toWorkerWebhook(brain);
  // SSRF guard: a webhook (tenant setting OR the global env override) whose
  // url fails checkAgentUrl is NOT served — the call gets the normal Tamara —
  // and the admins get one alert per source per day. Neither carries the url.
  // A short DNS budget here: this runs while the call is being set up (the
  // worker gives the whole config fetch 5 s). A slow or failed lookup means
  // the webhook is not served — the safe outcome (the normal Tamara answers).
  const { webhook: agentWebhook, refused } = await servedAgentWebhook(candidateWebhook, fx.urlCheck);
  if (refused) {
    const via = envOverride && envOverride.startsWith("http") ? "env_override" : "tenant_setting";
    await fx.logEvent({
      source: "tenant",
      event: "agent_webhook_unsafe",
      message: `Cerveau externe ignoré pour ${tenant.user.id} : adresse refusée (${refused})`,
      level: "error",
      userId: tenant.user.id,
      metadata: { via, code: refused },
    });
    // fireSafely: a sink that throws (sync or async) never fails the config.
    void fireSafely(() =>
      fx.alertAdmins({
        key: via === "env_override" ? "unsafe_agent_webhook:env" : `unsafe_agent_webhook:${tenant.user.id}`,
        subject: "External agent address refused",
        body:
          via === "env_override"
            ? "The global AGENT_WEBHOOK_URL is not a safe address. Calls use the normal Tamara until it is fixed."
            : `The external agent address of account ${tenant.user.id} is not a safe address. Its calls use the normal Tamara until it is changed.`,
        dedupMs: 24 * 60 * 60 * 1000,
        severity: "warning",
      }),
    );
  }
  if (agentWebhook) {
    await fx.logEvent({
      source: "tenant",
      event: "agent_brain_external",
      message: `Cerveau externe actif pour ${tenant.user.id} → ${agentWebhook.url}${envOverride ? " (AGENT_WEBHOOK_URL global override: every tenant goes there)" : ""}`,
      // The env override reroutes EVERY tenant to one endpoint with one
      // secret. Fine for a test, an incident if left on in prod: make it loud.
      level: envOverride ? "warn" : "info",
      userId: tenant.user.id,
      metadata: { via: envOverride ? "env_override" : "tenant_setting" },
    });
  }

  // "Ask your agent" (T5): served ONLY when active (CLIENT_AGENT on for this
  // account, switched on, usable url) AND the url passes the full check
  // (DNS) now — else the key is absent, as on main. The worker (T5c) reads it.
  // E1: the secret is opened only to serve; a sealed one that can't be
  // opened = the client agent is NOT served (fail closed, admins alerted).
  const opened = capabilities.clientAgent.active ? openClientAgentTools(tools, fx.reportUnreadable) : { tools, unreadable: false };
  let clientAgentField = opened.unreadable ? {} : clientAgentCallField(capabilities, opened.tools);
  // Never an unsigned call: switched on with NO secret (an account-level
  // row saved before ON required one, or a connector without one) = the
  // client agent is NOT served (Tamara answers alone), one admin alert per
  // account per day (one key for both routes). The rest of the payload is
  // unchanged.
  if ("clientAgent" in clientAgentField && clientAgentSecretMissing(opened.tools.clientAgent.secret)) {
    clientAgentField = {};
    await fx.logEvent({
      source: "tenant",
      event: "client_agent_no_secret",
      message:
        route.kind === "connector"
          ? `Agent du client ignoré pour ${tenant.user.id} : connecteur sans secret`
          : `Agent du client ignoré pour ${tenant.user.id} : activé sans secret`,
      level: "error",
      userId: tenant.user.id,
      ...(route.kind === "connector" ? { metadata: { connectorId: route.connectorId } } : {}),
    });
    void fireSafely(() =>
      fx.alertAdmins({
        key: clientAgentNoSecretAlertKey(tenant.user.id),
        subject: "Client agent enabled without a secret",
        body:
          route.kind === "connector"
            ? `A connector of account ${tenant.user.id} has no secret. Calls on its number use the normal Tamara until a secret is set.`
            : `The client agent of account ${tenant.user.id} is switched on without a secret. Its calls use the normal Tamara until a secret is set (switching it off and on again creates one).`,
        dedupMs: 24 * 60 * 60 * 1000,
        severity: "warning",
      }),
    );
  }
  if ("clientAgent" in clientAgentField) {
    const safe = await checkAgentUrl(tools.clientAgent.url, fx.urlCheck);
    if (!safe.ok) {
      clientAgentField = {};
      await fx.logEvent({
        source: "tenant",
        event: "client_agent_unsafe",
        message: `Agent du client ignoré pour ${tenant.user.id} : adresse refusée (${safe.code})`,
        level: "error",
        userId: tenant.user.id,
        metadata: { code: safe.code },
      });
    }
  }

  // The sample agent answers this call: the demo text an admin published (lib/demo-agent), null = the coffee shop
  // (the payload is then the same as before it existed). Any other agent: nothing is read. Never throws.
  const sampleDemo = "clientAgent" in clientAgentField && isSampleAgentUrl(clientAgentField.clientAgent?.url) ? await publishedDemo.get() : null;

  // Old own-agent mechanism ON + the new client agent set: the worker still
  // applies the old webhook, so the new brick is silently ignored → one admin
  // alert per account per day. Fire-and-forget and fail-open: never awaited,
  // never throws, reads only values computed above (the payload is unchanged).
  void alertLegacyBrainOverlapSafely({
    userId: tenant.user.id,
    brain,
    clientAgent: tools.clientAgent,
    alert: fx.alertAdmins,
  });

  // E2: the admin engine override of the account's reception product. No
  // override (or a client setting, or an ignored one) → apply false → the
  // voice below is today's, untouched. An ignored override alerts the admins.
  // B2: a connector's own voice when it has one, else the account's (today's).
  // The steps are lib/voice/inbound-call-voice.ts's, the same ones the voice
  // picker composes (inboundCallVoice): the picker lists the engine served here.
  // The receptionist's DRAFT voice test (« test what you see »,
  // lib/live-test/reception-draft.ts): a marker with scope "reception", no
  // connectorId, on the ACCOUNT route → THIS session's voice is built from the
  // draft merged over the stored voice (the reception save's gate re-run here
  // in dry run, never trusted from the param), never stored. Anything else
  // (every real call, a refused draft) → null → `tenant.config`, the stored
  // row, exactly today's line.
  const receptionDraftRow = receptionDraftSessionRow(voiceTest, route.kind, tenant.config, tenant.user.role);
  const voiceRow = receptionDraftRow ?? tenant.config;
  const savedConnectorVoice = route.kind === "connector" ? route.serving.voice : null;
  // The test voice takes the tested connector's voice slot; no test voice =
  // today's line exactly.
  const connectorVoice = testVoice ? testVoice.v1 : savedConnectorVoice;
  // The steps (lib/agent/inbound-served-engine.ts, ALSO run by the prompt
  // preview): today's voice → the engine override (fail-open: a throw → apply
  // false, today's bytes, + one alert) → M3 decision 5 (VOX_ENGINE_CHOICE on
  // only: the agent's EXPLICIT engine beats the product override) → the
  // ENGINE × LANGUAGE guard (VP rule): the resolved engine does not speak the
  // language of the call (that of the connector agent when it wins, else that
  // of the account) → the first engine of the fixed order that does, the
  // voice following it (receptionist: the equivalence table; connector: #483's
  // read-time mapping onto the FALLBACK engine), + one admin alert per account
  // per day. Speaks it → the voice untouched (today's bytes). Fail-open.
  // The guard's voice is also the model by the SERVED engine (VP 2026-12-08,
  // lib/engine-language-voice.ts servedOn): OpenAI + the default model → the
  // latest offered; Gemini / Grok or an explicit model → today's bytes.
  const { voice: voiceConfig, languages: engineLanguageTable } = await inboundServedVoice({
    userId: tenant.user.id,
    config: tenant.config,
    voiceRow,
    connectorVoice,
    agentVoiceV2,
    alert: fx.alertAdmins,
    deps: fx.engineDeps,
    // The engine came from the connector's admin pin (not the account's): the alert names the connector.
    pinnedConnector: (decidedVoice) =>
      route.kind === "connector" && route.serving.voice && route.serving.voice.engine !== "auto" && voiceEngineOf(decidedVoice) === route.serving.voice.engine
        ? { id: route.connectorId, name: () => connectorAlertLabel(route.connectorId) }
        : undefined,
  });
  // The served engine settings (a connector's stored v2 voice applied; the
  // agent's language over an admin languageHint; #671 GPT-Live for the
  // account's own reception only) and the prompt's language rule of THAT engine.
  const { servedEngine, rule: callLanguageRule } = inboundServedEngine(voiceConfig, {
    config: tenant.config,
    callLanguage,
    callSpoken,
    route: route.kind === "connector" ? "connector" : "account",
    // M4: a microphone test's edited v2 voice (its style / language) in place of the saved one.
    stored: {
      stored: route.kind === "connector" && connectorVoice ? (testVoice?.v2 ?? route.serving.voiceV2 ?? null) : null,
      ...(route.kind === "connector" ? { storedRow: storedVoiceRow("connector", null, { id: route.connectorId, userId: tenant.user.id }) } : {}),
    },
    table: engineLanguageTable,
  });

  // The session instructions: ONE pure function (also used by the prompt
  // preview). Block order, admin blocks (blanked when inheritAdminGlobals is
  // false), knowledge, language, capabilities. Built AFTER the engine
  // decision (voice v2): the language block will name the languages of the
  // SERVED engine. Pure, and its inputs (config, the call's language and
  // spoken list, the plan, the directives, the tools) are all read above and
  // never written in between, so the text is the same as when it was built
  // before the voice steps (its builders contain no throw).
  const instructionsInput: InboundInstructionsInput = {
    config,
    callLanguage: {
      primary: callLanguage.language,
      spoken: callSpoken,
      // Voice v2: the rule names the SERVED engine's languages (GPT-Live included) and the admin's lock.
      rule: callLanguageRule,
    },
    planKey,
    directives: {
      globalByPlan,
      spokenTimeByPlan,
      spokenPhoneByPlan,
      hangupByPlan,
      configBlocksByPlan,
      blockOrderByPlan,
      capabilitiesByPlan,
    },
    capabilities: { calendar: features.calendar, crm: features.crm, orders: ordersEnabled },
  };
  // A vox customer's agent in "lead" mode answers this call: not the account's
  // receptionist script, nor its booking / contact / order / company-sheet
  // tools (the worker registers them from the fields below). Its own short
  // instructions and greeting instead (lib/agent/lead-agent.ts). Every other
  // call: null, the payload below is today's, byte for byte.
  const leadAgent = isLeadAgentCall(tenant.user, route)
    ? {
        instructions: leadAgentInstructions(instructionsInput, {
          served: "clientAgent" in clientAgentField,
          canTransfer: Boolean(tenant.config.transferNumber),
        }),
        greeting: leadAgentGreeting(callLanguage.language),
      }
    : null;

  // Not awaited: the call's answer never waits for the count, nor fails with it.
  if (fx.noteOldDefaultGreeting && isOldDefaultGreeting(tenant.config.greetingInstructions)) {
    void fireSafely(() => fx.noteOldDefaultGreeting?.(tenant.user.id));
  }

  const spokenName = await spokenNamePromise;
  const greeting = leadAgent ? leadAgent.greeting : effectiveGreeting(tenant.config, spokenName.name);
  if (fx.noteGoogleNameNotSaid && !leadAgent && spokenName.withheld && effectiveGreeting(tenant.config, spokenName.withheld) !== greeting) {
    void fireSafely(() => fx.noteGoogleNameNotSaid?.(tenant.user.id));
  }
  // A real phone call only: the dashboard's tests come with a userId.
  if (fx.noteCallWithoutTimeZone && phone && !userId && !tenant.user.timeZone) {
    void fireSafely(() => fx.noteCallWithoutTimeZone?.(tenant.user.id, tenant.user.site));
  }

  return NextResponse.json({
    ...runtime,
    ...(leadAgent ? { business: null, knowledge: null } : {}),
    ...(agentWebhook ? { agentWebhook } : {}),
    instructions: leadAgent ? leadAgent.instructions : inboundSessionInstructions(instructionsInput),
    // Engine (admin-only setting, "openai" when unset) and the full voice
    // profile (defaults = today) now come from `...engine` below.
    // Voice contract (V2), served as `voiceConfig` (`voice` is the legacy
    // voice id the live worker reads), plus the legacy engine fields built
    // THROUGH it — identical to the columns (proven by the route snapshots).
    voiceConfig,
    // M4: the effective v2 voice of a microphone test (style, language), ONLY
    // when the marker's profile was applied; every other payload: absent.
    ...(testVoice ? { voiceTestVoice: testVoice.v2 } : {}),
    // The language of the agent wins over an admin languageHint (withCallLanguageHint).
    ...servedEngine,
    // The SAMPLE agent answers this call: the same voiceProfile with its machine names as key terms; else nothing.
    ...sampleKeyTermsField(servedEngine.voiceProfile, "clientAgent" in clientAgentField ? clientAgentField.clientAgent?.url : null, callLanguage.language, sampleDemo?.prepared.names),
    // Call transfer target ('' = none): the worker registers transfer_call only if set.
    transferNumber: tenant.config.transferNumber ?? "",
    // Greeting the worker speaks verbatim, AI disclosure included — the SAME
    // text as the pre-rendered opener (lib/ai-disclosure.ts effectiveGreeting).
    greetingInstructions: greeting,
    // Caller's visit history with this tenant (null = unknown / first call).
    // The caller's past visits are the receptionist's knowledge: never told to an agent's voice.
    clientProfile: leadAgent ? null : await clientProfilePromise,
    features: leadAgent ? { ...features, calendar: false, crm: false } : features,
    ordersEnabled: leadAgent ? false : ordersEnabled,
    // The owner gets the end-of-call recap (WhatsApp or email): the worker
    // then lets the agent offer to take a message; false = it says the plain
    // truth (noted in the call log). Fail-open: any error → false.
    hasOwnerChannel: hasOwnerChannelSafely(tenant.config, planFeatures, accountSite(tenant.user.site)),
    // The owner recap WILL be delivered (lib/owner-recap-gates.ts
    // canDeliverOwnerRecap, the function the recap senders pick their channel
    // from): the worker says it passes a request on (NEXT-WITH) ONLY when
    // true; absent / false → NEXT-WITHOUT. Fail-closed: any error → false.
    canDeliverOwnerRecap: canDeliverOwnerRecapSafely(tenant.config, planFeatures, accountSite(tenant.user.site)),
    // A2b: the caller is the account's owner (owner WhatsApp number) or a
    // platform admin (ADMIN_PHONE_NUMBERS): the worker then plays the OWNER
    // variant of the provider-refusal message. Always a boolean; no caller
    // (web LiveTest, call_me) or any error → false.
    callerIsAccountStaff: callerIsAccountStaffSafely({
      caller: params.get("caller"),
      ownerWhatsapp: tenant.config.ownerWhatsapp,
    }),
    // With a published demo text, the sample's address carries this connector's signature (its own request count).
    ...(sampleDemo && route.kind === "connector" && clientAgentField.clientAgent
      ? { clientAgent: { ...clientAgentField.clientAgent, url: signSampleUrl(clientAgentField.clientAgent.url, route.connectorId) } }
      : clientAgentField),
    // B3: the signed route token, ONLY on a connector route whose client
    // agent is served (and only when SECRETS_KEY is set); the worker echoes
    // it back to /api/calls/end. Every other payload: absent (unchanged).
    ...(route.kind === "connector" && "clientAgent" in clientAgentField
      ? connectorRouteField(tenant.user.id, route.connectorId)
      : {}),
    // G1c: the account's places for the booking tools (id, name, hours),
    // ONLY when BOOKING_HOURS applies to it and it has a place; else absent.
    ...(leadAgent
      ? {}
      : calendarPlacesField({
          userId: tenant.user.id,
          role: tenant.user.role,
          business: tenant.config.business,
          alert: fx.alertAdmins,
        })),
    // G2: the account's time zone (IANA) for the worker's per-call context,
    // ONLY when the account has one stored; absent when NULL (= Asia/Jerusalem,
    // the payload byte-identical). An invalid stored value → Asia/Jerusalem +
    // one admin alert per account per day. A VOX account too (its stored
    // Asia/Jerusalem is absent: the worker's own default).
    ...timeZoneField(tenant.user, fx.alertAdmins),
    updatedAt,
    // Template per-call avec placeholders {date_fr}, {iso_date}, {time},
    // {timeZone}, {caller_hint_block} substitués côté worker à chaque appel
    // ({timeZone} needs worker #73; older stored text keeps the literal zone).
    perCallContextTemplate: leadAgent ? LEAD_AGENT_PER_CALL_CONTEXT : perCallContextTemplate,
    greetingFallbackTemplate,
  });
}
