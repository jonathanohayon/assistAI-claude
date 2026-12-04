import { NextResponse } from "next/server";

import { requireAdmin } from "@/lib/api/auth-guards";
import { isUuid } from "@/lib/persona-reset-rules";
import { grantFreshTrial } from "@/lib/trial-override";

// ADMIN ONLY. POST /api/admin/users/[userId]/fresh-trial (ONE TRIAL PER
// VERIFIED E-MAIL): restarts a trial of today's length for that account and
// records the event trial_override_granted, from which the trial's number
// entitlement counts again (one more number). See lib/trial-override.ts.
// 200 { ok, trialEndsAt } | 404 user_not_found | 409 not_a_trial_account
interface Ctx {
  params: Promise<{ userId: string }>;
}

export async function POST(_req: Request, ctx: Ctx) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  const { userId } = await ctx.params;
  if (!isUuid(userId)) return NextResponse.json({ error: "user_not_found" }, { status: 404 });
  const r = await grantFreshTrial(userId, guard.admin.id);
  return NextResponse.json(r.body, { status: r.status });
}
