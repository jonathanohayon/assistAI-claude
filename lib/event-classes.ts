// THE event class table (W1 class guard): EVERY event name the web can log or
// receive from the worker, classified "tenant" (a tenant's event read may
// return it) or "admin" (never returned to a tenant). One source:
// lib/engine-visibility.ts ADMIN_ONLY_EVENTS is DERIVED from it, the intake
// route (app/api/events) classifies worker names against it, and
// scripts/tests/event-classes.test.ts fails on any logged name not listed here.
// Import-free.
//
// The read is still a deny-list (admin names dropped, plus the prefix families
// in lib/engine-visibility.ts); W2 turns it into a full allow-list. "tenant"
// below keeps today's visibility for every name that was visible on main;
// the NEW admin entries are marked.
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
  agent_brain_external: "tenant", // web
  agent_brain_refused: "tenant", // web
  agent_brain_updated: "tenant", // web
  agent_config_loaded: "tenant", // web
  agent_url_revoked: "tenant", // web
  agent_url_rotated: "tenant", // web
  agent_webhook_rate_limit_failed: "tenant", // web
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
  business_tools_registered: "tenant", // worker
  calendar_selected: "tenant", // web
  call_ended: "tenant", // worker
  call_log_added: "tenant", // web
  call_log_failed: "tenant", // web
  call_me_failed: "tenant", // web
  call_me_started: "tenant", // web
  call_metrics: "tenant", // worker
  call_received: "tenant", // web
  call_refused: "tenant", // worker
  call_skipped_empty: "tenant", // web
  call_started: "tenant", // worker
  call_transfer: "tenant", // worker
  calls_end_forbidden: "tenant", // web
  campaign_analysis_auth_failed: "tenant", // web (lib/campaigns/analysis.ts deps.log)
  campaign_analysis_catchup: "tenant", // web
  campaign_analysis_failed: "tenant", // web (lib/campaigns/analysis.ts deps.log)
  campaign_archive: "tenant", // web family
  campaign_call_done: "tenant", // web
  campaign_call_progress: "tenant", // web
  campaign_call_window_changed: "tenant", // web
  campaign_caller_id_fallback: "tenant", // web
  campaign_capture_catchup: "tenant", // web
  campaign_capture_done: "tenant", // web (lib/campaigns/capture.ts deps.log)
  campaign_capture_failed: "tenant", // web (lib/campaigns/capture.ts deps.log)
  campaign_complete: "tenant", // web family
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
  chatctx_snapshot: "tenant", // worker
  client_added: "tenant", // web
  client_agent_no_secret: "tenant", // web
  client_agent_overrides_legacy_webhook: "tenant", // worker
  client_agent_test: "tenant", // web
  client_agent_unsafe: "tenant", // web
  client_agent_unsafe_url: "tenant", // worker
  client_updated: "tenant", // web
  company_sheet_reset: "tenant", // web
  company_sheet_reset_undone: "tenant", // web
  company_sheet_updated: "tenant", // web
  config_fallback_used: "tenant", // worker
  config_loaded: "admin", // worker
  config_updated: "tenant", // web
  connect_phases: "tenant", // worker
  connector_created: "tenant", // web
  connector_deleted: "tenant", // web
  connector_legacy_converted: "tenant", // web
  connector_number_claimed: "tenant", // web
  connector_number_lookup_failed: "tenant", // web
  connector_number_pending_settled: "tenant", // web (lib/connectors/numbers.ts cleanupLog)
  connector_number_pending_unknown: "tenant", // web (lib/connectors/numbers.ts cleanupLog)
  connector_number_purchase_failed: "tenant", // web
  connector_number_purchase_unknown: "tenant", // web
  connector_number_release_failed: "tenant", // web
  connector_number_release_queued: "tenant", // web
  connector_number_released: "tenant", // web
  connector_number_released_trial_end: "tenant", // web
  connector_number_rollback: "tenant", // web
  connector_number_search_failed: "tenant", // web
  connector_number_unknown_attached: "tenant", // web (lib/connectors/numbers.ts cleanupLog)
  connector_number_unknown_nothing: "tenant", // web (lib/connectors/numbers.ts cleanupLog)
  connector_number_unknown_released: "tenant", // web (lib/connectors/numbers.ts cleanupLog)
  connector_route: "tenant", // web
  connector_tested: "tenant", // web
  connector_updated: "tenant", // web
  connector_voice_save_failed: "tenant", // web
  contact_confirmed_by_admin: "tenant", // web
  contact_failed: "tenant", // web
  contact_misconfigured: "tenant", // web
  dispatch_tick: "tenant", // web
  drive_list_error: "tenant", // web
  drive_list_failed: "tenant", // web
  email_failed_owner: "tenant", // web
  email_sent_owner: "tenant", // web
  email_skipped_owner_dedup: "tenant", // web
  email_skipped_owner_not_configured: "tenant", // web
  email_test_failed: "tenant", // web
  email_test_not_configured: "tenant", // web
  email_test_rate_limit_failed: "tenant", // web
  email_test_sent: "tenant", // web
  failover_openai_model_fallback: "admin", // worker; NEW admin: names the supplier (OpenAI model failover)
  forwarding_verified: "tenant", // web
  gemini_silent_gen: "admin", // worker
  google_events_list_error: "tenant", // web
  google_events_list_latency: "tenant", // web
  google_link_cleared_password: "tenant", // web
  google_oauth_connected: "tenant", // web
  google_oauth_denied: "tenant", // web
  google_oauth_failed: "tenant", // web
  google_oauth_no_refresh: "tenant", // web
  greeting_prerender_failed: "tenant", // worker
  infra_region_probe: "admin", // worker
  live_test_rate_limit_failed: "tenant", // web
  livekit_trunk_remove_failed: "admin", // web; NEW admin: names the supplier (LiveKit trunk)
  login_failed: "tenant", // web
  login_limiter_unavailable: "tenant", // web
  login_no_password: "tenant", // web
  login_rate_limited: "tenant", // web
  login_success: "tenant", // web
  login_unverified: "tenant", // web
  loyalty_backfill_done: "tenant", // web
  loyalty_sync_failed: "tenant", // web
  manual_sync: "tenant", // web
  manual_sync_failed: "tenant", // web
  minutes_over_alert_failed: "tenant", // web
  minutes_over_alert_sent: "tenant", // web
  notify_failed: "tenant", // web
  notify_sent: "tenant", // web
  openai_usage: "admin", // web
  order_failed: "tenant", // web
  order_recorded: "tenant", // web
  outbound_agent_created: "tenant", // web
  outbound_agent_deleted: "tenant", // web
  owner_channel: "tenant", // worker
  owner_digest_failed: "tenant", // web
  owner_digest_sent: "tenant", // web
  owner_recap_email_updated: "tenant", // web
  owner_unconfigured: "tenant", // web
  password_reset_completed: "tenant", // web
  password_reset_limiter_failed: "tenant", // web
  password_reset_refused: "tenant", // web
  password_reset_send_failed: "tenant", // web
  password_reset_sent: "tenant", // web
  password_set: "tenant", // web
  password_set_refused: "tenant", // web
  persona_reset_neutral: "tenant", // web
  persona_reset_undone: "tenant", // web
  provider_key_missing: "admin", // worker
  provider_language_warning: "admin", // worker
  provider_numbers_reconcile_failed: "tenant", // web
  provider_numbers_reconciled: "tenant", // web
  provider_numbers_stale_check_skipped: "admin", // web; NEW admin: platform-wide reverse check of the provider's numbers (orphan rows)
  provider_numbers_stale_checked: "admin", // web; NEW admin: platform-wide reverse check of the provider's numbers (orphan rows)
  provider_probe_recovered: "admin", // worker; NEW admin: supplier key probe (platform-wide)
  provider_probe_unreachable: "admin", // worker; NEW admin: supplier key probe (platform-wide)
  provider_refusal_message_played: "admin", // worker
  provision_purchase_failed: "tenant", // web
  provision_rollback: "tenant", // web
  provision_search_failed: "tenant", // web
  provision_success: "tenant", // web
  realtime_fatal_error: "admin", // worker
  realtime_provider: "admin", // worker
  realtime_provider_fallback: "admin", // worker
  realtime_provider_fallback_failed: "admin", // worker
  realtime_provider_refused: "admin", // worker
  realtime_provider_sample_render_usage: "admin", // web
  realtime_server_error: "admin", // worker
  realtime_server_warning: "admin", // worker
  realtime_session_shutdown: "admin", // worker
  realtime_zombie_detected: "admin", // worker
  recap_email_code_not_configured: "tenant", // web
  recap_email_code_rate_limit_failed: "tenant", // web
  recap_email_code_refused: "tenant", // web
  recap_email_code_send_failed: "tenant", // web
  recap_email_code_sent: "tenant", // web
  recap_email_confirmed: "tenant", // web
  reminders_capped: "tenant", // web
  renewal_reminder_failed: "tenant", // web
  renewal_reminder_phase_failed: "tenant", // web
  renewal_reminder_sent: "tenant", // web
  reschedule_past: "tenant", // web
  reschedule_success: "tenant", // web
  safe_error_detail: "admin", // web
  self_account_deleted: "tenant", // web
  session_start_failed: "tenant", // worker
  set_password_limiter_failed: "tenant", // web
  set_password_refused: "tenant", // web
  signup_concurrent: "tenant", // web
  signup_failed: "tenant", // web
  signup_google: "tenant", // web
  signup_google_exists: "tenant", // web
  signup_limiter_failed: "tenant", // web
  signup_owner_notice_capped: "tenant", // web
  signup_owner_notice_failed: "tenant", // web
  signup_owner_notice_no_key: "tenant", // web
  signup_owner_notice_sent: "tenant", // web
  signup_rate_limited: "tenant", // web
  signup_sender_missing: "tenant", // web
  signup_unverified_reused: "tenant", // web
  signup_verified: "tenant", // web
  subscription_cancelled: "tenant", // web
  subscription_checkout_started: "tenant", // web
  subscription_downgrade_applied: "tenant", // web
  subscription_downgrade_scheduled: "tenant", // web
  subscription_email_failed: "tenant", // web
  subscription_expired: "tenant", // web
  subscription_paid: "tenant", // web
  subscription_payment_duplicate: "tenant", // web
  subscription_payment_failed: "tenant", // web
  subscription_payment_rejected: "tenant", // web
  subscription_resumed: "tenant", // web
  subscription_schedule_cleared: "tenant", // web
  summary_failed: "tenant", // web
  summary_generated: "tenant", // web
  tenant_deleted: "tenant", // web
  tenant_fallback_used: "tenant", // web
  tenant_not_found: "tenant", // web
  tenant_sync_errors: "tenant", // web
  tenant_sync_failed: "tenant", // web
  tenant_synced: "tenant", // web
  test_session_recorded: "tenant", // web
  tools_updated: "tenant", // web
  trial_exhausted_block: "tenant", // web
  trial_number_release_failed: "tenant", // web
  trial_number_released: "tenant", // web
  trial_override_granted: "tenant", // web
  trial_paused: "tenant", // web
  trial_paused_email_failed: "tenant", // web
  trial_paused_email_sent: "tenant", // web
  trial_reused: "tenant", // web
  trial_warning_failed: "tenant", // web
  trial_warning_sent: "tenant", // web
  turn_metrics_mismatch: "tenant", // web
  twilio_number_release_failed: "admin", // web; NEW admin: names the supplier (Twilio)
  twilio_number_released: "admin", // web; NEW admin: names the supplier (Twilio)
  twilio_signature_invalid: "admin", // web; NEW admin: names the supplier (Twilio webhook signature)
  twilio_signature_valid: "admin", // web; NEW admin: names the supplier (Twilio webhook signature)
  unknown_dialed_number: "tenant", // web
  usage_warning_failed: "tenant", // web
  usage_warning_sent: "tenant", // web
  verification_code_capped: "tenant", // web
  verification_code_failed: "tenant", // web
  verification_code_no_key: "tenant", // web
  verification_email_failed: "tenant", // web
  verification_email_sent: "tenant", // web
  verification_resend_ceiling: "tenant", // web
  verification_resend_limiter_failed: "tenant", // web
  verification_resent: "tenant", // web
  verify_failed: "tenant", // web
  verify_limiter_failed: "tenant", // web
  verify_success: "tenant", // web
  voice_contract_fallback: "admin", // web
  voice_contract_precedence_failed: "admin", // web
  voice_contract_unknown_model: "admin", // web
  voice_test_global_cap: "tenant", // web
  voice_test_rate_limit_failed: "tenant", // web
  webhook_agent_turn_failed: "tenant", // worker
  website_scan_agent_failed: "admin", // web; NEW admin: #611 scan-hints: an extraction agent's internal detail
  website_scan_failed: "admin", // web; NEW admin: #611 scan-hints: the scan's internal detail
  website_scanned: "tenant", // web
  welcome_email_crashed: "tenant", // web
  welcome_email_failed: "tenant", // web
  welcome_email_sent: "tenant", // web
  whatsapp_failed_client: "tenant", // web
  whatsapp_failed_owner: "tenant", // web
  whatsapp_sent_client: "tenant", // web
  whatsapp_sent_owner: "tenant", // web
  whatsapp_skipped_client: "tenant", // web
  whatsapp_skipped_owner_dedup: "tenant", // web
  whatsapp_undelivered_client: "tenant", // web family
  whatsapp_undelivered_owner: "tenant", // web family
  worker_event_unclassified: "admin", // web; NEW admin: intake wrapper for a worker name the table does not know (original name in metadata.originalEvent)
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
  if (eventClass(posted.event, classes) !== undefined && posted.event !== WORKER_EVENT_UNCLASSIFIED) return { event: posted.event, metadata: posted.metadata };
  return { event: WORKER_EVENT_UNCLASSIFIED, metadata: { ...(posted.metadata ?? {}), originalEvent: posted.event } };
}
