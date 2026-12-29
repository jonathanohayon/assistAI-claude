// THE event class table (W1 class guard): EVERY event name the web can log or
// receive from the worker, classified "tenant" (a tenant's event read may
// return it) or "admin" (never returned to a tenant). One source:
// lib/engine-visibility.ts ADMIN_ONLY_EVENTS is DERIVED from it, the intake
// route (app/api/events) classifies worker names against it, and
// scripts/tests/event-classes.test.ts fails on any logged name not listed here.
// Import-free.
//
// W2: the tenant's read is an ALLOW-LIST (default-deny, like #597's route
// table): app/api/dashboard/events returns a tenant ONLY the names classified
// "tenant" here; every other name, including one never seen, is admin-only
// (lib/engine-visibility.ts isAdminOnlyEvent). The ~250 names W1 kept "tenant"
// because tenants saw them on main were reviewed one by one: "tenant" = the
// tenant's own business activity or a useful fact about their account;
// internal / platform / supplier → "admin" (marked "W2 admin: <reason>").
// W1's NEW admin entries are marked "NEW admin".
//
// Dynamic names: only through familyEvent(family, member), whose members are
// enumerated in EVENT_FAMILIES (and listed in the table).

export type EventClass = "tenant" | "admin";

/** Families of names built at run time: `${family}_${member}`. */
export const EVENT_FAMILIES = {
  whatsapp_undelivered: ["owner", "client"],
  campaign: ["start", "pause", "complete", "archive"],
} as const;
export type EventFamily = keyof typeof EVENT_FAMILIES;

/** The one way to build a dynamic event name: the result is always a listed name. */
export function familyEvent<F extends EventFamily>(family: F, member: (typeof EVENT_FAMILIES)[F][number]): `${F}_${(typeof EVENT_FAMILIES)[F][number]}` {
  return `${family}_${member}` as `${F}_${(typeof EVENT_FAMILIES)[F][number]}`;
}

/** The admin-only wrapper an unknown worker name is stored under (original in metadata.originalEvent). */
export const WORKER_EVENT_UNCLASSIFIED = "worker_event_unclassified";

export const EVENT_CLASSES: Record<string, EventClass> = {
  admin_alert_sent: "admin", // web; NEW admin: written on the admin's own row (PM)
  admin_config_updated: "admin", // web; NEW admin: written on the admin's own row (PM)
  admin_cost_rates_updated: "admin", // web; NEW admin: written on the admin's own row (PM)
  admin_demo_user_set: "admin", // web; NEW admin: written on the admin's own row (PM)
  admin_engine_languages_updated: "admin", // web; NEW admin: written on the admin's own row (PM)
  admin_settings_updated: "admin", // web; NEW admin: written on the admin's own row (PM)
  admin_subscription_set: "admin", // web; NEW admin: written on the admin's own row (PM)
  agent_alert_email_failed: "admin", // web (lib/connectors/agent-alert-deps.ts); our e-mail supplier failing
  agent_alert_email_sent: "admin", // web (lib/connectors/agent-alert-deps.ts); the owner was e-mailed that their own agent stopped / works again
  agent_brain_external: "admin", // web; W2 admin: per-call config telemetry; its message names the brain URL / our env override
  agent_brain_refused: "tenant", // web
  agent_brain_updated: "tenant", // web
  agent_config_loaded: "admin", // web; W2 admin: per-call config-load telemetry (platform)
  agent_url_revoked: "tenant", // web
  agent_url_rotated: "tenant", // web
  agent_webhook_rate_limit_failed: "admin", // web; W2 admin: our rate limiter failing (infra)
  agent_webhook_unsafe: "tenant", // web
  agent_webhook_unsafe_url: "tenant", // worker
  api_key_generated: "tenant", // web
  api_key_revoked: "tenant", // web
  appointment_reminder_failed: "tenant", // web
  appointment_reminder_sent: "tenant", // web
  appointment_reminders_tenant_failed: "tenant", // web
  assistant_unavailable: "tenant", // web (the tenant's neutral line for provider_refusal_message_played)
  auto_hangup: "tenant", // worker
  book_conflict: "tenant", // web
  book_conflict_check_failed: "tenant", // web
  book_failed: "tenant", // web
  book_invalid: "tenant", // web
  book_outside_hours: "tenant", // web
  book_past: "tenant", // web
  book_success: "tenant", // web
  business_tools_registered: "admin", // worker; W2 admin: worker telemetry: the tool names registered (internal)
  calendar_selected: "tenant", // web
  call_end_not_delivered: "admin", // worker; NEW admin: the call record never reached /api/calls/end (lib/agent/call-end-alert.ts), platform health only
  call_ended: "tenant", // worker
  call_log_added: "tenant", // web
  call_log_failed: "tenant", // web
  call_me_failed: "tenant", // web
  call_me_started: "tenant", // web
  call_metrics: "tenant", // worker; W2: durations / response times only, through an allow-list (lib/console-theirs-events.ts CALL_METRICS_TENANT_KEYS); tokens / cost / provider / model dropped (VP)
  call_received: "tenant", // web
  call_refused: "admin", // worker; W2 admin: the worker refused a call on platform config (W1: ours)
  call_skipped_empty: "tenant", // web
  call_started: "tenant", // worker
  call_transfer: "tenant", // worker
  call_without_time_zone: "admin", // web; NEW admin: once per account, at a real phone call served with no time zone stored (metadata { site } only): a count for us
  calls_end_forbidden: "admin", // web; W2 admin: internal auth refusal on the worker's post-call hook
  campaign_analysis_auth_failed: "admin", // web (lib/campaigns/analysis.ts deps.log); W2 admin: our AI analysis key / auth failing
  campaign_analysis_catchup: "admin", // web; W2 admin: cron catch-up bookkeeping
  campaign_analysis_failed: "admin", // web (lib/campaigns/analysis.ts deps.log); W2 admin: our AI analysis step failing (internal detail)
  campaign_archive: "tenant", // web family
  campaign_call_done: "tenant", // web
  campaign_call_progress: "tenant", // web
  campaign_call_window_changed: "tenant", // web
  campaign_caller_id_fallback: "tenant", // web
  campaign_capture_catchup: "admin", // web; W2 admin: cron catch-up bookkeeping
  campaign_capture_done: "tenant", // web (lib/campaigns/capture.ts deps.log)
  campaign_capture_failed: "admin", // web (lib/campaigns/capture.ts deps.log); W2 admin: our capture step failing (internal detail)
  campaign_complete: "tenant", // web family
  campaign_contact_released: "admin", // web; NEW admin: one per cron release pass (lib/campaigns/release.ts), every tenant's stuck contacts in one row with no account; the customer sees only the contact's 'failed' status
  campaign_contacts_added: "tenant", // web
  campaign_created: "tenant", // web
  campaign_deleted: "tenant", // web
  campaign_dial: "tenant", // web
  campaign_dial_failed: "tenant", // web
  campaign_dial_skipped: "tenant", // web
  campaign_pause: "tenant", // web family
  campaign_start: "tenant", // web family
  campaign_test_call: "tenant", // web
  cancel_failed: "tenant", // web
  cancel_success: "tenant", // web
  chatctx_snapshot: "admin", // worker; W2 admin: full system prompt / chat context dump (instructions, tools)
  client_added: "tenant", // web
  client_agent_no_secret: "tenant", // web
  client_agent_overrides_legacy_webhook: "admin", // worker; W2 admin: worker config-precedence telemetry
  client_agent_test: "tenant", // web
  client_agent_unsafe: "tenant", // web
  client_agent_unsafe_url: "tenant", // worker
  client_updated: "tenant", // web
  company_sheet_reset: "tenant", // web
  company_sheet_reset_undone: "tenant", // web
  company_sheet_updated: "tenant", // web
  config_fallback_used: "admin", // worker; W2 admin: the worker fell back to the neutral config (platform)
  config_loaded: "admin", // worker
  config_updated: "tenant", // web
  connect_phases: "admin", // worker; W2 admin: call connection timing breakdown (platform)
  connector_created: "tenant", // web
  connector_deleted: "tenant", // web
  connector_legacy_converted: "tenant", // web
  connector_number_claimed: "tenant", // web
  connector_number_lookup_failed: "admin", // web; W2 admin: carrier lookup failure (supplier ops)
  connector_number_pending_settled: "admin", // web (lib/connectors/numbers.ts cleanupLog); W2 admin: number-cleanup bookkeeping (supplier ops)
  connector_number_pending_unknown: "admin", // web (lib/connectors/numbers.ts cleanupLog); W2 admin: number-cleanup bookkeeping (supplier ops)
  connector_number_purchase_failed: "tenant", // web
  connector_number_purchase_unknown: "admin", // web; W2 admin: carrier purchase without answer (supplier ops)
  connector_number_release_failed: "admin", // web; W2 admin: carrier release failure (supplier ops)
  connector_number_release_queued: "admin", // web; W2 admin: release retry queue (ops); its reader queries the DB directly
  connector_number_released: "tenant", // web
  connector_number_released_trial_end: "tenant", // web
  connector_number_rollback: "admin", // web; W2 admin: carrier rollback after a failed attach (supplier ops)
  connector_number_search_failed: "admin", // web; W2 admin: carrier search failure (supplier ops)
  connector_number_trunk_add_timeout: "admin", // web; NEW admin: the LiveKit trunk add timed out after a purchase (supplier ops; the cleanup settles the claim)
  connector_number_trunk_remove_failed: "admin", // web; NEW admin: the LiveKit trunk removal failed or timed out, after a rolled-back purchase (where "claim") or in the cleanup's reconcile (where "reconcile") (supplier ops; reason class only)
  connector_number_unknown_attached: "admin", // web (lib/connectors/numbers.ts cleanupLog); W2 admin: number-cleanup verdict (ops)
  connector_number_unknown_nothing: "admin", // web (lib/connectors/numbers.ts cleanupLog); W2 admin: number-cleanup verdict (ops)
  connector_number_unknown_released: "admin", // web (lib/connectors/numbers.ts cleanupLog); W2 admin: number-cleanup verdict (ops)
  connector_route: "admin", // web; W2 admin: a voice-read tag, not a tenant activity
  connector_tested: "tenant", // web
  connector_updated: "tenant", // web
  connector_voice_save_failed: "admin", // web; W2 admin: internal save failure
  contact_confirmed_by_admin: "tenant", // web
  contact_failed: "tenant", // web
  contact_misconfigured: "tenant", // web
  dispatch_tick: "admin", // web; W2 admin: campaign dispatcher internals (the live console has its own route)
  drive_list_error: "admin", // web; W2 admin: Google Drive API internals
  drive_list_failed: "admin", // web; W2 admin: Google Drive API internals
  email_failed_owner: "tenant", // web
  email_sent_owner: "tenant", // web
  email_skipped_owner_dedup: "tenant", // web
  email_skipped_owner_not_configured: "admin", // web; W2 admin: OUR site sender is not configured (platform config)
  email_test_failed: "tenant", // web
  email_test_not_configured: "admin", // web; W2 admin: OUR e-mail sender is not configured (platform config)
  email_test_rate_limit_failed: "admin", // web; W2 admin: our rate limiter failing (infra)
  email_test_sent: "tenant", // web
  failover_openai_model_fallback: "admin", // worker; NEW admin: names the supplier (OpenAI model failover)
  forwarding_verified: "tenant", // web
  gemini_silent_gen: "admin", // worker
  google_events_list_error: "admin", // web; W2 admin: Google API internals (raw error)
  google_events_list_latency: "admin", // web; W2 admin: Google API latency telemetry
  google_link_cleared_password: "tenant", // web
  google_name_not_said: "admin", // web; NEW admin: once per account, at a call whose automatic greeting no longer says the name of an account created with Google (no name, no metadata): a count for us
  google_oauth_connected: "tenant", // web
  google_oauth_denied: "tenant", // web
  google_oauth_failed: "tenant", // web
  google_oauth_no_refresh: "tenant", // web
  greeting_prerender_failed: "admin", // worker; W2 admin: worker TTS internals (W1: ours)
  infra_region_probe: "admin", // worker
  internal_subscription_set: "admin", // web; NEW admin: an ops (INTERNAL_SECRET) status / plan / trial-dates change on an account; an AUDIT event (lib/events/audit-events.ts)
  live_test_rate_limit_failed: "admin", // web; W2 admin: our rate limiter failing (infra)
  livekit_trunk_remove_failed: "admin", // web; NEW admin: names the supplier (LiveKit trunk)
  login_failed: "tenant", // web
  login_limiter_unavailable: "admin", // web; W2 admin: our rate limiter failing (infra)
  login_no_password: "tenant", // web
  login_rate_limited: "tenant", // web
  login_success: "tenant", // web
  login_unverified: "tenant", // web
  loyalty_backfill_done: "tenant", // web
  loyalty_sync_failed: "admin", // web; W2 admin: our sync failing; the detail is exception / Google text
  manual_sync: "tenant", // web
  manual_sync_failed: "tenant", // web
  minutes_over_alert_failed: "admin", // web; W2 admin: the admins' minutes alert (platform)
  minutes_over_alert_sent: "admin", // web; W2 admin: the admins' minutes alert (platform)
  notify_failed: "tenant", // web
  notify_sent: "tenant", // web
  number_countries_failed: "admin", // web; NEW admin: the supplier's list of countries could not be read (metadata { kept, status })
  number_countries_read: "admin", // web; NEW admin: which countries sell us a number, once a day (country codes and reasons only)
  old_default_greeting_replaced: "admin", // web; NEW admin: once per account, at a call whose stored greeting is one of our old defaults (no text, no metadata): a count for us
  openai_usage: "admin", // web
  opener_render_failed: "admin", // web; NEW admin: the pre-rendered opener audio failed to render (metadata { reason } only), platform health
  order_failed: "tenant", // web
  orphan_events_scrub_failed: "admin", // web; NEW admin: #708 the trial-cleanup step scrubbing pre-#706 orphan events failed (mode + error class only)
  orphan_events_scrub_run: "admin", // web; NEW admin: #708 one line per WRITE run of the orphan-events scrub (rows changed, ms, passes, budget hit; counts only)
  order_recorded: "tenant", // web
  outbound_agent_created: "tenant", // web
  outbound_agent_deleted: "tenant", // web
  owner_channel: "admin", // worker; W2 admin: worker telemetry of the owner channel
  owner_digest_failed: "tenant", // web
  owner_digest_sent: "tenant", // web
  owner_recap_email_updated: "tenant", // web
  owner_recap_lines_duplicate: "admin", // web; NEW admin: a retried call-end, the unconfirmed-write line not repeated (ops)
  owner_recap_lines_failed: "admin", // web; NEW admin: a line-bearing owner recap reached no channel (ops)
  owner_recap_lines_sent: "admin", // web; NEW admin: the once-per-call record of a line-bearing owner recap (ops)
  owner_unconfigured: "tenant", // web
  password_reset_completed: "tenant", // web
  password_reset_limiter_failed: "admin", // web; W2 admin: our rate limiter failing (infra)
  password_reset_refused: "tenant", // web
  password_reset_send_failed: "admin", // web; W2 admin: our e-mail supplier failing
  password_reset_sent: "tenant", // web
  password_set: "tenant", // web
  password_set_refused: "tenant", // web
  payment_for_deleted_account: "admin", // web; NEW admin: a HYP return for an order whose account was deleted (lib/payment-deleted-account.ts), a manual refund to check (ops)
  persona_reset_neutral: "tenant", // web
  persona_reset_undone: "tenant", // web
  provider_key_missing: "admin", // worker
  provider_language_warning: "admin", // worker
  provider_numbers_reconcile_failed: "admin", // web; W2 admin: carrier reconciliation (platform ops)
  provider_numbers_reconciled: "admin", // web; W2 admin: carrier reconciliation (platform ops)
  provider_numbers_stale_check_skipped: "admin", // web; NEW admin: platform-wide reverse check of the provider's numbers (orphan rows)
  provider_numbers_stale_checked: "admin", // web; NEW admin: platform-wide reverse check of the provider's numbers (orphan rows)
  provider_probe_recovered: "admin", // worker; NEW admin: supplier key probe (platform-wide)
  provider_probe_unreachable: "admin", // worker; NEW admin: supplier key probe (platform-wide)
  provider_refusal_message_played: "admin", // worker
  provision_purchase_failed: "admin", // web; W2 admin: carrier purchase failure (supplier detail)
  provision_rollback: "admin", // web; W2 admin: carrier / trunk rollback (supplier detail)
  provision_search_failed: "admin", // web; W2 admin: carrier search failure (supplier detail)
  provision_success: "tenant", // web
  realtime_fatal_error: "admin", // worker
  realtime_provider: "admin", // worker
  realtime_provider_fallback: "admin", // worker
  realtime_provider_fallback_failed: "admin", // worker
  realtime_provider_refused: "admin", // worker
  sip_room_unsuffixed: "admin", // worker; NEW admin: an inbound SIP room name arrived without LiveKit's random suffix (dispatch rule config)
  realtime_provider_sample_render_usage: "admin", // web
  realtime_server_error: "admin", // worker
  realtime_server_warning: "admin", // worker
  realtime_session_shutdown: "admin", // worker
  realtime_zombie_detected: "admin", // worker
  recap_email_code_not_configured: "admin", // web; W2 admin: OUR e-mail sender is not configured
  recap_email_code_rate_limit_failed: "admin", // web; W2 admin: our rate limiter failing (infra)
  recap_email_code_refused: "tenant", // web
  recap_email_code_send_failed: "admin", // web; W2 admin: our e-mail supplier failing
  recap_email_code_sent: "tenant", // web
  recap_email_confirmed: "tenant", // web
  reminders_capped: "tenant", // web
  reminders_no_country_code: "tenant", // web
  expired_number_warning_failed: "admin", // web; our e-mail supplier failing
  expired_number_warning_sent: "tenant", // web
  renewal_reminder_failed: "admin", // web; W2 admin: our e-mail supplier failing
  renewal_reminder_phase_failed: "admin", // web; W2 admin: billing cron internals
  renewal_reminder_sent: "tenant", // web
  reschedule_past: "tenant", // web
  reschedule_success: "tenant", // web
  safe_error_detail: "admin", // web
  self_account_deleted: "tenant", // web
  session_start_failed: "admin", // worker; W2 admin: worker session start failure (W1: ours)
  set_password_limiter_failed: "admin", // web; W2 admin: our rate limiter failing (infra)
  set_password_refused: "tenant", // web
  signup_concurrent: "admin", // web; W2 admin: sign-up race bookkeeping
  signup_failed: "admin", // web; W2 admin: sign-up deferred work failing (internal)
  signup_google: "tenant", // web
  signup_google_exists: "tenant", // web
  signup_limiter_failed: "admin", // web; W2 admin: our rate limiter failing (infra)
  signup_owner_notice_capped: "admin", // web; W2 admin: the notice to the PLATFORM owner
  signup_owner_notice_failed: "admin", // web; W2 admin: the notice to the PLATFORM owner
  signup_owner_notice_no_key: "admin", // web; W2 admin: the notice to the PLATFORM owner (our key)
  signup_owner_notice_sent: "admin", // web; W2 admin: the notice to the PLATFORM owner
  signup_rate_limited: "admin", // web; W2 admin: anti-abuse limiter verdict
  signup_sender_missing: "admin", // web; W2 admin: OUR sender not configured
  signup_unverified_reused: "admin", // web; W2 admin: anti-abuse bookkeeping
  signup_verified: "tenant", // web
  subscription_cancelled: "tenant", // web
  subscription_checkout_started: "tenant", // web
  subscription_downgrade_applied: "tenant", // web
  subscription_downgrade_scheduled: "tenant", // web
  subscription_email_failed: "admin", // web; W2 admin: our e-mail supplier failing
  subscription_expired: "tenant", // web
  subscription_paid: "tenant", // web
  subscription_payment_duplicate: "admin", // web; W2 admin: payment callback idempotency (internal)
  subscription_payment_failed: "tenant", // web
  subscription_payment_rejected: "tenant", // web
  subscription_resumed: "tenant", // web
  subscription_schedule_cleared: "tenant", // web
  summary_failed: "tenant", // web
  summary_generated: "tenant", // web
  tenant_deleted: "admin", // web; W2 admin: an admin deletion audit
  tenant_event_without_account: "admin", // web; NEW admin: a tenant event written with no account (lib/logger.ts accountlessViolation); its name only
  tenant_fallback_used: "admin", // web; W2 admin: platform call routing fallback
  tenant_not_found: "admin", // web; W2 admin: platform call routing miss
  tenant_sync_errors: "tenant", // web
  tenant_sync_failed: "tenant", // web
  tenant_synced: "tenant", // web
  test_session_recorded: "tenant", // web
  tool_outcome: "admin", // worker; NEW admin: a tool outcome class per account x family (lib/agent/tool-outcome-alert.ts), platform health only
  tools_updated: "tenant", // web
  trial_deferred: "admin", // web; NEW admin: the trial history could not be asked at verification (lib/trial-history.ts), internal cause
  trial_exhausted_block: "tenant", // web
  trial_number_release_failed: "admin", // web; W2 admin: carrier release failure (supplier ops)
  trial_number_released: "tenant", // web
  trial_override_granted: "tenant", // web
  trial_paused: "tenant", // web
  trial_paused_email_failed: "admin", // web; W2 admin: our e-mail supplier failing
  trial_paused_email_sent: "tenant", // web
  trial_reused: "admin", // web; W2 admin: anti-abuse audit (one trial per e-mail)
  trial_warning_failed: "admin", // web; W2 admin: our e-mail supplier failing
  trial_warning_sent: "tenant", // web
  turn_metrics_mismatch: "admin", // web; W2 admin: metrics consistency check (internal)
  twilio_number_release_failed: "admin", // web; NEW admin: names the supplier (Twilio)
  twilio_number_released: "admin", // web; NEW admin: names the supplier (Twilio)
  twilio_signature_invalid: "admin", // web; NEW admin: names the supplier (Twilio webhook signature)
  twilio_signature_valid: "admin", // web; NEW admin: names the supplier (Twilio webhook signature)
  unknown_dialed_number: "admin", // web; W2 admin: platform routing miss
  usage_warning_failed: "admin", // web; W2 admin: our e-mail supplier failing
  usage_warning_sent: "tenant", // web
  verification_code_capped: "admin", // web; W2 admin: anti-abuse cap (platform)
  verification_code_failed: "admin", // web; W2 admin: code issue failing (internal)
  verification_code_no_key: "admin", // web; W2 admin: OUR key missing
  verification_email_failed: "admin", // web; W2 admin: our e-mail supplier failing
  verification_email_sent: "tenant", // web
  verification_resend_ceiling: "admin", // web; W2 admin: anti-abuse ceiling (platform)
  verification_resend_limiter_failed: "admin", // web; W2 admin: our rate limiter failing (infra)
  verification_resent: "tenant", // web
  verify_failed: "tenant", // web
  verify_limiter_failed: "admin", // web; W2 admin: our rate limiter failing (infra)
  verify_success: "tenant", // web
  voice_contract_fallback: "admin", // web
  voice_contract_precedence_failed: "admin", // web
  voice_contract_reception_stored_failed: "admin", // web (M5: lib/voice/reception-stored-voice.ts)
  voice_contract_unknown_model: "admin", // web
  voice_test_limit_reached: "admin", // web; which limit of the account refused a microphone test (hour / day / agent)
  voice_test_global_cap: "admin", // web; W2 admin: platform-wide cap
  voice_test_rate_limit_failed: "admin", // web; W2 admin: our rate limiter failing (infra)
  cc_voice_try_cap_hit: "admin", // web; NEW admin: a cap refused a try of the call-center demo's voice (scope only)
  cc_voice_try_event: "admin", // web (lib/cc-voice-try/events.ts); NEW admin: a worker event of that try, which has no account: its original name, call id and usage numbers only
  cc_voice_try_off_requested: "admin", // web; NEW admin: that try requested while switched off
  cc_voice_try_purge_failed: "admin", // web; NEW admin: a step of its cleanup failed (step and error class only)
  cc_voice_try_usage_unsorted: "admin", // web; NEW admin: a usage without an account, received while that try's rooms could not be read (call id and numbers only)
  cc_voice_try_unavailable: "admin", // web; NEW admin: that try refused fail-closed (reason only)
  voice_try_account_drift: "admin", // web; NEW admin: #669 the try account's rows differ from the code (table names only, or "try_rows_old_mode")
  voice_try_seed_upgraded: "admin", // web; NEW admin 21/12: the try account's rows were on the previous seed (the salon) and were upgraded to the coffee shop (table names only)
  voice_try_cap_hit: "admin", // web; NEW admin: #669 a cap refused a vox try (scope only)
  voice_try_off_requested: "admin", // web; NEW admin: #669 a vox try requested while switched off
  voice_try_purge_failed: "admin", // web; NEW admin: #669 the trial-cleanup step pruning the try's ledgers failed (error class only)
  voice_try_unavailable: "admin", // web; NEW admin: #669 a vox try refused fail-closed (reason only)
  webhook_agent_turn_failed: "tenant", // worker
  website_scan_agent_failed: "admin", // web; NEW admin: #611 scan-hints: an extraction agent's internal detail
  website_scan_failed: "admin", // web; NEW admin: #611 scan-hints: the scan's internal detail
  website_scanned: "tenant", // web
  welcome_email_crashed: "admin", // web; W2 admin: our e-mail supplier failing
  welcome_email_failed: "admin", // web; W2 admin: our e-mail supplier failing
  welcome_email_sent: "tenant", // web
  whatsapp_failed_client: "tenant", // web
  whatsapp_failed_owner: "tenant", // web
  whatsapp_sent_client: "tenant", // web
  whatsapp_sent_owner: "tenant", // web
  whatsapp_skipped_client: "tenant", // web
  whatsapp_skipped_owner_dedup: "tenant", // web
  whatsapp_undelivered_client: "tenant", // web family
  whatsapp_undelivered_owner: "tenant", // web family
  worker_event_keys_dropped: "admin", // web; NEW admin: metadata keys dropped from a tenant-class worker post (lib/events/worker-intake.ts); the key NAMES only
  worker_event_rejected: "admin", // web; NEW admin: a worker post under an audit name refused at the intake (lib/events/worker-intake.ts); its name + a reason code only
  worker_event_unclassified: "admin", // web; NEW admin: intake wrapper for a worker name the table does not know (original name in metadata.originalEvent)

  // RETIRED names (#708): no code logs them any more, but rows under them are
  // still stored (the pre-#706 orphan-events scrub, lib/events/orphan-scrub.ts,
  // met them). Classified by what they carried WHEN logged (git history), so
  // that scrub decides them; every one was logged without a userId.
  contact_added: "tenant", // RETIRED web, 2026-05-10 → 05-11 (7936fdbb → f97cd14d, app/api/sheets/contact/route.ts): message "Contact ajouté : <name> · <phone>", metadata { name, phone, email, notes } of the CALLER
  reasoning_effort_exhausted: "tenant", // TENANT by the « if unsure, blank » rule (TL 17/12: OpenAI's error text can echo request content; a 7-month-old probe diagnostic). Was: RETIRED worker, 2026-05-12 → 05-13 (ba07fac → 4c88acc, agent.ts): a probe of OpenAI session params; message = the variant count, metadata { variants: fixed param-path labels }
  reasoning_effort_rejected: "tenant", // TENANT by the « if unsure, blank » rule (TL 17/12: OpenAI's error text can echo request content; a 7-month-old probe diagnostic). Was: RETIRED worker, same probe: message "<fixed param path> rejeté : <OpenAI error text>", metadata { variant, param, error } (supplier text about OUR session.update; same content class as realtime_server_error)
  signup_cancelled: "tenant", // RETIRED web, 2026-05-11 → 12-04 (30bf2a28 → 4357d7e2, app/api/auth/cancel-signup/route.ts): message held the account's E-MAIL until a160bb95 (11-15), then its user id; metadata { email } then { emailHash }
};

/**
 * Name families that are admin by construction (they name the supplier, or
 * are ops-only): any name starting with one is "admin", listed or not
 * (voice_style_opened_changed lives only in lib/voice/style-opened.ts, by
 * that module's own rule). lib/engine-visibility.ts reads them from here.
 */
export const ADMIN_EVENT_PREFIXES = [
  "realtime_provider_",
  "provider_refusal_",
  // A stored voice served as today's (lib/voice/fallback-event.ts): ops only.
  "voice_contract_",
  // The admin style switch's audit (voice_style_opened_changed, lib/voice/style-opened.ts).
  "voice_style_",
] as const;

/** The class of a name (the table, then the admin prefix families), or undefined when unknown. */
export function eventClass(name: string, classes: Record<string, EventClass> = EVENT_CLASSES): EventClass | undefined {
  if (Object.prototype.hasOwnProperty.call(classes, name)) return classes[name];
  return ADMIN_EVENT_PREFIXES.some((p) => name.startsWith(p)) ? "admin" : undefined;
}

/**
 * A name the module CLASSIFIES (the table or an admin prefix family). Not
 * classified: a name eventClass does not know, and the intake wrapper
 * WORKER_EVENT_UNCLASSIFIED itself (it stands for a worker name nobody
 * classified). The one rule intakeEventName and the #708 orphan-events scrub
 * (lib/events/orphan-scrub.ts) both read.
 */
export function isClassifiedEventName(name: string, classes: Record<string, EventClass> = EVENT_CLASSES): boolean {
  return eventClass(name, classes) !== undefined && name !== WORKER_EVENT_UNCLASSIFIED;
}

/** Every name classified "admin". */
export const ADMIN_EVENT_NAMES: readonly string[] = Object.keys(EVENT_CLASSES).filter((n) => EVENT_CLASSES[n] === "admin");

/**
 * Intake of a worker event (app/api/events): a name the table knows is
 * stored as is; an UNKNOWN name is stored under WORKER_EVENT_UNCLASSIFIED
 * (admin-only by NAME, forever) with the original name in
 * metadata.originalEvent. Classifying that name "tenant" later never exposes
 * the old rows: only rows posted after the reclassification carry the real name.
 */
export function intakeEventName(
  posted: { event: string; metadata?: Record<string, unknown> },
  classes: Record<string, EventClass> = EVENT_CLASSES,
): { event: string; metadata?: Record<string, unknown> } {
  if (isClassifiedEventName(posted.event, classes)) return { event: posted.event, metadata: posted.metadata };
  return { event: WORKER_EVENT_UNCLASSIFIED, metadata: { ...(posted.metadata ?? {}), originalEvent: posted.event } };
}

/**
 * The event names that may LEGITIMATELY be written with no account (user_id
 * NULL), each with its reason. Every other "tenant" name must reach its row
 * with a user_id: such a row is reached by neither scrub (#706 at the
 * account's deletion: no account; #708 orphan scrub: created after its
 * cutoff), so caller data in it would stay forever.
 * Enforced by lib/logger.ts (accountlessViolation: throws in development /
 * test; in production the row is stripped by lib/events/scrub.ts and an
 * admin-only event reports it) and statically by
 * scripts/tests/caller-events-user-id.test.ts. A listed name carries NO
 * caller-derived value at all (no raw value, no hash, no last 4).
 */
export const ACCOUNTLESS_EVENTS: Readonly<Record<string, string>> = {
  login_failed: "the unknown-address branch: no account has that address (the wrong-password branch passes userId); no personal field at all",
  login_rate_limited: "the limiter refused an address that matches no account (a known one passes userId); no personal field at all",
  password_reset_refused: "the token matched no account (invalid / expired / used / other site): there is no account to attribute; metadata { site } only, no personal field",
  set_password_refused: "the setup link matched no account (invalid / used / expired / other site): there is no account to attribute; metadata { site } only, no personal field",
  connector_number_released: "a connector number claim OUTLIVES its deleted account (the hourly cleanup retries the release after deletion: lib/connectors/number-claims.ts claimEventUserId); events.user_id is a FK, so the deleted account's id goes in metadata.accountId; ids only (claimId, accountId, connectorId, provider), no personal field. A live account's release passes userId",
  self_account_deleted: "logged AFTER the account is deleted (events.user_id is a FK: the account id would make the insert fail); the deletion audit: deletedUserId and release counts, no personal field at all",
};

/**
 * True when writing `event` with no account breaks the rule above: a "tenant"
 * name, not listed in ACCOUNTLESS_EVENTS, with no user id.
 */
export function accountlessViolation(event: string, userId: string | null | undefined): boolean {
  if (userId) return false;
  if (Object.prototype.hasOwnProperty.call(ACCOUNTLESS_EVENTS, event)) return false;
  return eventClass(event) === "tenant";
}
