// THE classification of every write route (exported POST / PUT / PATCH /
// DELETE) under app/api/dashboard/** and app/api/onboarding/**, for each
// sister site's accounts (users.site = vox, users.site = leads). proxy.ts does
// not route /api, so a session of any site can call any of these routes
// directly; this table says what each one does for a vox and a leads account:
//   allowed  the site's intended flow (or a site-neutral account action);
//   refused  reception-only, refused with 404 by lib/api/site-guard.ts
//            receptionOnlyRefusal (called by the route before anything is
//            written, sent, dialled, crawled or rendered);
//   pending  reception-only, NOT refused yet (no money / third party reachable
//            for that site today, or refused by another check such as a plan
//            gate); a later PR moves each one to "refused" or "allowed".
// scripts/tests/site-route-table.test.ts walks the route files and FAILS on a
// write route missing from this table (or a table row naming a route / method
// that does not exist), on a "refused" route that does not call the guard,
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

  // ── Account actions (site-neutral) ──
  r("/api/dashboard/account", "PUT", "allowed", "pending"),
  r("/api/dashboard/delete-account", "POST", "allowed", "allowed"),
  r("/api/dashboard/set-password", "POST", "allowed", "allowed"),
  r("/api/onboarding/profile", "POST", "allowed", "allowed"),
  r("/api/onboarding/provision", "POST", "pending", "allowed"), // vox: 409 wrong_site today; leads: its short path

  // ── Payments, plans, products (site-aware grant rules) ──
  r("/api/dashboard/hyp/create-payment", "POST", "allowed", "allowed"),
  r("/api/dashboard/products/notify", "POST", "allowed", "allowed"),
  r("/api/dashboard/products/trial", "POST", "allowed", "allowed"),
  r("/api/dashboard/subscription/cancel", "POST", "allowed", "allowed"),
  r("/api/dashboard/subscription/resume", "POST", "allowed", "allowed"),
  r("/api/dashboard/subscription/schedule-change", "POST", "allowed", "allowed"),

  // ── Vox's product: connectors, the external agent, API access ──
  r("/api/dashboard/connectors", "POST", "allowed", "pending"),
  r("/api/dashboard/connectors/[id]", "PATCH", "allowed", "pending"),
  r("/api/dashboard/connectors/[id]", "DELETE", "allowed", "pending"),
  r("/api/dashboard/connectors/[id]/test", "POST", "allowed", "pending"),
  r("/api/dashboard/connectors/numbers/claim", "POST", "allowed", "pending"),
  r("/api/dashboard/agent-brain", "PUT", "allowed", "pending"),
  r("/api/dashboard/agent-url", "POST", "allowed", "pending"),
  r("/api/dashboard/agent-url", "DELETE", "allowed", "pending"),
  r("/api/dashboard/api-key", "POST", "allowed", "pending"),
  r("/api/dashboard/api-key", "DELETE", "allowed", "pending"),

  // ── Notifications by e-mail (site-aware sender) ──
  r("/api/dashboard/notifications/email", "PUT", "allowed", "pending"),
  r("/api/dashboard/notifications/email/code", "POST", "allowed", "pending"),
  r("/api/dashboard/notifications/email/confirm", "POST", "allowed", "pending"),
  r("/api/dashboard/notifications/email-test", "POST", "allowed", "pending"),

  // ── Leads' product: campaigns and outbound agents (plan gate: 403 for vox) ──
  r("/api/dashboard/campaigns", "POST", "pending", "allowed"),
  r("/api/dashboard/campaigns/[id]", "PATCH", "pending", "allowed"),
  r("/api/dashboard/campaigns/[id]", "DELETE", "pending", "allowed"),
  r("/api/dashboard/campaigns/[id]/contacts", "POST", "pending", "allowed"),
  r("/api/dashboard/campaigns/[id]/import", "POST", "pending", "allowed"),
  r("/api/dashboard/campaigns/[id]/status", "POST", "pending", "allowed"),
  r("/api/dashboard/campaigns/[id]/test-call", "POST", "pending", "allowed"),
  r("/api/dashboard/campaigns/learn", "POST", "pending", "allowed"),
  r("/api/dashboard/outbound-agents", "POST", "pending", "allowed"),
  r("/api/dashboard/outbound-agents/[id]", "PATCH", "pending", "allowed"),
  r("/api/dashboard/outbound-agents/[id]", "DELETE", "pending", "allowed"),

  // ── Reception-only, not refused yet ──
  r("/api/dashboard/company-sheet", "PUT", "pending", "pending"),
  r("/api/dashboard/tile-toggles", "POST", "pending", "pending"),
  r("/api/dashboard/tools", "PUT", "pending", "pending"),
  r("/api/dashboard/forwarding-test", "POST", "pending", "pending"),
  r("/api/dashboard/forwarding-test", "DELETE", "pending", "pending"),
  // Google: only acts with a Google token, which vox / leads cannot connect.
  r("/api/dashboard/calendar", "PUT", "pending", "pending"),
  r("/api/dashboard/calendar", "DELETE", "pending", "pending"),
  r("/api/dashboard/contacts", "PUT", "pending", "pending"),
  r("/api/dashboard/contacts", "DELETE", "pending", "pending"),
  r("/api/dashboard/orders", "POST", "pending", "pending"),
  r("/api/dashboard/sheets", "POST", "pending", "pending"),
  r("/api/dashboard/sync-now", "POST", "pending", "pending"),
];
