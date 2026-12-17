// Event CLASS guard (W1). The tenant read of events is a deny-list, so a new
// event name is tenant-visible by default (3 leaks so far). This suite makes
// every name a decision:
//   1. a source scan of every event the web logs (logEvent / fx.logEvent /
//      deps.log / insert(events)) in app/ + lib/: every literal or constant
//      name is in lib/event-classes.ts; a dynamic name goes through
//      familyEvent() (names enumerated in the table) or is a reviewed
//      pass-through below; anything else FAILS (mutants prove it);
//   2. every worker name known today (worker origin/main, read-only grep of
//      remoteLog) is in the table;
//   3. lib/engine-visibility.ts ADMIN_ONLY_EVENTS is derived from the table
//      and still holds every name main hid;
//   4. intake: an unknown worker name is stored under the admin-only
//      worker_event_unclassified (original in metadata.originalEvent): the
//      admin sees it, the tenant never, and a later "tenant" classification
//      never exposes the old row (only new posts carry the real name).
// Run with:  npx tsx scripts/tests/event-classes.test.ts

import assert from "node:assert/strict";

import { ADMIN_ONLY_EVENTS, eventsForViewer, isAdminOnlyEvent } from "../../lib/engine-visibility";
import {
  ADMIN_EVENT_NAMES,
  EVENT_CLASSES,
  EVENT_FAMILIES,
  WORKER_EVENT_UNCLASSIFIED,
  eventClass,
  familyEvent,
  intakeEventName,
} from "../../lib/event-classes";
import { eventSites, stringConstants, type EventSite } from "./helpers/event-name-scan";
import { assertScanRead, scanSources } from "./helpers/source-scan";

// Reviewed dynamic sites: each one is a pass-through whose names are bounded elsewhere.
const REVIEWED_DYNAMIC: Array<{ file: string; expr: string; why: string }> = [
  { file: "lib/logger.ts", expr: "ev.event", why: "the sink itself: logEvent's own insert" },
  { file: "app/api/events/route.ts", expr: "stored.event", why: "worker intake: intakeEventName() maps an unknown name to worker_event_unclassified" },
  { file: "app/api/debug/latest-call/route.ts", expr: "e.event", why: "a READ (a response object built from stored rows), not a write" },
  { file: "lib/db/schema.ts", expr: 'text("event").notNull()', why: "the column definition, not a write" },
  { file: "lib/voice/fallback-event.ts", expr: "r.event ?? VOICE_CONTRACT_FALLBACK_EVENT", why: "the dedup store: its callers pass a constant (voice_contract_*; scanned as constants)" },
  { file: "lib/connectors/numbers.ts", expr: "event (shorthand)", why: "cleanupLog(c, <name>, …): every call passes a literal, checked below" },
  { file: "lib/voice/unknown-model-event.ts", expr: "e.event", why: "recordDailyAdminEvent pass-through: its callers pass constants (scanned)" },
  { file: "lib/engine-visibility.ts", expr: "r.event", why: "a READ (the console rule re-checks a stored row), not a write" },
  { file: "app/api/dashboard/campaigns/[id]/live/route.ts", expr: "events.event", why: "a READ (a select of the events column), not a write" },
  { file: "app/api/dashboard/campaigns/[id]/live/route.ts", expr: "e.event", why: "a READ (a response built from stored rows), not a write" },
];

type Problem = string;
/** The guard: what a set of sites leaves unclassified. Used on the real tree AND on mutants. */
function problems(file: string, sites: EventSite[], consts: Map<string, string>, classes = EVENT_CLASSES): Problem[] {
  const out: Problem[] = [];
  for (const s of sites) {
    if (s.kind === "literal") {
      for (const n of s.names) if (eventClass(n, classes) === undefined) out.push(`${file}:${s.line} unclassified "${n}"`);
    } else if (s.kind === "constant") {
      const v = consts.get(s.constants[0]);
      if (!v) out.push(`${file}:${s.line} constant ${s.constants[0]} not resolved to a string`);
      else if (eventClass(v, classes) === undefined) out.push(`${file}:${s.line} unclassified "${v}" (${s.constants[0]})`);
    } else if (s.kind === "dynamic") {
      if (!REVIEWED_DYNAMIC.some((r) => r.file === file && r.expr === s.expr)) out.push(`${file}:${s.line} dynamic name ${s.expr} (use familyEvent())`);
    }
  }
  return out;
}

// ── 1. The source scan ──────────────────────────────────────────────────
const scan = scanSources(["app", "lib"], { ext: /\.(ts|tsx)$/ });
assertScanRead(scan, "event class scan", {
  minFiles: 400,
  sentinels: ["lib/logger.ts", "app/api/events/route.ts", "app/api/onboarding/provision/route.ts"],
});
const consts = new Map<string, string>();
for (const t of scan.text.values()) for (const [k, v] of stringConstants(t)) consts.set(k, v);
const found: Problem[] = [];
const seenDynamic = new Set<string>();
let literalSites = 0;
for (const f of scan.files) {
  const sites = eventSites(scan.text.get(f) ?? "");
  literalSites += sites.filter((s) => s.kind !== "dynamic").length;
  for (const s of sites) if (s.kind === "dynamic") seenDynamic.add(`${f}|${s.expr}`);
  found.push(...problems(f, sites, consts));
}
assert.deepEqual(found, [], `every logged event name must be classified in lib/event-classes.ts:\n${found.join("\n")}`);
assert.ok(literalSites >= 230, `the scan saw the call sites (${literalSites})`);
// No stale review entry.
for (const r of REVIEWED_DYNAMIC) assert.ok(seenDynamic.has(`${r.file}|${r.expr}`), `stale reviewed dynamic site: ${r.file} ${r.expr}`);
// cleanupLog's literal names.
{
  const src = scan.text.get("lib/connectors/numbers.ts") ?? "";
  const calls = [...src.matchAll(/cleanupLog\(\s*c\s*,\s*([^,]+),/g)].map((m) => m[1].trim());
  assert.ok(calls.length >= 5, "cleanupLog calls seen");
  for (const a of calls) {
    assert.match(a, /^"[a-z0-9_]+"$/, `cleanupLog passes a literal name (${a})`);
    assert.equal(eventClass(a.slice(1, -1)) !== undefined, true, `cleanupLog name classified: ${a}`);
  }
}
// The two former template names now go through familyEvent().
// (moved from app/api/calls/end/route.ts to lib/whatsapp-delivery-check.ts)
assert.match(scan.text.get("lib/whatsapp-delivery-check.ts") ?? "", /event: familyEvent\("whatsapp_undelivered", recipient\)/);
assert.match(scan.text.get("app/api/dashboard/campaigns/[id]/status/route.ts") ?? "", /event: familyEvent\("campaign", action\)/);
for (const [fam, members] of Object.entries(EVENT_FAMILIES)) for (const m of members) assert.ok(eventClass(`${fam}_${m}`), `family name ${fam}_${m} is in the table`);
assert.equal(familyEvent("campaign", "pause"), "campaign_pause");
console.log(`ok: 1. ${scan.files.length} files, ${literalSites} event sites, every name classified (${Object.keys(EVENT_CLASSES).length} names, ${ADMIN_EVENT_NAMES.length} admin)`);

// Mutants: the guard goes red.
{
  const m1 = 'await logEvent({ source: "web", event: "brand_new_unclassified_event", message: "x", userId });';
  assert.deepEqual(problems("mutant.ts", eventSites(m1), consts), ['mutant.ts:1 unclassified "brand_new_unclassified_event"'], "a new literal name → red");
  const m2 = "await logEvent({ source: \"whatsapp\", event: `whatsapp_failed_${who}`, message: \"x\" });";
  assert.equal(problems("mutant.ts", eventSites(m2), consts).length, 1, "a template name bypassing familyEvent → red");
  const m3 = 'await deps.log({ source: "auth", level: "warn", event: ok ? "known_never_a" : "login_success", message: "x" });';
  assert.deepEqual(problems("mutant.ts", eventSites(m3), consts), ['mutant.ts:1 unclassified "known_never_a"'], "a ternary branch → each name checked");
  const m4 = "await tx.insert(events).values({ level: \"info\", source: \"web\", event: SOME_NEW_EVENT, message: \"x\" });";
  assert.equal(problems("mutant.ts", eventSites(m4), new Map([["SOME_NEW_EVENT", "some_new_event"]])).length, 1, "a constant naming an unclassified event → red");
  const m5 = "const name = pick(); await logEvent({ source: \"web\", event: name, message: \"x\" });";
  assert.equal(problems("mutant.ts", eventSites(m5), consts).length, 1, "a variable name → red");
  const ok = 'await logEvent({ source: "web", event: familyEvent("campaign", action), message: "x" });';
  assert.deepEqual(problems("ok.ts", eventSites(ok), consts), [], "familyEvent passes");
  console.log("ok: 1b. mutants: unclassified literal / template / ternary / constant / variable → red; familyEvent → green");
}

// ── 1c. Direct inserts into events go through the PII scrub ──────────
{
  /** Every `.insert(events).values(` whose argument does not start with scrubbedEventRow(. */
  const unscrubbed = (src: string) =>
    [...src.matchAll(/\.insert\(\s*events\s*\)\s*\.values\(\s*([\s\S]{0,40})/g)]
      .filter((m) => !/^scrubbedEventRow\(/.test(m[1]))
      .map((m) => src.slice(0, m.index).split("\n").length);
  // Reviewed: the sink itself, and a module that applies eventForStorage just above its insert.
  const REVIEWED_DIRECT: Record<string, string> = {
    "lib/logger.ts": "logEvent's own insert: `stored = eventForStorage(ev)` right above",
    "lib/voice/style-opened.ts": "`stored = eventForStorage({ … })` right above, in the same transaction",
  };
  const direct: string[] = [];
  let scrubbedSites = 0;
  for (const f of scan.files) {
    const src = scan.text.get(f) ?? "";
    scrubbedSites += [...src.matchAll(/\.insert\(\s*events\s*\)\s*\.values\(\s*scrubbedEventRow\(/g)].length;
    for (const line of unscrubbed(src)) if (!REVIEWED_DIRECT[f]) direct.push(`${f}:${line}`);
  }
  assert.deepEqual(direct, [], "a direct insert(events) must go through scrubbedEventRow (lib/event-pii.ts) or logEvent");
  for (const f of Object.keys(REVIEWED_DIRECT)) assert.equal(unscrubbed(scan.text.get(f) ?? "").length, 1, `${f}: its one reviewed insert`);
  for (const f of Object.keys(REVIEWED_DIRECT)) assert.match(scan.text.get(f) ?? "", /eventForStorage\(/, `${f}: applies the scrub`);
  assert.equal(scrubbedSites, 7, "the 7 routed inserts: trial-override, number-claims, fallback-event, provision-tenant ×2, signup-setup ×2 (trial_reused / trial_deferred)");
  // Mutant: a new direct insert → red.
  assert.equal(unscrubbed('await tx.insert(events).values({ level: "info", source: "web", event: "x", message: "m" });').length, 1);
  assert.equal(unscrubbed("await tx.insert(events).values(scrubbedEventRow({ message: 'm' }));").length, 0);
  console.log("ok: 1c. direct inserts into events: 5 through scrubbedEventRow, 2 reviewed (logger, style-opened); a new one → red");
}

// ── 2. Worker names (worker origin/main eb36f05, read-only `git grep remoteLog(`) ──
const WORKER_NAMES = [
  "connect_phases", "call_started", "call_refused", "client_agent_overrides_legacy_webhook", "config_loaded",
  "realtime_session_shutdown", "realtime_zombie_detected", "realtime_fatal_error", "realtime_server_warning",
  "realtime_server_error", "provider_key_missing", "provider_language_warning", "realtime_provider",
  "webhook_agent_turn_failed", "auto_hangup", "gemini_silent_gen", "call_transfer", "greeting_prerender_failed",
  "owner_channel", "business_tools_registered", "chatctx_snapshot", "session_start_failed", "call_metrics",
  "call_ended", "config_fallback_used", "failover_openai_model_fallback", "realtime_provider_fallback",
  "realtime_provider_fallback_failed", "realtime_provider_refused", "provider_refusal_message_played",
  "infra_region_probe", "agent_webhook_unsafe_url", "client_agent_unsafe_url", "provider_probe_unreachable",
  "provider_probe_recovered", "sip_room_unsuffixed",
];
for (const n of WORKER_NAMES) assert.ok(eventClass(n), `worker name ${n} is classified`);
for (const n of ["failover_openai_model_fallback", "provider_probe_unreachable", "provider_probe_recovered"]) assert.equal(eventClass(n), "admin", `${n}: admin (names the supplier)`);
console.log(`ok: 2. ${WORKER_NAMES.length} worker names classified`);

// ── 3. ADMIN_ONLY_EVENTS is derived, and keeps every name main hid ──────
{
  const MAIN_ADMIN_ONLY = [
    "realtime_provider", "realtime_provider_refused", "realtime_provider_fallback", "realtime_provider_fallback_failed",
    "provider_refusal_message_played", "provider_key_missing", "provider_language_warning", "config_loaded", "openai_usage",
    "realtime_fatal_error", "realtime_server_warning", "realtime_server_error", "realtime_zombie_detected",
    "realtime_session_shutdown", "gemini_silent_gen", "infra_region_probe",
  ];
  for (const n of MAIN_ADMIN_ONLY) assert.ok(ADMIN_ONLY_EVENTS.has(n), `${n} still admin-only`);
  assert.deepEqual([...ADMIN_ONLY_EVENTS].sort(), [...ADMIN_EVENT_NAMES].sort(), "derived from the table, nothing else");
  for (const n of ["safe_error_detail", "website_scan_failed", "website_scan_agent_failed", WORKER_EVENT_UNCLASSIFIED]) assert.equal(eventClass(n), "admin", `${n}: admin`);
  for (const n of ADMIN_EVENT_NAMES) assert.ok(isAdminOnlyEvent(n));
  console.log("ok: 3. ADMIN_ONLY_EVENTS derived from the table; main's admin-only names kept; #611 names admin");
}

// ── 3b. The admin_* audit events are admin (PM): a tenant read of each returns nothing ──
{
  const ADMIN_AUDIT = ["admin_alert_sent", "admin_config_updated", "admin_cost_rates_updated", "admin_demo_user_set", "admin_engine_languages_updated", "admin_settings_updated", "admin_subscription_set"];
  assert.deepEqual(Object.keys(EVENT_CLASSES).filter((n) => n.startsWith("admin_")).sort(), ADMIN_AUDIT, "exactly the 7 admin_* names");
  const ME = "22222222-2222-4222-8222-222222222222";
  for (const n of ADMIN_AUDIT) {
    assert.equal(eventClass(n), "admin", `${n}: admin`);
    const row = { id: n, level: "info", event: n, message: "m", metadata: { by: ME }, userId: ME };
    assert.deepEqual(eventsForViewer([row], false), [], `${n}: a tenant read of its own row returns nothing`);
    assert.deepEqual(eventsForViewer([row], true), [row], `${n}: the admin read returns it`);
  }
  // VP Q1: the supplier / platform names are admin.
  for (const n of ["failover_openai_model_fallback", "provider_probe_unreachable", "provider_probe_recovered", "livekit_trunk_remove_failed", "twilio_number_release_failed", "twilio_number_released", "twilio_signature_invalid", "twilio_signature_valid"]) {
    assert.equal(eventClass(n), "admin", `${n}: admin (VP Q1)`);
  }
  console.log("ok: 3b. admin_* audit events and the 8 supplier / platform names are admin");
}

// ── 4. Intake of an unknown worker name ─────────────────────────────────
{
  const U = "11111111-1111-4111-8111-111111111111";
  const posted = { event: "worker_brand_new_thing", metadata: { callId: "c1", detail: "OpenAI said no" } };
  const stored = intakeEventName(posted);
  assert.equal(stored.event, WORKER_EVENT_UNCLASSIFIED);
  assert.deepEqual(stored.metadata, { callId: "c1", detail: "OpenAI said no", originalEvent: "worker_brand_new_thing" });
  const oldRow = { id: "old", level: "info", event: stored.event, message: "m", metadata: stored.metadata, userId: U };
  assert.deepEqual(eventsForViewer([oldRow], false), [], "tenant: never");
  const adm = eventsForViewer([oldRow], true);
  assert.equal((adm[0].metadata as Record<string, unknown>).originalEvent, "worker_brand_new_thing", "admin: sees it, with the original name");
  // Known names are stored as posted.
  assert.deepEqual(intakeEventName({ event: "call_started", metadata: { a: 1 } }), { event: "call_started", metadata: { a: 1 } });
  // A worker cannot post the wrapper name to dodge the wrap.
  assert.equal(intakeEventName({ event: WORKER_EVENT_UNCLASSIFIED }).event, WORKER_EVENT_UNCLASSIFIED);
  // Later: the name is classified "tenant". New posts carry the real name and are
  // visible; the OLD row keeps the admin-only wrapper name (no read-time lookup).
  const reclassified = { ...EVENT_CLASSES, worker_brand_new_thing: "tenant" as const };
  const fresh = intakeEventName(posted, reclassified);
  assert.equal(fresh.event, "worker_brand_new_thing");
  const newRow = { id: "new", level: "info", event: fresh.event, message: "m", metadata: fresh.metadata, userId: U };
  assert.deepEqual(eventsForViewer([oldRow, newRow], false, { classes: reclassified }).map((r) => r.id), ["new"], "after reclassification: the old row stays hidden, the new one shows");
  // W2 allow-list: before that reclassification, the new name is unknown → hidden too.
  assert.deepEqual(eventsForViewer([oldRow, newRow], false).map((r) => r.id), [], "an unclassified name is never returned to a tenant");
  console.log("ok: 4. intake: unknown worker name → admin-only wrapper; reclassification never exposes old rows");
}
// ── 5. W2: the tenant read is an ALLOW-LIST (default-deny) ─────────────
{
  const U = "11111111-1111-4111-8111-111111111111";
  const row = (id: string, event: string) => ({ id, level: "info", event, message: `m ${id}`, metadata: { k: 1 }, userId: U });
  const tenantNames = Object.keys(EVENT_CLASSES).filter((n) => EVENT_CLASSES[n] === "tenant");
  const adminNames = Object.keys(EVENT_CLASSES).filter((n) => EVENT_CLASSES[n] === "admin" && n !== "provider_refusal_message_played");
  assert.ok(tenantNames.length >= 100 && adminNames.length >= 100, `both classes populated (${tenantNames.length} tenant, ${adminNames.length} admin)`);
  // Probe first: a tenant name planted on the tenant's row IS returned (the sensor sees a presence).
  for (const n of tenantNames) assert.equal(eventsForViewer([row("t", n)], false).length, 1, `${n}: a tenant name is returned`);
  // Every admin name, a prefix-family name, and names never seen: never returned; the admin keeps them.
  const hidden = [...adminNames, "voice_style_brand_new", "brand_new_web_event", "chatctx_snapshot_v2", "", "CALL_STARTED", "call_started ", "__proto__", "constructor", "toString"];
  for (const n of hidden) {
    assert.deepEqual(eventsForViewer([row("a", n)], false), [], `${JSON.stringify(n)}: never returned to a tenant`);
    assert.equal(eventsForViewer([row("a", n)], true).length, 1, `${JSON.stringify(n)}: the admin keeps it`);
  }
  // Mixed read: only the tenant names survive, in order.
  const mixed = [row("1", "book_success"), row("2", "brand_new_web_event"), row("3", "chatctx_snapshot"), row("4", "call_started"), row("5", "safe_error_detail")];
  assert.deepEqual(eventsForViewer(mixed, false).map((r) => r.id), ["1", "4"]);
  console.log(`ok: 5. allow-list: ${tenantNames.length} tenant names returned, ${hidden.length} admin / unknown names never`);
}
console.log("event-classes: ok");
