// Test double for @/lib/tenant (scripts/tests/whatsapp-failure-codes.test.ts):
// the tenant lookups of /api/whatsapp/notify answer from memory (no DB);
// every other export is the real module's.
export * from "../../../../lib/tenant";
import type { ResolvedTenant } from "../../../../lib/tenant";

export const MOCK_TENANT_USER_ID = "00000000-0000-4000-8000-0000000000d1";
export const MOCK_OWNER_WA = "+15550002222";

const tenant = { user: { id: MOCK_TENANT_USER_ID }, config: { ownerWhatsapp: MOCK_OWNER_WA } } as unknown as ResolvedTenant;

export async function resolveTenant(): Promise<ResolvedTenant | null> {
  return tenant;
}
export async function resolveTenantByUserId(userId: string): Promise<ResolvedTenant | null> {
  return userId === MOCK_TENANT_USER_ID ? tenant : null;
}
