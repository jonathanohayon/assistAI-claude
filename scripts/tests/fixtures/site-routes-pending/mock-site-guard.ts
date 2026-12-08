// Test double for @/lib/api/site-guard: the real guard, unless
// globalThis.__siteGuardBypass is set (then null: the route runs as it did
// before the guard was added). Everything else is the real module.
export * from "../../../../lib/api/site-guard";
import * as real from "../../../../lib/api/site-guard";
import type { Site } from "../../../../lib/sites";

const g = globalThis as { __siteGuardBypass?: boolean };
export async function siteOnlyRefusal(targetUserId: string, allowedSites: readonly Site[]): Promise<Response | null> {
  return g.__siteGuardBypass ? null : real.siteOnlyRefusal(targetUserId, allowedSites);
}
export async function receptionOnlyRefusal(targetUserId: string): Promise<Response | null> {
  return g.__siteGuardBypass ? null : real.receptionOnlyRefusal(targetUserId);
}
