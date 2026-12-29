import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// Colonne binaire Postgres (audio PCM brut). Drizzle n'a pas de `bytea` natif.
const bytea = customType<{ data: Buffer; default: false }>({
  dataType() {
    return "bytea";
  },
});

// Users own one or more agent_configs. Phase 1 = single user, single config.
// Schema is multi-tenant ready so phase 2 only adds rows, no migration.

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull(),
  passwordHash: text("password_hash").notNull(),
  // 'admin' = global ops (manage tenants, assign numbers); 'user' = standard tenant.
  role: text("role").notNull().default("user"),
  // Optional human label shown in /admin (e.g. salon name).
  displayName: text("display_name").notNull().default(""),

  // Subscription state — drives trial gating & dashboard banners.
  // 'trialing' (default for new signups, durée définie par lib/trial.ts),
  // 'active' (paid), 'expired' (trial ended without subscribing),
  // 'cancelled' (was active).
  subscriptionStatus: text("subscription_status").notNull().default("trialing"),
  // Chosen plan key — see lib/plans.ts. Captured at signup (?plan=…) and
  // updatable from /dashboard/billing.
  subscriptionPlan: text("subscription_plan").notNull().default("essential"),
  trialEndsAt: timestamp("trial_ends_at", { withTimezone: true }),
  // Account display preference: show level-3 ("developer") settings in the
  // dashboard. Display only — admin-only fields stay admin-only whatever it says.
  developerMode: boolean("developer_mode").notNull().default(false),
  // The account's "door": the landing page the visitor signed up from
  // (lib/door.ts). Dashboard presentation ONLY, never a right, never served
  // to the worker. NULL = "reception" at read time (resolveDoor).
  door: text("door"),
  // The site the account belongs to (lib/sites.ts Site): one account per
  // site, so the same e-mail may later hold one account on each site
  // (SITE9 drops the global e-mail unique). SITE1: nothing reads it yet,
  // never served to the worker; every existing row is 'reception'.
  site: text("site").notNull().default("reception"),
  // G2: the account's time zone, an IANA name ("Europe/Paris"). NULL =
  // "Asia/Jerusalem" at read time (lib/account-timezone.ts accountTimeZone):
  // byte-identical behaviour for every account that never set one. Written
  // by an admin (PATCH /api/admin/users/[userId]), by the owner of a vox or
  // reception account, and by the verification of a vox or leads account
  // (lib/display-timezone.ts lists them).
  timeZone: text("time_zone"),
  // The account's products (lib/product-values.ts AccountProductsRecord:
  // { base, addons }). NULL = grandfathered from the plan/status
  // (lib/product-entitlement.ts). Billing only: never served to the worker,
  // read only through an explicit pick (lib/products.ts accountProducts).
  products: jsonb("products"),
  // The account's SALES engine override (E2b, lib/engine-override.ts
  // EngineOverride { engine, model }), set by an admin: ranked above the
  // sales product override on campaign / outbound_test calls. NULL = none.
  // Never served to the worker (only the resolved engine/model goes out);
  // read only through an explicit pick (lib/engine-override-load.ts).
  salesEngineOverride: jsonb("sales_engine_override"),
  // Knowledge contract (S4): the ACCOUNT's companySheet, shared by all its
  // agents (lib/knowledge/contract.ts). Written alongside agent_configs.business,
  // which stays the calls' read source. NULL = built lazily from business.
  companySheet: jsonb("company_sheet"),
  // Stamp posé par le cron trial-cleanup quand l'email d'alerte 2h-avant
  // a été envoyé, pour idempotence (un seul warning par trial). Reste null
  // tant que pas envoyé OU si le user upgrade avant la fenêtre warning.
  trialWarningSentAt: timestamp("trial_warning_sent_at", { withTimezone: true }),
  // ONE TRIAL PER VERIFIED E-MAIL (lib/trial-history.ts, lib/trial-override.ts).
  // trial_restarted_at: the latest ADMIN FRESH TRIAL (NULL = never): the trial
  // minutes and the trial's number lifetime count from it. trial_reused_at:
  // the account was created with its trial ALREADY ENDED (a returning
  // e-mail; NULL = no). Server-only: never in a worker payload.
  trialRestartedAt: timestamp("trial_restarted_at", { withTimezone: true }),
  trialReusedAt: timestamp("trial_reused_at", { withTimezone: true }),
  // The account was verified while the trial history could NOT be asked
  // (lib/trial-history.ts: no TRIAL_EMAIL_KEY, a lookup error): its trial is
  // DEFERRED (paused, never started) until an admin starts it with the fresh
  // trial (lib/trial-override.ts clears both). NULL = not deferred. The cause
  // is one of TRIAL_DEFERRED_CAUSES (key_missing / lookup_failed).
  // Server-only: never in a worker payload.
  trialDeferredAt: timestamp("trial_deferred_at", { withTimezone: true }),
  trialDeferredCause: text("trial_deferred_cause"),
  // Fin de la période payée en cours (posé après un paiement HYP réussi).
  // Null tant que jamais payé. Le renouvellement (one-shot) repousse cette
  // date ; à expiration le compte repasse 'expired'.
  paidUntil: timestamp("paid_until", { withTimezone: true }),
  // Verrou anti-suppression : posé à now+2h quand un paiement HYP est lancé,
  // pour que le cron trial-cleanup ne supprime PAS un compte dont le
  // paiement est en vol (user sur la page HYP au moment où le trial expire).
  deletionLockedUntil: timestamp("deletion_locked_until", { withTimezone: true }),

  // ─ Abonnement : gestion (cancel / renouvellement / changement de plan) ─
  subscriptionPeriod: text("subscription_period"),
  autoRenew: boolean("auto_renew").notNull().default(true),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  scheduledPlan: text("scheduled_plan"),
  scheduledPlanPeriod: text("scheduled_plan_period"),
  scheduledPlanAt: timestamp("scheduled_plan_at", { withTimezone: true }),
  // Carte enregistrée via tokenisation HYP (HK/J5) — Phase D, gated.
  hypToken: text("hyp_token"),
  hypTokenExp: text("hyp_token_exp"),
  cardLast4: text("card_last4"),
  cardBrand: text("card_brand"),

  // Per-tenant Google integration. When refresh_token is null the agent
  // tools fall back to the global Google credentials in env. Calendar +
  // Sheets share the same OAuth scopes so one refresh_token covers both.
  googleRefreshToken: text("google_refresh_token"),
  googleCalendarId: text("google_calendar_id").notNull().default("primary"),
  // Loyalty Calendar sync cursor: null = never synced (next run backfills
  // 12 months), else incremental from this instant (Google updatedMin).
  visitsSyncedAt: timestamp("visits_synced_at", { withTimezone: true }),
  googleSheetId: text("google_sheet_id").notNull().default(""),

  // Email verification gate : false jusqu'à ce que le user entre le code
  // à 4 chiffres reçu par mail. Bloque l'accès à /onboarding et /dashboard
  // tant que pas true (le user reste sur /verify-email après signup).
  emailVerified: boolean("email_verified").notNull().default(false),

  // Locale de l'utilisateur pour les emails transactionnels (verification,
  // welcome, trial warning, deleted). Saved at signup depuis l'URL locale
  // (/he/signup → 'he'). Default 'fr' = même que routing.defaultLocale.
  // Lookup pour les emails envoyés hors-request (cron, API routes).
  locale: text("locale").notNull().default("fr"),

  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
}, (t) => [
  check("users_door_check", sql`${t.door} IN ('reception', 'sales', 'connect')`),
  check("users_site_check", sql`${t.site} IN ('reception', 'leads', 'vox')`),
  // Closed values: lib/trial-history.ts TRIAL_DEFERRED_CAUSES (NULL = not deferred).
  check("users_trial_deferred_cause_check", sql`${t.trialDeferredCause} IN ('key_missing', 'lookup_failed')`),
  uniqueIndex("users_site_email_unique").on(t.site, sql`lower(${t.email})`),
]);

// SITE7: password-reset links. The token (32 random bytes, base64url, sent
// once in the e-mail) is NEVER stored: only its sha256 (hex). One ACTIVE
// (unused) token per user, enforced by the partial unique index: a new
// request replaces the previous one (ON CONFLICT … DO UPDATE). Single use:
// confirming sets used_at in the same transaction as the password write.
// Expiry: expires_at (30 min, the database clock). lib/password-reset/*.
export const passwordResets = pgTable(
  "password_resets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => [uniqueIndex("password_resets_one_active_per_user").on(t.userId).where(sql`${t.usedAt} IS NULL`)],
);

// 4-digit codes envoyés par email pour valider l'adresse au signup.
// Une ligne par tentative : on garde l'historique pour audit, le code
// "actif" est le plus récent non-consumé. Hash bcrypt du code en DB
// (jamais en clair). attempts incrémenté à chaque mauvaise saisie pour
// rate-limit (max 5 tentatives par code, après quoi il faut resend).
export const emailVerifications = pgTable("email_verifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  codeHash: text("code_hash").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  attempts: integer("attempts").notNull().default(0),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

export const agentConfigs = pgTable("agent_configs", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),

  // Persona + voice config — exposed in dashboard.
  instructions: text("instructions").notNull(),
  greetingInstructions: text("greeting_instructions").notNull(),
  // Nom prononcé par l'agent dans la phrase d'accueil ("Bonjour, c'est Sarah").
  // Facultatif — peut rester vide si déjà encodé dans `instructions`.
  agentName: text("agent_name").notNull().default(""),
  model: text("model").notNull().default("gpt-realtime-2"),
  voice: text("voice").notNull().default("marin"),
  temperature: real("temperature").notNull().default(0.8),
  speed: real("speed").notNull().default(1.0),
  maxResponseTokens: integer("max_response_tokens").notNull().default(220),

  // WhatsApp number of the salon owner — receives a recap after every call.
  // Stored E.164 (e.g. +972500000000); empty = WhatsApp recap disabled.
  ownerWhatsapp: text("owner_whatsapp").notNull().default(""),
  // Call transfer (lib/transfer-number.ts): E.164 number the phone agent
  // transfers a caller to when they ask for a person. '' = no transfer.
  // Editable by the tenant and the admin.
  transferNumber: text("transfer_number").notNull().default(""),
  // AI disclosure (EU AI Act art. 50): the greeting tells callers they talk
  // to an AI. ON by default; `aiDisclosureText` = tenant's own sentence
  // ('' = localized default). See lib/ai-disclosure.ts.
  aiDisclosureEnabled: boolean("ai_disclosure_enabled").notNull().default(true),
  aiDisclosureText: text("ai_disclosure_text").notNull().default(""),
  // Owner's morning WhatsApp digest (yesterday's calls, bookings, messages,
  // transfers). ON by default; never sent for a day with zero calls.
  ownerDigestEnabled: boolean("owner_digest_enabled").notNull().default(true),
  // Post-call owner recap by EMAIL (lib/owner-recap-email.ts): the same
  // recap as the WhatsApp one, sent only when the switch is ON *and* an
  // address is set. OFF by default; the address is stored trimmed and
  // lowercased, '' = none. Owner-scoped (tenant or admin via ?asUserId).
  ownerRecapEmail: text("owner_recap_email").notNull().default(""),
  ownerRecapEmailEnabled: boolean("owner_recap_email_enabled").notNull().default(false),
  // Verified numbers (N1, lib/contact-confirmation.ts): per contact value
  // (owner_whatsapp, transfer_number, owner_recap_email) whether its owner
  // proved it, bound to the exact normalised value. Recorded only: nothing
  // is enforced yet. Never holds a code. Never served to the worker, never
  // returned by the config routes.
  contactConfirmations: jsonb("contact_confirmations").notNull().default({}),
  // Call-forwarding setup check (onboarding wizard): the owner starts a
  // 10-min test window, then has someone call the usual business number.
  // The first inbound call to the tenant's number inside the window sets
  // detected_at / verified_at (method 'window'); a forward header matching
  // `forwardingBusinessPhone` is stronger proof (method 'diversion').
  forwardingTestStartedAt: timestamp("forwarding_test_started_at", { withTimezone: true }),
  forwardingBusinessPhone: text("forwarding_business_phone").notNull().default(""),
  forwardingDetectedAt: timestamp("forwarding_detected_at", { withTimezone: true }),
  forwardingVerifiedMethod: text("forwarding_verified_method").notNull().default(""),
  forwardingVerifiedAt: timestamp("forwarding_verified_at", { withTimezone: true }),

  // Default greeting language. The agent will use this for the very first
  // message of each call, then auto-detect and adapt to the caller. Values:
  // 'fr' | 'he' | 'en'.
  primaryLanguage: text("primary_language").notNull().default("fr"),

  // Rappel automatique J-1 envoyé au CLIENT la veille de son RDV (cron
  // /api/cron/appointment-reminders). Désactivé par défaut. WhatsApp uniquement
  // (on ne capture que le téléphone du client, pas son email) : template Twilio
  // Content avec fallback sur le template client approuvé. Le téléphone est lu
  // depuis l'event Google Calendar (ligne "Tel :" de la description).
  // J-1 WhatsApp reminder. ON by default since 2026-11 (migration 0032 also
  // switched it on for existing tenants with Google Calendar connected).
  reminderEnabled: boolean("reminder_enabled").notNull().default(true),

  // Si false, le tenant n'hérite pas des blocs admin (spoken_time,
  // spoken_phone, hangup, per_call_context, config_blocks, admin_global)
  // dans son system prompt assemblé. Seuls persona + language directive
  // sont conservés. Activé par défaut pour préserver le comportement
  // historique. UI : checkbox + popup dans /dashboard/config et /admin.
  inheritAdminGlobals: boolean("inherit_admin_globals").notNull().default(true),

  personality: jsonb("personality")
    .$type<{
      joie?: number;
      empathie?: number;
      dynamisme?: number;
      vitesse?: number;
      creativite?: number;
      humour?: number;
      professionnel?: number;
      reactivite?: number;
      accent?: number;
    }>()
    .notNull()
    .default({}),

  // Niveau de réduction de bruit (ai-coustics Quail Voice Focus 2.1 L).
  // Échelle 1-10 → mappée vers enhancementLevel 0.1-1.0 côté worker.
  // 1 = quasi-désactivé (passthrough), 8 = équilibré (default), 10 = agressif.
  // Appliqué SUR LE CHEMIN TÉLÉPHONE (Twilio worker) et SUR LE CHEMIN WEB
  // (LiveTest via LiveKit, une fois Phase 2 shippée).
  noiseReductionLevel: integer("noise_reduction_level").notNull().default(8),
  // Voice contract v1 (lib/voice/contract.ts), written alongside the legacy
  // voice columns (V5). NULL = never written: derived from the columns.
  // Readers still use the legacy columns until the reader switch ships.
  voiceConfig: jsonb("voice_config"),
  // Persona contract v1 (lib/persona/contract.ts), written alongside the
  // legacy persona columns (P3). NULL = never written: derived from them.
  // Calls still read the legacy columns.
  personaConfig: jsonb("persona_config"),
  // Tools contract v1 (lib/tools/contract.ts), written alongside the CRM
  // tile toggles and transfer_number (T3). NULL = never written: derived.
  // Calls still read the legacy settings.
  toolsConfig: jsonb("tools_config"),
  // The transfer number kept while the Tools transfer switch is OFF
  // (transfer_number is then ''); restored when it is turned back ON.
  transferNumberParked: text("transfer_number_parked"),
  // Speech-to-speech engine for this tenant: "openai" | "gemini" | "xai".
  // NULL = openai. Admin-only (lib/realtime-provider.ts): never shown to or
  // writable by tenants.
  realtimeProvider: text("realtime_provider"),
  // Voice profile (lib/voice-profile.ts): listening / interruption / speaking
  // settings. NULL = all defaults (today's behaviour). Admin-only.
  voiceProfile: jsonb("voice_profile"),

  // Base de connaissances tenant — array de "business" que l'agent peut
  // référencer. Legacy (deprecated 2026-05-28) : remplacé par `business`
  // colonne structurée. Conservé une release pour fallback worker.
  knowledge: jsonb("knowledge")
    .$type<
      Array<{
        id: string;
        toolName: string;
        businessName: string;
        openingHours: string;
        description: string;
      }>
    >()
    .notNull()
    .default(sql`'[]'::jsonb`),

  // Données structurées du tenant : identité, centres (avec horaires hebdo)
  // et soins/tarifs. Remplace `knowledge` (array plat) à terme. Le worker
  // expose 5 tools fixes (list_centres, get_centre_info, get_opening_hours,
  // list_services, find_service) qui lisent cette structure.
  // Géré depuis /dashboard/config → tile "Business".
  business: jsonb("business")
    .$type<{
      identity: { name: string; tagline: string; email: string };
      centres: Array<{
        id: string;
        name: string;
        address: string;
        hours: Record<
          "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun",
          { open: boolean; openTime: string; closeTime: string }
        >;
      }>;
      services: Array<{
        id: string;
        name: string;
        durationMinutes: number;
        priceILS: number;
        centreIds: string[] | "all";
        description: string;
      }>;
      /** Free-text règles strictes injectées en system prompt. */
      centresRules?: string;
      /** Base de connaissances vente/expertise (corps de métier, descriptions
       *  détaillées, détails techniques). Alimentée par le scan, injectée en
       *  system prompt. Cf. lib/business.ts. */
      knowledgeBase?: string;
    }>()
    .notNull()
    .default(
      sql`'{"identity":{"name":"","tagline":"","email":""},"centres":[],"services":[]}'::jsonb`,
    ),

  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

// Log of every call handled by the agent. Stores raw transcript + AI summary
// + WhatsApp delivery sids so we can audit / re-send if needed.
export const calls = pgTable("calls", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),

  fromNumber: text("from_number").notNull().default(""),
  // Number the caller dialed (the tenant's line), trimmed like from_number.
  // '' for calls stored before this column existed (no backfill).
  toNumber: text("to_number").notNull().default(""),
  transcript: jsonb("transcript")
    .$type<Array<{ role: "user" | "assistant"; text: string }>>()
    .notNull()
    .default(sql`'[]'::jsonb`),
  summary: text("summary").notNull().default(""),
  // Durée de l'appel en secondes (déjà présente en DB via migration 0021 ;
  // ajoutée au schéma pour aligner le code — utilisée par le moteur Finance).
  durationSeconds: integer("duration_seconds").notNull().default(0),
  // Engine that took the call ("openai" | "gemini" | "xai") and its real model
  // id, as reported by the worker. NULL for calls before 2026-11-03. Admin-only.
  realtimeProvider: text("realtime_provider"),
  realtimeModel: text("realtime_model"),
  // 'RDV' | 'Annulation' | 'Modification' | 'Transfert' | 'Message' | 'Info'
  // ('' = before this column existed). From the call's deterministic tool
  // events first, keyword classifier as fallback — lib/call-type.ts.
  callType: text("call_type").notNull().default(""),
  // LiveKit room name of the call (lib/call-id.ts); '' for older workers.
  callId: text("call_id").notNull().default(""),

  whatsappClientSid: text("whatsapp_client_sid"),
  whatsappOwnerSid: text("whatsapp_owner_sid"),
  whatsappError: text("whatsapp_error"),
  // The product this call is billed against (lib/call-product.ts,
  // migration 0056). NULL = reception: every row before 0056, and every row
  // after it until the worker reports what a call is (productForCall).
  // Billing only: never served to the worker, never in the dashboard
  // calls / logs responses.
  product: text("product"),
  // Connectors (B1, migration 0062): the connector that handled this call,
  // and whether the client's agent was actually reached during it. NULL =
  // not reported (every row until B3 writes them). Never served to the
  // worker, never in the dashboard calls / logs responses (explicit picks).
  connectorId: uuid("connector_id").references(() => connectors.id, { onDelete: "set null" }),
  clientAgentReached: boolean("client_agent_reached"),
  // Per-turn response times reported by the worker at calls/end (migration
  // 0069): { kind: "agent" | "latency", ...the parsed object } — strict parse
  // and p50 / max recomputed server-side in lib/calls/turn-metrics.ts. NULL =
  // not reported (every row before 0069, old workers, any invalid shape).
  // Served to the account's call detail ONLY for kind "agent"; kind
  // "latency" is analysis only (admin sessions). Never served to the worker.
  turnMetrics: jsonb("turn_metrics"),
  // A test session (migration 0076, worker's calls/end `isTest: true`): the
  // row exists so its MINUTES and COST count (trial gate, products usage,
  // finance, usage warnings), but it is never a CALL: every reader that
  // counts or lists calls filters `is_test = false` (the reader table in
  // lib/calls/is-test.ts). Empty transcript and summary, no recap.
  isTest: boolean("is_test").notNull().default(false),

  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
}, (t) => [
  check("calls_product_check", sql`${t.product} IN ('reception', 'sales', 'connect')`),
  // Per-tenant reads (migration 0078): every account's calls count / sums
  // filter on user_id, and the calls list (lib/transcripts.ts) also orders by
  // created_at DESC; the FK alone creates no index in Postgres. user_id first,
  // so user_id-only reads use it too; ascending, scanned backward it gives
  // exactly ORDER BY created_at DESC (NULLS FIRST), with no Sort.
  index("calls_user_id_created_at_idx").on(t.userId, t.createdAt),
]);

// Usage warnings (P2): one row per account × entry × threshold × period,
// claimed (INSERT … ON CONFLICT DO NOTHING) BEFORE the email is sent, so
// two cron runs at once send one email. lib/usage-warnings.ts.
// No address here: the email goes to users.email, read at send time.
export const usageWarnings = pgTable(
  "usage_warnings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // A product entry ('reception' | 'sales' | 'connect').
    entry: text("entry").notNull(),
    // Percent of the included minutes: 80 or 100.
    threshold: integer("threshold").notNull(),
    periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => [
    unique("usage_warnings_claim").on(t.userId, t.entry, t.threshold, t.periodStart),
    check("usage_warnings_entry_check", sql`${t.entry} IN ('reception', 'sales', 'connect')`),
    check("usage_warnings_threshold_check", sql`${t.threshold} IN (80, 100)`),
  ],
);

// Renewal reminder (cron/billing, lib/renewal-reminder.ts): ONE email per
// account per paid period, a few days before paid_until. The row is the claim,
// inserted BEFORE the send (ON CONFLICT DO NOTHING): a lost claim = another
// run sends it. period_end = the paid_until the reminder was about.
export const renewalReminders = pgTable(
  "renewal_reminders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => [unique("renewal_reminders_once").on(t.userId, t.periodEnd)],
);

// 0082: the numbers of an expired paid account (lib/expired-numbers.ts). One
// row per account and ended period (period_end = the paid_until). warned_at =
// when the e-mail provider ACCEPTED the warning, release_at = the date it
// promised (both NULL until then: no warning, no release).
export const expiredNumberReleases = pgTable(
  "expired_number_releases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
    firstTriedAt: timestamp("first_tried_at", { withTimezone: true }).notNull(),
    lastTriedAt: timestamp("last_tried_at", { withTimezone: true }).notNull(),
    warnedAt: timestamp("warned_at", { withTimezone: true }),
    releaseAt: timestamp("release_at", { withTimezone: true }),
    releasedAt: timestamp("released_at", { withTimezone: true }),
  },
  (t) => [
    unique("expired_number_releases_once").on(t.userId, t.periodEnd),
    check("expired_number_releases_warned_check", sql`(${t.warnedAt} IS NULL) = (${t.releaseAt} IS NULL)`),
  ],
);

// Admin "reset persona to neutral" (POST /api/admin/users/[userId]/reset-persona):
// one row per reset, holding the EXACT values it replaced so an admin can undo
// it (…/reset-persona/undo). `previous` / `applied` =
// { instructions, greetingInstructions, agentName, personaConfig }. Not in the
// events table: lib/logger.ts masks phone numbers and emails inside event
// text, so a prompt holding the business's own number would come back altered.
// Admin-only, never served to the worker. lib/persona-reset.ts.
// `kind` (0065): 'persona' (the above) or 'company_sheet' (POST
// …/reset-company-sheet, lib/company-sheet-reset.ts): previous / applied =
// { business, knowledge, companySheet? } (companySheet absent = SQL NULL).
// Each kind has its own "latest reset" for the undo rule.
export const personaResets = pgTable(
  "persona_resets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    previous: jsonb("previous").notNull(),
    applied: jsonb("applied").notNull(),
    byAdmin: uuid("by_admin").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    undoneAt: timestamp("undone_at", { withTimezone: true }),
    kind: text("kind").notNull().default("persona"),
  },
  (t) => [check("persona_resets_kind_check", sql`${t.kind} IN ('persona', 'company_sheet')`)],
);

// Per-product trials (P3): 7 days + 30 minutes, no card, ONCE per account ×
// product. The unique (user_id, product) IS the "once" guarantee: the
// "Essayer gratuitement" endpoint inserts with ON CONFLICT DO NOTHING.
// Billing only, never served to the worker. lib/product-trials*.ts.
export const accountProductTrials = pgTable(
  "account_product_trials",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // A catalogue product ('reception' | 'reception_multi' | 'sales' | 'connect').
    product: text("product").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    minutesIncluded: integer("minutes_included").notNull(),
  },
  (t) => [
    unique("account_product_trials_once").on(t.userId, t.product),
    check("account_product_trials_product_check", sql`${t.product} IN ('reception', 'reception_multi', 'sales', 'connect')`),
  ],
);

// "Prévenez-moi" (notify-me): an account asked to be told when a product
// entry it does not own becomes available. A record only (no email is sent),
// ONCE per account × entry: the unique (user_id, product) makes the POST
// idempotent (INSERT … ON CONFLICT DO NOTHING). Never served to the worker.
// lib/product-notify.ts.
export const productNotifyRequests = pgTable(
  "product_notify_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // A dashboard entry ('reception' | 'sales' | 'connect').
    product: text("product").notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => [
    unique("product_notify_requests_once").on(t.userId, t.product),
    check("product_notify_requests_product_check", sql`${t.product} IN ('reception', 'sales', 'connect')`),
  ],
);

// ─── Outbound call center (campagnes sortantes) ──────────────────────────
// Un agent sortant réutilisable = une identité d'appel (voix + persona +
// business/connaissance + notifs + canaux). Plusieurs campagnes peuvent
// partager le même agent ; chaque campagne y associe son objectif + ses
// contacts. Découplé de `campaigns` (qui embarquait jusqu'ici la persona).
export const outboundAgents = pgTable("outbound_agents", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  // Libellé affiché dans la liste des agents (ex: "Sarah — vente café").
  name: text("name").notNull(),
  // ─── Persona : voix + identité parlée ───
  agentName: text("agent_name").notNull().default("Sarah"),
  voice: text("voice").notNull().default("marin"),
  language: text("language").notNull().default("fr"),
  instructions: text("instructions").notNull().default(""),
  greeting: text("greeting").notNull().default(""),
  // ─── Business : ce que l'agent vend / représente (fiche distillée d'un
  //     ou plusieurs sites web + URLs sources affichées). ───
  knowledge: text("knowledge").notNull().default(""),
  knowledgeSources: jsonb("knowledge_sources")
    .$type<string[]>()
    .notNull()
    .default(sql`'[]'::jsonb`),
  // ─── Notifications : destinataires des récaps post-appel. ───
  notifications: jsonb("notifications")
    .$type<{ whatsapp?: string; email?: string }>()
    .notNull()
    .default({}),
  // ─── Canaux : sur quels canaux l'agent opère (défauts ; le n° appelant
  //     précis est choisi par campagne). ───
  channels: jsonb("channels")
    .$type<{ phone?: boolean; whatsappVoice?: boolean }>()
    .notNull()
    .default(sql`'{"phone":true}'::jsonb`),
  // ─── Réglages voix (mêmes dimensions que l'agent entrant). Sliders UI 1-10
  //     mappés en speed/temperature/VAD au runtime (lib/voice-tuning.ts). ───
  personality: jsonb("personality")
    .$type<{ vitesse?: number; creativite?: number; reactivite?: number }>()
    .notNull()
    .default({}),
  noiseReductionLevel: integer("noise_reduction_level").notNull().default(8),
  // Voice contract v1 (lib/voice/contract.ts), written alongside the legacy
  // voice columns (V5). NULL = never written: derived from the columns.
  // Readers still use the legacy columns until the reader switch ships.
  voiceConfig: jsonb("voice_config"),
  // Persona contract v1 (lib/persona/contract.ts), written alongside the
  // legacy persona columns (P3). NULL = never written: derived from them.
  // Calls still read the legacy columns.
  personaConfig: jsonb("persona_config"),
  // Tools contract v1, stored only (outbound agents get no tools until T4).
  toolsConfig: jsonb("tools_config"),
  // Sales mission (M2a, lib/mission/store.ts): { version, kind, cold }.
  // NULL = never set. Stored only: the instructions still come from the
  // campaign's goal fields. An agent of the call-centres app holds that app's
  // own shape instead (lib/call-centres-api/agent-row.ts).
  mission: jsonb("mission"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

export type OutboundAgent = typeof outboundAgents.$inferSelect;
export type NewOutboundAgent = typeof outboundAgents.$inferInsert;

// Une campagne = un objectif + une persona + une file de contacts à appeler
// en parallèle par des agents IA. Le worker poll les contacts `queued`
// (claim atomique), dial via trunk SIP sortant, puis POST le résultat.

export const campaigns = pgTable("campaigns", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  // Agent sortant réutilisable associé. Nullable pendant la migration
  // (Phase 1 additive) ; backfillé pour les lignes existantes. Tant que
  // `campaign-config` ne JOIN pas encore l'agent (Phase 2), la persona
  // embarquée ci-dessous reste la source de vérité au runtime.
  agentId: uuid("agent_id").references(() => outboundAgents.id, {
    onDelete: "set null",
  }),
  // 'cold' | 'sales' | 'lead_gen' | 'marketing' | 'custom' — pilote le preset
  // de script + critères de succès injectés dans le prompt.
  goalPreset: text("goal_preset").notNull().default("custom"),
  // Objectif libre injecté dans le system prompt de l'agent.
  objective: text("objective").notNull().default(""),
  // Critère de succès de la campagne (lié à l'objectif) — injecté dans le
  // prompt + utilisé en analyse post-appel. Niveau campagne (Phase 2 :
  // extrait de persona.successCriteria).
  successCriteria: text("success_criteria").notNull().default(""),
  // 'draft' | 'running' | 'paused' | 'completed' | 'archived'
  status: text("status").notNull().default("draft"),
  // Caller-id E.164 (numéro appartenant au tenant — validé à la création).
  fromNumber: text("from_number").notNull().default(""),
  // Persona déplacée vers `outbound_agents` (Phase 2) ; colonne retirée en
  // Phase 3. La campagne référence un agent via `agentId`.
  // Schéma d'extraction défini par l'utilisateur → JSON typé par appel.
  extractionSchema: jsonb("extraction_schema")
    .$type<
      Array<{
        key: string;
        label: string;
        type: "string" | "number" | "boolean" | "enum";
        options?: string[];
        required?: boolean;
      }>
    >()
    .notNull()
    .default(sql`'[]'::jsonb`),
  // Nombre d'appels simultanés autorisés pour cette campagne.
  concurrency: integer("concurrency").notNull().default(3),
  retryRules: jsonb("retry_rules")
    .$type<{
      maxAttempts: number;
      retryOn: Array<"no_answer" | "busy" | "voicemail" | "failed">;
      backoffMinutes: number;
    }>()
    .notNull()
    .default(
      sql`'{"maxAttempts":1,"retryOn":[],"backoffMinutes":60}'::jsonb`,
    ),
  callWindow: jsonb("call_window")
    .$type<{
      timezone: string;
      days: number[]; // 0-6 (dim..sam)
      startHour: number;
      endHour: number;
      respectDnc: boolean;
    }>()
    .notNull()
    .default(
      sql`'{"timezone":"Asia/Jerusalem","days":[1,2,3,4,5],"startHour":9,"endHour":18,"respectDnc":true}'::jsonb`,
    ),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
  startedAt: timestamp("started_at", { withTimezone: true }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
});

// File d'attente de la campagne — une ligne par contact à appeler.
// `userId` dénormalisé pour le scoping worker sans jointure.
export const campaignContacts = pgTable(
  "campaign_contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    phoneNumber: text("phone_number").notNull(),
    contactName: text("contact_name").notNull().default(""),
    // Colonnes CSV/Excel custom → variables {{...}} de personnalisation.
    vars: jsonb("vars")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    // 'queued' | 'claimed' | 'calling' | 'completed' | 'failed'
    //   | 'no_answer' | 'voicemail' | 'busy' | 'skipped'
    status: text("status").notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    // Gate de backoff retry : ne pas re-claim avant cette date.
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    // Lease anti-double-dial : posé au claim, reset par le reaper si périmé.
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    // Live call progress reported by the worker while the call happens:
    // '' | 'dialing' | 'ringing' | 'in_call' | 'ended'. Drives the admin live
    // console; the terminal result still lands in `status` via campaign-result.
    callState: text("call_state").notNull().default(""),
    callStateAt: timestamp("call_state_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    byCampaignStatus: index("campaign_contacts_campaign_status_idx").on(
      t.campaignId,
      t.status,
    ),
  }),
);

// Une ligne par tentative d'appel terminée (miroir de `calls`).
export const campaignCalls = pgTable("campaign_calls", {
  id: uuid("id").primaryKey().defaultRandom(),
  campaignId: uuid("campaign_id")
    .notNull()
    .references(() => campaigns.id, { onDelete: "cascade" }),
  contactId: uuid("contact_id")
    .notNull()
    .references(() => campaignContacts.id, { onDelete: "cascade" }),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  // Lien optionnel vers la table `calls` (réutilisation pipeline existante).
  callId: uuid("call_id").references(() => calls.id, { onDelete: "set null" }),
  phoneNumber: text("phone_number").notNull().default(""),
  // 'connected' | 'no_answer' | 'voicemail' | 'busy' | 'failed'
  outcome: text("outcome").notNull().default("failed"),
  // Disposition auto-classifiée par l'IA (interested|callback|qualified|...).
  disposition: text("disposition").notNull().default(""),
  // 'positive' | 'neutral' | 'negative'
  sentiment: text("sentiment").notNull().default(""),
  summary: text("summary").notNull().default(""),
  transcript: jsonb("transcript")
    .$type<Array<{ role: "user" | "assistant"; text: string }>>()
    .notNull()
    .default(sql`'[]'::jsonb`),
  // Champs extraits typés selon campaigns.extractionSchema.
  extracted: jsonb("extracted")
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  durationSeconds: integer("duration_seconds").notNull().default(0),
  // Coût en centimes pour le KPI cost-per-connect (rempli plus tard).
  costCents: integer("cost_cents").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
  // The worker's call id (x-call-id on /api/agent/campaign-result: a hash of
  // the LiveKit room name, lib/call-id.ts). Same value as events.metadata->>'callId',
  // so a campaign call can be joined to its tool events. NULL for rows written
  // before this column, or when the header was absent/malformed. Not read yet.
  // Never returned by the dashboard routes (excluded in campaigns/[id] GET).
  workerCallId: text("worker_call_id"),
  // Post-call analysis claim (lib/campaigns/analysis.ts): NULL = never
  // claimed; a pending claim {v, pending, claimedAt, token, attempt} while an
  // analysis runs or after a failed attempt; NULL again once disposition/
  // sentiment/summary are written. Internal: never returned by the dashboard
  // routes (excluded in campaigns/[id] GET, not read by the results GET).
  analysisClaim: jsonb("analysis_claim").$type<Record<string, unknown>>(),
}, (t) => ({
  byWorkerCallId: index("campaign_calls_worker_call_id_idx").on(t.workerCallId),
}));

// One row per tenant-owned phone number. The agent looks up the called
// number on each inbound call to know which tenant's persona to load.
export const phoneNumbers = pgTable("phone_numbers", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  // E.164 — globally unique. Index ensures fast lookup on every call.
  phoneNumber: text("phone_number").notNull().unique(),
  // Optional friendly label ("Cabinet principal", "Salon Tel Aviv", etc.).
  label: text("label").notNull().default(""),
  // Twilio resource SID so we can release the number when the tenant cancels.
  // Empty for legacy numbers attached manually before auto-provisioning.
  twilioSid: text("twilio_sid").notNull().default(""),
  // ISO country code for billing/UI ("US", "IL", ...).
  countryCode: text("country_code").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

// Connectors (B1, migration 0062): one plugged-in client agent with its OWN
// dedicated number (lib/connectors/). Several per account. ZERO rows = today's
// behaviour exactly: the account-level agent_configs.tools_config.clientAgent,
// shown as a DERIVED card (lib/connectors/legacy.ts) until its first edit
// writes a row (B4). Not read by any call path in B1; never served to the
// worker. `secret` is SEALED (lib/crypto/secret-box.ts, E1) and write-only:
// responses carry `secretSet` only. A number is never shared between two
// connectors (UNIQUE phone_number_id).
export const connectors = pgTable("connectors", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  url: text("url").notNull().default(""),
  mode: text("mode").notNull(),
  secret: text("secret"),
  voiceConfig: jsonb("voice_config"),
  enabled: boolean("enabled").notNull().default(true),
  // 0081: the picture its owner chose, an id of lib/connectors/avatars.ts;
  // NULL = none. Purely visual: never on the call path.
  avatar: text("avatar"),
  phoneNumberId: uuid("phone_number_id")
    .unique("connectors_phone_number_id_unique")
    .references(() => phoneNumbers.id, { onDelete: "set null" }),
  lastTestAt: timestamp("last_test_at", { withTimezone: true }),
  lastTestOk: boolean("last_test_ok"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
  // Soft delete (migration 0064): set = deleted. The row is KEPT (past calls
  // keep their connector_id); its number is cleared and its secret wiped at
  // deletion. A deleted row never routes, is never listed, never counts.
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
}, (t) => [
  index("connectors_user_id_idx").on(t.userId),
  check("connectors_mode_check", sql`${t.mode} IN ('lead', 'voice')`),
]);

// Connector number claims (B5, migration 0067): one row per explicit "Prendre
// ce numéro" (lib/connectors/numbers.ts). The idempotency record (UNIQUE
// (user_id, idempotency_key): a replayed claim never buys twice) and the
// release ledger (status pending → active → releasing → released, or failed).
// `user_id` has NO foreign key on purpose: a claim outlives its account so the
// cleanup (app/api/cron/connector-numbers) can still finish a pending release.
// `site` = the claimer's users.site: a number claimed on one site is never
// attached to an account of another site (B4 refuses number_wrong_site).
// `provider` = who sold it ('twilio', or 'dry': CONNECTOR_NUMBERS=dry mocks);
// the release always goes through the provider that sold it. `twilio_sid`
// is copied from the phone_numbers row so a release can run after that row
// is gone. `connector_id` (migration 0070, add-only, no backfill) = the
// connector the claim was made for, written by the claim itself; NULL on the
// rows made before it (their connector is in the old key form
// "<key>:<connectorId>", read by lib/connectors/claim-connector.ts) and on a
// B5 claim made before the link. ON DELETE SET NULL: connectors are
// soft-deleted, a hard delete never loses the claim.
export const connectorNumberClaims = pgTable("connector_number_claims", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  site: text("site").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  e164: text("e164").notNull(),
  countryCode: text("country_code").notNull(),
  provider: text("provider").notNull(),
  twilioSid: text("twilio_sid").notNull().default(""),
  phoneNumberId: uuid("phone_number_id").references(() => phoneNumbers.id, { onDelete: "set null" }),
  status: text("status").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
  releasedAt: timestamp("released_at", { withTimezone: true }),
  connectorId: uuid("connector_id").references(() => connectors.id, { onDelete: "set null" }),
  // 0073: failed provider attempts of the release / the reconciliation of
  // this claim (lib/connectors/number-claims.ts); past
  // RELEASE_ATTEMPTS_BEFORE_CRITICAL a CRITICAL admin alert.
  releaseAttempts: integer("release_attempts").notNull().default(0),
}, (t) => [
  unique("connector_number_claims_user_key_unique").on(t.userId, t.idempotencyKey),
  index("connector_number_claims_status_idx").on(t.status),
  index("connector_number_claims_phone_number_id_idx").on(t.phoneNumberId),
  index("connector_number_claims_connector_id_idx").on(t.connectorId),
  check("connector_number_claims_site_check", sql`${t.site} IN ('reception', 'leads', 'vox')`),
  check("connector_number_claims_provider_check", sql`${t.provider} IN ('twilio', 'dry')`),
  // 0073: + 'unknown' (the purchase's answer was lost: reconciled by the cleanup).
  check("connector_number_claims_status_check", sql`${t.status} IN ('pending', 'unknown', 'active', 'releasing', 'released', 'failed')`),
]);

// Une ligne par tentative de paiement HYP (abonnement one-shot). L'`id`
// uuid sert d'Order opaque envoyé à HYP : le handler de retour s'y fie pour
// connaître le plan/montant/devise ATTENDUS (jamais déduit du client). Voir
// docs/superpowers/specs/2026-06-03-hyp-payment-design.md.
//
// Sécurité : au retour HYP, on VERIFY côté serveur (HYP re-signe → un retour
// forgé ne peut pas falsifier CCode=0) PUIS on compare Order+Amount+Coin
// retournés à cette ligne. hyp_transaction_id unique = anti-rejeu/idempotence.
export const paymentOrders = pgTable("payment_orders", {
  // Order opaque envoyé à HYP (param `Order`).
  id: uuid("id").primaryKey().defaultRandom(),
  // NULL = the account was deleted (migration 0079): the order is our record
  // of what was paid, so it OUTLIVES the account (ON DELETE SET NULL, never
  // cascade). lib/release-user.ts fullyDeleteUser nulls raw_response (the
  // provider's payload: card digits, payer name) before the users row goes;
  // amounts, status, transaction id, plan / period and dates stay.
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  // Plan/période achetés — figés au moment de la création de l'ordre.
  planKey: text("plan_key").notNull(),
  period: text("period").notNull(), // 'monthly' | 'annual'
  // Nature de l'ordre pour les reçus/audit : 'subscription' | 'renewal' | 'plan_change'.
  kind: text("kind").notNull().default("subscription"),
  // Devise résolue côté serveur depuis users.locale (he→ILS, sinon EUR).
  currency: text("currency").notNull(), // 'ILS' | 'EUR'
  coin: text("coin").notNull(), // '1' (ILS) | '3' (EUR) — param HYP `Coin`
  // Montant attendu, comparé au montant retourné par HYP au VERIFY.
  expectedAmount: real("expected_amount").notNull(),
  // 'pending' (créé) | 'paid' (vérifié + activé) | 'failed' (refusé/abandonné).
  status: text("status").notNull().default("pending"),
  // Référence transaction HYP (Id) posée à l'activation. Unique → idempotence.
  hypTransactionId: text("hyp_transaction_id").unique(),
  // Réponse VERIFY brute (debug / audit / litige). PERSONAL (card digits,
  // payer name): set NULL when the account is deleted (fullyDeleteUser); an
  // answer that arrives after that keeps its accounting fields only
  // (lib/payment-return.ts answerToKeep, the one writer).
  rawResponse: jsonb("raw_response").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
  // Au-delà de cette date l'ordre pending n'est plus activable (anti-rejeu).
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  paidAt: timestamp("paid_at", { withTimezone: true }),
  // P4 (migration 0060): the lines of a multi-line order (base + add-ons +
  // overage, lib/order-lines.ts OrderLine[]). NULL = a legacy single-plan
  // order, handled exactly as before. expectedAmount = the sum of the lines.
  products: jsonb("products"),
});

// Voice samples (V7): one sample per recommended voice × style × language,
// rendered on the default engine (lib/voice/samples.ts). Regenerable, so never
// committed to git; bump VOICE_SAMPLE_VERSION to re-render.
export const voiceSamples = pgTable(
  "voice_samples",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    voiceId: text("voice_id").notNull(),
    style: text("style").notNull(),
    language: text("language").notNull(),
    version: integer("version").notNull(),
    audioPcm: bytea("audio_pcm").notNull(),
    sampleRate: integer("sample_rate").notNull().default(24000),
    // The model that rendered it (OpenAI samples: the offered latest at render
    // time, lib/voice/sample-model.ts). NULL = rendered before this column
    // (an unknown / older model) or a Gemini / Grok sample (TTS, not keyed).
    renderModel: text("render_model"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    uniq: unique("voice_samples_key").on(t.voiceId, t.style, t.language, t.version),
  }),
);

// Cache de l'audio d'accueil pré-généré (PCM16 24kHz mono) joué instantanément
// au décroché par le worker. Une ligne par (tenant, texte d'opener, voix,
// langue, version de rendu). Régénéré quand le texte/voix change (text_hash ou
// voice change) ou quand render_version est bumpé. Voir
// docs/superpowers/specs/2026-06-04-instant-greeting-design.md.
export const greetingAudio = pgTable(
  "greeting_audio",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    textHash: text("text_hash").notNull(),
    voice: text("voice").notNull(),
    language: text("language").notNull(),
    renderVersion: integer("render_version").notNull().default(1),
    audioPcm: bytea("audio_pcm").notNull(),
    sampleRate: integer("sample_rate").notNull().default(24000),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    uniq: unique("greeting_audio_key").on(
      t.userId,
      t.textHash,
      t.voice,
      t.language,
      t.renderVersion,
    ),
  }),
);

// Idempotence des rappels de RDV J-1. Les RDV vivent uniquement dans Google
// Calendar (pas de table dédiée), donc on trace ici chaque rappel envoyé pour
// ne JAMAIS doubler si le cron repasse. Clé unique (user_id, event_id).
export const appointmentReminders = pgTable(
  "appointment_reminders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // ID de l'événement Google Calendar du RDV.
    eventId: text("event_id").notNull(),
    channel: text("channel").notNull().default("whatsapp"),
    status: text("status").notNull(), // "sent" | "failed"
    clientPhone: text("client_phone").notNull().default(""),
    error: text("error").notNull().default(""),
    // Début du RDV (UTC) — utile pour l'audit / debug.
    appointmentStart: timestamp("appointment_start", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    uniq: unique("appointment_reminders_user_event").on(t.userId, t.eventId),
  }),
);

// Loyalty (v1 = count only): one row per Google Calendar booking that carries
// a client phone. Filled by the Calendar sync (lib/loyalty-sync.ts); a visit
// counts once its start is past and it was not cancelled.
export const clientVisits = pgTable(
  "client_visits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    eventId: text("event_id").notNull(),
    clientPhone: text("client_phone").notNull(), // E.164
    clientName: text("client_name").notNull().default(""),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    cancelled: boolean("cancelled").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    uniq: unique("client_visits_user_event").on(t.userId, t.eventId),
    byClient: index("client_visits_user_phone_idx").on(t.userId, t.clientPhone),
  }),
);

export type ClientVisit = typeof clientVisits.$inferSelect;

// Append-only event log. Surfaced live in /dashboard/logs so the operator
// can see end-to-end call/tool/whatsapp activity without grepping Railway logs.
export const events = pgTable("events", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  // 'info' | 'warn' | 'error' — drives the badge colour in the dashboard.
  level: text("level").notNull().default("info"),
  // 'agent' | 'web' | 'calendar' | 'sheets' | 'whatsapp' | 'auth' | 'tenant'
  source: text("source").notNull(),
  // Stable machine-readable event name, e.g. 'call_received', 'tool_invoked'.
  event: text("event").notNull(),
  // Human-readable one-line summary.
  message: text("message").notNull(),
  // Free-form structured payload (call ids, durations, errors, etc.)
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
}, (t) => ({
  // Campaign live console polls the latest events of one campaign every few
  // seconds: partial expression index so that stays an index scan.
  byCampaign: index("events_campaign_created_idx")
    .on(sql`(${t.metadata}->>'campaignId')`, t.createdAt)
    .where(sql`${t.metadata} ? 'campaignId'`),
  // Same console, worker-side events: the worker's remoteLog carries the
  // campaign under metadata.origin = { kind: 'campaign', campaignId, ... }
  // with no top-level campaignId, so the index above never sees them.
  byOriginCampaign: index("events_origin_campaign_created_idx")
    .on(sql`(${t.metadata}->'origin'->>'campaignId')`, t.createdAt)
    .where(sql`(${t.metadata}->'origin'->>'kind') = 'campaign'`),
  // Call type at call end looks up the call's tool events by call id.
  byCallId: index("events_call_id_idx")
    .on(sql`(${t.metadata}->>'callId')`)
    .where(sql`${t.metadata} ? 'callId'`),
  // Per-tenant event lookups: the call-end WhatsApp dedup (user_id + source +
  // event IN (...) + created_at window) and the call-me cooldown (user_id +
  // event, latest created_at). Without it both are a sequential scan.
  byUserEvent: index("events_user_event_created_idx").on(t.userId, t.event, t.createdAt),
}));

// Singleton key-value store for app-wide settings (system prompt that
// every tenant inherits, default Twilio config, etc.). Read-mostly so a
// single row per key is fine.
export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

// ONE TRIAL PER VERIFIED E-MAIL (lib/trial-history.ts): which e-mails already
// had a trial, per site, so a deleted (or ended) account's address never gets
// a second one. NO address in clear: email_hash = HMAC-SHA256(TRIAL_EMAIL_KEY,
// the normalised address, lib/trial-email.ts) as hex. No user id, no other
// personal data: the row outlives the account on purpose. Written (upsert) at
// account deletion and at trial end; number_used only goes false → true.
export const trialHistory = pgTable(
  "trial_history",
  {
    emailHash: text("email_hash").notNull(),
    site: text("site").notNull(),
    trialUsedAt: timestamp("trial_used_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    numberUsed: boolean("number_used").notNull().default(false),
  },
  (t) => [unique("trial_history_email_site").on(t.emailHash, t.site)],
);

// Verified contacts (N2): the ONE live confirmation code per account and
// contact kind (lib/contact-code.ts). A new send replaces the row; a
// confirm deletes it. The code is never stored: code_hash is a salted
// sha256 bound to the account, the kind and the value; value_hash is the
// sha256 of the normalised value the code was sent to (a value change makes
// the row stale). No address, no number, no code in clear. Deleted with the
// account (cascade).
export const contactConfirmationCodes = pgTable(
  "contact_confirmation_codes",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    valueHash: text("value_hash").notNull(),
    salt: text("salt").notNull(),
    codeHash: text("code_hash").notNull(),
    attempts: integer("attempts").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => [primaryKey({ columns: [t.userId, t.kind] })],
);

export type AppSetting = typeof appSettings.$inferSelect;
export type NewAppSetting = typeof appSettings.$inferInsert;

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type PhoneNumber = typeof phoneNumbers.$inferSelect;
export type NewPhoneNumber = typeof phoneNumbers.$inferInsert;
export type EventRow = typeof events.$inferSelect;
export type NewEvent = typeof events.$inferInsert;
export type AgentConfig = typeof agentConfigs.$inferSelect;
export type NewAgentConfig = typeof agentConfigs.$inferInsert;
export type Call = typeof calls.$inferSelect;
export type NewCall = typeof calls.$inferInsert;
export type Campaign = typeof campaigns.$inferSelect;
export type NewCampaign = typeof campaigns.$inferInsert;
export type CampaignContact = typeof campaignContacts.$inferSelect;
export type NewCampaignContact = typeof campaignContacts.$inferInsert;
export type CampaignCall = typeof campaignCalls.$inferSelect;
export type NewCampaignCall = typeof campaignCalls.$inferInsert;
