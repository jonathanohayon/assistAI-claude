// Thin re-export for the Next.js route handler. Keeping this in a separate
// file lets `auth.ts` be imported from middleware (Edge runtime) without
// pulling in the request-handler bundle.
//
// SITE3: wrapped so the request URL Auth.js sees carries the request's
// allow-listed origin (per-host mode only; otherwise the handlers are called
// with the request untouched, and next-auth applies AUTH_URL as before).
import { handlers } from "@/auth";
import { withSiteAuthOrigin } from "@/lib/auth/site-auth";

export const GET = withSiteAuthOrigin(handlers.GET);
export const POST = withSiteAuthOrigin(handlers.POST);
