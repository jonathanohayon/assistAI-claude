// THE classification of every write route (exported POST / PUT / PATCH /
// DELETE) under app/api/dashboard/** and app/api/onboarding/**, for each
// sister site's accounts (users.site = vox, users.site = leads). proxy.ts does
// not route /api, so a session of any site can call any of these routes
// directly; this table says what each one does for a vox and a leads account:
//   allowed  the site's intended flow (or a site-neutral account action);
//   refused  not that site's route, refused with 404 by lib/api/site-guard.ts
//            (receptionOnlyRefusal, or siteOnlyRefusal with the sites the
//            route is for), called by the route before anything is read,
//            written, sent, dialled, crawled or rendered, and before any other
//            gate of the route (plan gate, Google token, switches);
//   pending  not decided yet (the question is in the PR that left it);
//            a later PR moves each one to "refused" or "allowed".
// scripts/tests/site-route-table.test.ts walks the route files and FAILS on a
// write route missing from this table (or a table row naming a route / method
// that does not exist), on a "refused" route that does not call the guard
// with exactly the sites the table leaves open (reception + every site not
// "refused"),
// and on any "pending" entry not in its pinned list: the pending lists may
// only SHRINK.
//
// Paths are the URL paths (/api/...), [param] segments kept as in app/api.

import type { WriteMethod } from "@/lib/api/write-route-table";

export type SiteRouteStatus = "allowed" | "refused" | "pending";

export interface SiteRoute {
  path: string;
  method: WriteMethod;
  vox: SiteRouteStatus;
  leads: SiteRouteStatus;
}

const r = (path: string, method: WriteMethod, vox: SiteRouteStatus, leads: SiteRouteStatus): SiteRoute => ({ path, method, vox, leads });

export const SITE_ROUTES: readonly SiteRoute[] = [
  // ── Reception-only, refused for vox AND leads (money / third party) ──
  r("/api/dashboard/config", "PUT", "refused", "refused"), // greeting render (OpenAI Realtime)
  r("/api/dashboard/scan-website", "POST", "refused", "refused"), // crawl + OpenAI
  r("/api/dashboard/notifications/whatsapp-test", "POST", "refused", "refused"), // WhatsApp send
  r("/api/dashboard/call-me", "POST", "refused", "refused"), // outbound SIP call
  r("/api/dashboard/tools/client-agent/test", "POST", "refused", "refused"), // POST to a client URL

  // ── Account actions ──
  // VP 2026-12-08: a route no vox screen calls is refused for vox. The vox
  // site calls set-password (components/vox/settings-client.ts:15) and
  // delete-account (components/vox/delete-account-client.ts:12); its time
  // zone is PATCH /api/account/time-zone and its language the locale links.
  // account PUT: the developer-mode switch of /dashboard/settings (page.tsx:119
  // DeveloperModeSwitch → components/bricks/developer-mode-store.ts:34), a page
  // in the leads menu (lib/dashboard-nav.ts:111 LEADS_NAV.shared "settings").
  r("/api/dashboard/account", "PUT", "refused", "allowed"),
  r("/api/dashboard/delete-account", "POST", "allowed", "allowed"),
  r("/api/dashboard/set-password", "POST", "allowed", "allowed"),
  // onboarding/profile: the reception / leads onboarding (app/[locale]/onboarding).
  r("/api/onboarding/profile", "POST", "refused", "allowed"),
  // provision: reception buys its number; leads has its short path
  // (lib/onboarding-site.ts); vox takes its number with its first agent.
  r("/api/onboarding/provision", "POST", "refused", "allowed"),

  // ── Payments, plans, products (site-aware grant rules; VP 2026-12-08:
  //    payment and subscription stay open to vox behind their own switches,
  //    PRODUCT_ORDERS / PLAN_CHECKOUT; the product menu routes are not vox's) ──
  r("/api/dashboard/hyp/create-payment", "POST", "allowed", "allowed"),
  r("/api/dashboard/products/notify", "POST", "refused", "allowed"),
  r("/api/dashboard/products/trial", "POST", "refused", "allowed"),
  r("/api/dashboard/subscription/cancel", "POST", "allowed", "allowed"),
  r("/api/dashboard/subscription/resume", "POST", "allowed", "allowed"),
  r("/api/dashboard/subscription/schedule-change", "POST", "allowed", "allowed"),

  // ── Vox's product: connectors (the vox agent wizard, lib/connectors/client/
  //    wizard-requests.ts:175-217), not in the leads menu ──
  r("/api/dashboard/connectors", "POST", "allowed", "refused"),
  r("/api/dashboard/connectors/[id]", "PATCH", "allowed", "refused"),
  r("/api/dashboard/connectors/[id]", "DELETE", "allowed", "refused"),
  r("/api/dashboard/connectors/[id]/test", "POST", "allowed", "refused"),
  r("/api/dashboard/connectors/numbers/claim", "POST", "allowed", "refused"),
  // ── Reception's settings cards (no vox screen calls them; VP 2026-12-08) ──
  // agent-brain: who answers the account's INBOUND calls
  // (lib/agent/session-config/inbound.ts:8); no dashboard screen calls it.
  r("/api/dashboard/agent-brain", "PUT", "refused", "refused"),
  // agent-url: the URL serves the account's inbound persona as a webhook
  // (app/api/v1/agent/[token]); a leads account has no inbound agent (VP,
  // 2026-12-08: refused; its settings card is hidden for leads).
  r("/api/dashboard/agent-url", "POST", "refused", "refused"),
  r("/api/dashboard/agent-url", "DELETE", "refused", "refused"),
  // api-key: the v1 API key card on /dashboard/settings (page.tsx:173), a page
  // in the leads menu; the key reads the account's call transcripts (app/api/v1/transcripts).
  r("/api/dashboard/api-key", "POST", "refused", "allowed"),
  r("/api/dashboard/api-key", "DELETE", "refused", "allowed"),

  // ── The post-call recap by e-mail: set on the receptionist's config page
  //    (dashboard/config/owner-email.ts, owner-email-confirm.ts), which is
  //    neither in the leads menu nor on the vox site ──
  r("/api/dashboard/notifications/email", "PUT", "refused", "refused"),
  r("/api/dashboard/notifications/email/code", "POST", "refused", "refused"),
  r("/api/dashboard/notifications/email/confirm", "POST", "refused", "refused"),
  r("/api/dashboard/notifications/email-test", "POST", "refused", "refused"),

  // ── Leads' product: campaigns and outbound agents (the campaigns
  //    workspace, dashboard/campaigns/**); vox has no campaigns ──
  r("/api/dashboard/campaigns", "POST", "refused", "allowed"),
  r("/api/dashboard/campaigns/[id]", "PATCH", "refused", "allowed"),
  r("/api/dashboard/campaigns/[id]", "DELETE", "refused", "allowed"),
  r("/api/dashboard/campaigns/[id]/contacts", "POST", "refused", "allowed"),
  r("/api/dashboard/campaigns/[id]/import", "POST", "refused", "allowed"),
  r("/api/dashboard/campaigns/[id]/status", "POST", "refused", "allowed"),
  r("/api/dashboard/campaigns/[id]/test-call", "POST", "refused", "allowed"),
  r("/api/dashboard/campaigns/learn", "POST", "refused", "allowed"),
  r("/api/dashboard/outbound-agents", "POST", "refused", "allowed"),
  r("/api/dashboard/outbound-agents/[id]", "PATCH", "refused", "allowed"),
  r("/api/dashboard/outbound-agents/[id]", "DELETE", "refused", "allowed"),
  // The outbound agent editor saves the company sheet and the agent's tools
  // (dashboard/campaigns/agents/agents-workspace.tsx:247 and :324).
  r("/api/dashboard/company-sheet", "PUT", "refused", "allowed"),
  r("/api/dashboard/tools", "PUT", "refused", "allowed"),

  // ── Reception-only: the CRM tiles, call forwarding, Google ──
  r("/api/dashboard/tile-toggles", "POST", "refused", "refused"), // dashboard/crm/crm-client.tsx:156
  r("/api/dashboard/forwarding-test", "POST", "refused", "refused"), // dashboard/forwarding/forwarding-wizard.tsx:138
  r("/api/dashboard/forwarding-test", "DELETE", "refused", "refused"), // forwarding-wizard.tsx:165
  // Google: only a reception account connects Google (lib/google-oauth-start.ts:16).
  r("/api/dashboard/calendar", "PUT", "refused", "refused"),
  r("/api/dashboard/calendar", "DELETE", "refused", "refused"),
  r("/api/dashboard/contacts", "PUT", "refused", "refused"),
  r("/api/dashboard/contacts", "DELETE", "refused", "refused"),
  r("/api/dashboard/orders", "POST", "refused", "refused"),
  r("/api/dashboard/sheets", "POST", "refused", "refused"),
  r("/api/dashboard/sync-now", "POST", "refused", "refused"),
];
