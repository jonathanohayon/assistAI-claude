// #725 (4): ONE connectors-page read per request when the app shell is on:
// the /compte layout (the rail's agents) and the page (« Mes agents », the
// wizard, the billing page…) ask the same reader (VoxAccountDeps.loadPage).
// React's cache() memoizes per server request (Next: request memoization for a
// non-fetch reader, node_modules/next/dist/docs/01-app/02-guides/
// caching-without-cache-components.md); outside a request it is a plain call.
// SERVER ONLY. scripts/tests/vox-app-shell.test.ts counts the reads in a real
// React server render (scripts/tests/lib/vox-request-once-child.ts).
import { cache } from "react";

import type { CallsPausedCause } from "@/lib/calls-paused-kind";
import type { ConnectorsPageView } from "@/lib/connectors/types";

/** The memoizer: one call per request per argument list. */
export function onePerRequest<A extends unknown[], R>(read: (...args: A) => R): (...args: A) => R {
  return cache(read);
}

/** loadConnectorsPage, at most once per request and user. */
export const loadConnectorsPageOnce = onePerRequest(async (userId: string): Promise<ConnectorsPageView | null> => (await import("@/lib/connectors/page")).loadConnectorsPage(userId));

/** lib/calls-paused.ts accountCallsPaused, at most once per request and user (the side menu and the page). */
export const loadCallsPausedOnce = onePerRequest(async (userId: string): Promise<CallsPausedCause | null> => (await import("@/lib/calls-paused")).accountCallsPaused(userId));
