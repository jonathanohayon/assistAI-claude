// THE list of every API route that writes (exports POST / PUT / PATCH /
// DELETE), in exactly one of two tables:
//   GATED        behind the verified gate (lib/api/verified-gate.ts): an
//                unverified session gets 403 { error: "email_unverified" }
//                before anything is read or written;
//   ALLOW_LISTED not behind it, each with the reason.
// scripts/tests/verified-gate-routes.test.ts walks app/api, imports every
// route and FAILS when a write route is in neither table (or in both, or a
// table names a route or method that does not exist); then it drives every
// GATED route with an unverified and a verified session. The PR body's
// tables are printed from this module (scripts/print-write-route-table.ts),
// so the two never drift.
//
// Paths are the URL paths (/api/...), [param] segments kept as in app/api.

export type WriteMethod = "POST" | "PUT" | "PATCH" | "DELETE";

/** The shared gate the route reaches the check through. */
export type VerifiedGate =
  | "resolveTargetUserId" // lib/api/auth-guards.ts (also inside connectorsWriteGate / connectorNumbersGate and the email-test / recap-code deps)
  | "requireSession" // lib/api/auth-guards.ts
  | "verifiedWriteGate" // lib/api/auth-guards.ts, routes with their own session read
  | "requireAgentCaller"; // lib/google.ts, the session path (the worker's secret path is unchanged)

export interface GatedRoute {
  path: string;
  methods: WriteMethod[];
  gate: VerifiedGate;
  /** What the route creates, buys or writes. */
  writes: string;
}

export interface AllowListedRoute {
  path: string;
  methods: WriteMethod[];
  /** Why the verified gate does not apply. */
  reason: string;
}

export const GATED: readonly GatedRoute[] = [
  // ── Onboarding ──
  { path: "/api/onboarding/provision", methods: ["POST"], gate: "verifiedWriteGate", writes: "buys the account's phone number (Twilio) and its LiveKit route" },
  { path: "/api/onboarding/profile", methods: ["POST"], gate: "verifiedWriteGate", writes: "saves the onboarding profile (business name, language)" },
  { path: "/api/google/select-calendar", methods: ["POST"], gate: "verifiedWriteGate", writes: "saves the Google calendar the agent books into" },
  // ── Connectors ──
  { path: "/api/dashboard/connectors", methods: ["POST"], gate: "resolveTargetUserId", writes: "creates a connector (an outside agent + its number)" },
  { path: "/api/dashboard/connectors/[id]", methods: ["PATCH", "DELETE"], gate: "resolveTargetUserId", writes: "edits / deletes a connector" },
  { path: "/api/dashboard/connectors/[id]/test", methods: ["POST"], gate: "resolveTargetUserId", writes: "calls the connector's agent (a test request)" },
  { path: "/api/dashboard/connectors/numbers/claim", methods: ["POST"], gate: "resolveTargetUserId", writes: "buys a number for a connector" },
  // ── Payments, plans, products ──
  { path: "/api/dashboard/hyp/create-payment", methods: ["POST"], gate: "requireSession", writes: "starts a payment (HYP checkout)" },
  { path: "/api/dashboard/orders", methods: ["POST"], gate: "resolveTargetUserId", writes: "orders a product (payment)" },
  { path: "/api/dashboard/products/trial", methods: ["POST"], gate: "resolveTargetUserId", writes: "starts a product trial" },
  { path: "/api/dashboard/products/notify", methods: ["POST"], gate: "resolveTargetUserId", writes: "registers a product notification request" },
  { path: "/api/dashboard/subscription/cancel", methods: ["POST"], gate: "requireSession", writes: "cancels the subscription" },
  { path: "/api/dashboard/subscription/resume", methods: ["POST"], gate: "requireSession", writes: "resumes the subscription" },
  { path: "/api/dashboard/subscription/schedule-change", methods: ["POST"], gate: "requireSession", writes: "schedules a plan change" },
  // ── Outbound: campaigns and agents ──
  { path: "/api/dashboard/campaigns", methods: ["POST"], gate: "resolveTargetUserId", writes: "creates a campaign" },
  { path: "/api/dashboard/campaigns/[id]", methods: ["PATCH", "DELETE"], gate: "resolveTargetUserId", writes: "edits / deletes a campaign" },
  { path: "/api/dashboard/campaigns/[id]/contacts", methods: ["POST"], gate: "resolveTargetUserId", writes: "adds contacts to a campaign" },
  { path: "/api/dashboard/campaigns/[id]/import", methods: ["POST"], gate: "resolveTargetUserId", writes: "imports a contact file into a campaign" },
  { path: "/api/dashboard/campaigns/[id]/status", methods: ["POST"], gate: "resolveTargetUserId", writes: "launches / pauses a campaign (outbound calls)" },
  { path: "/api/dashboard/campaigns/[id]/test-call", methods: ["POST"], gate: "resolveTargetUserId", writes: "places a test call (billed)" },
  { path: "/api/dashboard/campaigns/learn", methods: ["POST"], gate: "resolveTargetUserId", writes: "reads websites with the model to draft a campaign (billed)" },
  { path: "/api/dashboard/outbound-agents", methods: ["POST"], gate: "resolveTargetUserId", writes: "creates an outbound agent" },
  { path: "/api/dashboard/outbound-agents/[id]", methods: ["PATCH", "DELETE"], gate: "resolveTargetUserId", writes: "edits / deletes an outbound agent" },
  // ── Agent configuration, tools, knowledge ──
  { path: "/api/dashboard/config", methods: ["PUT"], gate: "requireSession", writes: "saves the agent configuration" },
  { path: "/api/dashboard/agent-brain", methods: ["PUT"], gate: "verifiedWriteGate", writes: "saves the agent-brain webhook (url, secret)" },
  { path: "/api/dashboard/agent-url", methods: ["POST", "DELETE"], gate: "verifiedWriteGate", writes: "creates / revokes the public agent URL token" },
  { path: "/api/dashboard/api-key", methods: ["POST", "DELETE"], gate: "verifiedWriteGate", writes: "creates / revokes the account's API key" },
  { path: "/api/dashboard/tools", methods: ["PUT"], gate: "resolveTargetUserId", writes: "saves the agent's tools (client agent, secret)" },
  { path: "/api/dashboard/tools/client-agent/test", methods: ["POST"], gate: "resolveTargetUserId", writes: "calls the client's agent (a test request)" },
  { path: "/api/dashboard/company-sheet", methods: ["PUT"], gate: "resolveTargetUserId", writes: "saves the company sheet (business knowledge)" },
  { path: "/api/dashboard/scan-website", methods: ["POST"], gate: "resolveTargetUserId", writes: "reads a website with the model (billed)" },
  { path: "/api/dashboard/tile-toggles", methods: ["POST"], gate: "resolveTargetUserId", writes: "saves dashboard tile switches" },
  // ── Account ──
  { path: "/api/dashboard/account", methods: ["PUT"], gate: "resolveTargetUserId", writes: "saves account settings" },
  { path: "/api/account/time-zone", methods: ["PATCH"], gate: "requireSession", writes: "saves the vox / reception account's time zone (users.time_zone)" },
  { path: "/api/dashboard/set-password", methods: ["POST"], gate: "requireSession", writes: "sets the account password" },
  { path: "/api/dashboard/delete-account", methods: ["POST"], gate: "requireSession", writes: "deletes the account (an unverified row is reused by a new sign-up; an account can't be deleted before verification, by design)" },
  { path: "/api/dashboard/sync-now", methods: ["POST"], gate: "requireSession", writes: "re-syncs the account's agent to the worker" },
  // ── Calendar, contacts, sheets ──
  { path: "/api/dashboard/calendar", methods: ["PUT", "DELETE"], gate: "resolveTargetUserId", writes: "edits / deletes a calendar event" },
  { path: "/api/dashboard/contacts", methods: ["PUT", "DELETE"], gate: "resolveTargetUserId", writes: "edits / deletes a contact row" },
  { path: "/api/dashboard/sheets", methods: ["POST"], gate: "resolveTargetUserId", writes: "creates the account's Google sheet" },
  { path: "/api/calendar/book", methods: ["POST"], gate: "requireAgentCaller", writes: "books an appointment (session caller)" },
  { path: "/api/calendar/reschedule", methods: ["POST"], gate: "requireAgentCaller", writes: "moves an appointment (session caller)" },
  { path: "/api/calendar/cancel", methods: ["POST"], gate: "requireAgentCaller", writes: "cancels an appointment (session caller)" },
  { path: "/api/calendar/availability", methods: ["POST"], gate: "requireAgentCaller", writes: "reads free slots for the agent tool (session caller; same gate as the writes)" },
  { path: "/api/calendar/find", methods: ["POST"], gate: "requireAgentCaller", writes: "finds a caller's appointments for the agent tool (session caller; same gate as the writes)" },
  { path: "/api/sheets/contact", methods: ["POST"], gate: "requireAgentCaller", writes: "writes a contact row (session caller)" },
  // ── Calls and messages sent on the account's behalf ──
  { path: "/api/dashboard/call-me", methods: ["POST"], gate: "resolveTargetUserId", writes: "places a call to the owner (billed)" },
  { path: "/api/dashboard/forwarding-test", methods: ["POST", "DELETE"], gate: "resolveTargetUserId", writes: "places / ends a forwarding test call (billed)" },
  { path: "/api/live-test/token", methods: ["POST"], gate: "verifiedWriteGate", writes: "signs a live test call token (billed call)" },
  { path: "/api/livekit/web-token", methods: ["POST"], gate: "verifiedWriteGate", writes: "the deprecated alias of /api/live-test/token" },
  { path: "/api/vox/connectors/[id]/voice", methods: ["PATCH"], gate: "verifiedWriteGate", writes: "saves an agent's voice (vox « Voix et style »)" },
  { path: "/api/vox/connectors/[id]/save", methods: ["PATCH"], gate: "resolveTargetUserId", writes: "saves a vox agent and its voice in one transaction" },
  { path: "/api/vox/mic-session", methods: ["POST"], gate: "verifiedWriteGate", writes: "signs a vox microphone test token (billed minutes)" },
  { path: "/api/dashboard/notifications/email", methods: ["PUT"], gate: "requireSession", writes: "saves the recap e-mail settings" },
  { path: "/api/dashboard/notifications/email/code", methods: ["POST"], gate: "resolveTargetUserId", writes: "sends a confirmation code e-mail" },
  { path: "/api/dashboard/notifications/email/confirm", methods: ["POST"], gate: "resolveTargetUserId", writes: "confirms the recap address" },
  { path: "/api/dashboard/notifications/email-test", methods: ["POST"], gate: "resolveTargetUserId", writes: "sends a test e-mail" },
  { path: "/api/dashboard/notifications/whatsapp-test", methods: ["POST"], gate: "resolveTargetUserId", writes: "sends a test WhatsApp message" },
];

const ADMIN_ROLE = "admin role (requireAdmin): an admin account, never a sign-up; no tenant session reaches it";
const INTERNAL = "machine to machine (x-internal-secret): the worker / internal scripts, no user session";

export const ALLOW_LISTED: readonly AllowListedRoute[] = [
  // ── Sign-in, sign-up, verification: must work for an unverified account ──
  { path: "/api/auth/verify-code", methods: ["POST"], reason: "public, no session: the verification flow itself (the e-mailed code → a one-time setup); gating it would lock the account out" },
  { path: "/api/auth/resend-code", methods: ["POST"], reason: "public, no session: the verification flow itself (a fresh code, ≤ 5 a day per address, rate-limited per IP)" },
  { path: "/api/auth/set-password", methods: ["POST"], reason: "public, no session: the verification flow's last step, consumed by a one-time setup token (single use, account + site, 10 min), not a session" },
  { path: "/api/auth/password-reset/request", methods: ["POST"], reason: "public, no session: sends a reset link to an address" },
  { path: "/api/auth/password-reset/confirm", methods: ["POST"], reason: "public, no session: the reset token is the credential" },
  { path: "/api/admin/auth/[...nextauth]", methods: ["POST"], reason: "Auth.js sign-in / sign-out / session handlers" },
  // ── Internal call-centres API: server to server (x-cc-secret, lib/call-centres-api/gate.ts), no browser session ──
  { path: "/api/internal/call-centres/v1/auth/sign-in", methods: ["POST"], reason: "server to server (x-cc-secret): the sign-in itself; an unverified account is refused like a wrong password" },
  { path: "/api/internal/call-centres/v1/auth/renew", methods: ["POST"], reason: "server to server (x-cc-secret) + its own signed session, whose account is checked verified on every call" },
  { path: "/api/internal/call-centres/v1/auth/sign-out", methods: ["POST"], reason: "server to server (x-cc-secret): ends its own signed session; must work whatever became of the account" },
  { path: "/api/internal/call-centres/v1/auth/sign-up", methods: ["POST"], reason: "server to server (x-cc-secret): the sign-up itself, the same answer for every address" },
  { path: "/api/internal/call-centres/v1/auth/resend-code", methods: ["POST"], reason: "server to server (x-cc-secret): sends a sign-up code again, to an unverified account by definition" },
  { path: "/api/internal/call-centres/v1/auth/verify-code", methods: ["POST"], reason: "server to server (x-cc-secret): the e-mailed code is the credential, of an unverified account by definition" },
  { path: "/api/internal/call-centres/v1/auth/set-password", methods: ["POST"], reason: "server to server (x-cc-secret): the one-time setup is the credential; it is what verifies the account" },
  { path: "/api/internal/call-centres/v1/auth/forgot-password", methods: ["POST"], reason: "server to server (x-cc-secret): sends a reset link to an address, the same answer for every one" },
  { path: "/api/internal/call-centres/v1/auth/reset-password", methods: ["POST"], reason: "server to server (x-cc-secret): the reset token is the credential" },
  { path: "/api/internal/call-centres/v1/agent", methods: ["POST"], reason: "server to server (x-cc-secret) + its own signed session, whose account is checked verified on every call" },
  { path: "/api/internal/call-centres/v1/campaigns", methods: ["POST"], reason: "server to server (x-cc-secret) + its own signed session, whose account is checked verified on every call" },
  { path: "/api/internal/call-centres/v1/campaigns/[id]", methods: ["POST"], reason: "server to server (x-cc-secret) + its own signed session, whose account is checked verified on every call" },
  { path: "/api/internal/call-centres/v1/campaigns/[id]/state", methods: ["POST"], reason: "server to server (x-cc-secret) + its own signed session, whose account is checked verified on every call" },
  // ── Admin (role-gated) ──
  { path: "/api/admin/campaign-framings", methods: ["PUT"], reason: ADMIN_ROLE },
  { path: "/api/admin/configs/[userId]", methods: ["PUT"], reason: ADMIN_ROLE },
  { path: "/api/admin/cost-rates", methods: ["PUT"], reason: ADMIN_ROLE },
  { path: "/api/admin/demo-agent/ask", methods: ["POST"], reason: ADMIN_ROLE },
  { path: "/api/admin/demo-agent/back", methods: ["POST"], reason: ADMIN_ROLE },
  { path: "/api/admin/demo-agent/original", methods: ["POST"], reason: ADMIN_ROLE },
  { path: "/api/admin/demo-agent/draft", methods: ["PUT"], reason: ADMIN_ROLE },
  { path: "/api/admin/demo-agent/prepare", methods: ["POST"], reason: ADMIN_ROLE },
  { path: "/api/admin/demo-agent/publish", methods: ["POST"], reason: ADMIN_ROLE },
  { path: "/api/admin/demo-user", methods: ["POST"], reason: ADMIN_ROLE },
  { path: "/api/admin/engine-languages", methods: ["PUT"], reason: ADMIN_ROLE },
  { path: "/api/admin/numbers", methods: ["POST", "DELETE"], reason: ADMIN_ROLE },
  { path: "/api/admin/product-catalogue", methods: ["PUT"], reason: ADMIN_ROLE },
  { path: "/api/admin/settings", methods: ["PUT"], reason: ADMIN_ROLE },
  { path: "/api/admin/users/[userId]", methods: ["PATCH", "DELETE"], reason: ADMIN_ROLE },
  { path: "/api/admin/users/[userId]/connectors/[id]/voice", methods: ["PATCH"], reason: ADMIN_ROLE },
  { path: "/api/admin/users/[userId]/engine", methods: ["PUT"], reason: ADMIN_ROLE },
  { path: "/api/admin/users/[userId]/fresh-trial", methods: ["POST"], reason: ADMIN_ROLE },
  { path: "/api/admin/users/[userId]/reset-company-sheet", methods: ["POST"], reason: ADMIN_ROLE },
  { path: "/api/admin/users/[userId]/reset-company-sheet/undo", methods: ["POST"], reason: ADMIN_ROLE },
  { path: "/api/admin/users/[userId]/reset-persona", methods: ["POST"], reason: ADMIN_ROLE },
  { path: "/api/admin/users/[userId]/reset-persona/undo", methods: ["POST"], reason: ADMIN_ROLE },
  { path: "/api/admin/voice-samples/generate", methods: ["POST"], reason: ADMIN_ROLE },
  { path: "/api/admin/voice-style-opened", methods: ["PUT"], reason: ADMIN_ROLE },
  // ── Internal secret (worker, crons, ops scripts) ──
  { path: "/api/admin/internal-apply-default-prompt", methods: ["POST"], reason: INTERNAL },
  { path: "/api/admin/internal-restore-admin-google", methods: ["POST"], reason: INTERNAL },
  { path: "/api/admin/internal-set-persona", methods: ["POST"], reason: INTERNAL },
  { path: "/api/admin/internal-set-subscription", methods: ["POST"], reason: INTERNAL },
  { path: "/api/admin/internal-set-whatsapp", methods: ["POST"], reason: INTERNAL },
  { path: "/api/agent/campaign-progress", methods: ["POST"], reason: INTERNAL },
  { path: "/api/agent/campaign-result", methods: ["POST"], reason: INTERNAL },
  { path: "/api/agent/heartbeat", methods: ["POST"], reason: INTERNAL },
  { path: "/api/agent/usage", methods: ["POST"], reason: INTERNAL },
  { path: "/api/calendar/list-dates", methods: ["POST"], reason: INTERNAL },
  { path: "/api/calls/end", methods: ["POST"], reason: INTERNAL },
  { path: "/api/events", methods: ["POST"], reason: INTERNAL },
  { path: "/api/orders/record", methods: ["POST"], reason: INTERNAL },
  { path: "/api/sheets/call-log", methods: ["POST"], reason: INTERNAL },
  { path: "/api/whatsapp/notify", methods: ["POST"], reason: INTERNAL },
  // ── Webhooks and public endpoints (no account session) ──
  { path: "/api/twilio/voice-bridge", methods: ["POST"], reason: "Twilio webhook (signed request), no user session" },
  { path: "/api/v1/agent/[token]", methods: ["POST"], reason: "public agent webhook for outside voice clients: the token in the URL is the credential, rate-limited" },
  { path: "/api/public/sample-agent", methods: ["POST"], reason: "the vox sample agent: a scripted fictional business or the admin's published demo text (model requests under a daily ceiling), no account read or written, nothing of the question stored, rate-limited per IP (per connector for the verified worker)" },
  { path: "/api/demo/tools/[tool]", methods: ["POST"], reason: "the public home demo's canned tools: no account read or written, rate-limited" },
  { path: "/api/public/agent-test", methods: ["POST"], reason: "public agent test form, no session, rate-limited" },
  { path: "/api/public/voice-try", methods: ["POST"], reason: "the vox home's real-voice try: no session, vox relay + Origin only, per-visitor / active / global caps (fail closed); mints a token for the one try account, nothing from the browser but the page language" },
  { path: "/api/public/voice-try/start", methods: ["POST"], reason: "the voice try's second step: no session, the same vox relay + Origin gates; reads only the signed permit of the first step and sends the agent to that room" },
  { path: "/api/session", methods: ["POST"], reason: "the home demo's session: an unverified signed-in account is served exactly as an anonymous visitor (the demo agent only, per-IP limit); proven in the test" },
];
