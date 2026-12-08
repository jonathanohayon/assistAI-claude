import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { resolveTargetUserId, sessionIsAdmin } from "@/lib/api/auth-guards";
import { unverifiedRefusal } from "@/lib/api/verified-gate";
import { db } from "@/lib/db";
import { agentConfigs, outboundAgents, users } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";
import { featuresForPlan } from "@/lib/plan-features";
import { getPlanFeatureMatrix } from "@/lib/plan-features-storage";
import { PLANS } from "@/lib/plans";
import { getTileToggles } from "@/lib/tile-toggles";
import { TOOL_NAMES } from "@/lib/tools/admin-names";
import { clientAgentEnabled, clientAgentMode } from "@/lib/tools/client-agent-switch";
import { clientAgentOffOnly, legacyCardOffered } from "@/lib/connectors/legacy";
import { WRONG_SITE } from "@/lib/site-offers";
import { publicTools } from "@/lib/tools/contract";
import { accountTransferNumber, outboundCapabilities, receptionistCapabilities } from "@/lib/tools/store";
import { writeTools } from "@/lib/tools/write";
import { capabilityInputsFor } from "@/lib/tools/load";
import { upgradePlans } from "@/lib/tools/upgrade";
import { siteOnlyRefusal } from "@/lib/api/site-guard";

export const dynamic = "force-dynamic";

// The agent's tools (brick T3). Tenant scope; ?asUserId= for admins.
//   GET [?agentId=<outbound agent>] →
//     { tools, capabilities, account: { googleConnected, transferNumberSet,
//       transferNumber (E.164, the kept number, null = none) },
//       upgrade, admin? }   — capabilities = the SAME computation as the call
//       (lib/tools/store.ts); `admin` (technical tool names) only for admins.
//   PUT [?agentId=] { tools: <partial> } → same body as GET.
//     Capability objects merge key by key; 400 invalid_tools { fields }
//     (unknown keys included). Receptionist: ALSO writes the CRM tile toggles
//     and transfer_number — the calls' read source — in one transaction.
//     Outbound: stored only (inactive until T4). No admin-only field.
//   T5 ("Ask your agent"): tools.clientAgent { enabled, url, mode, secretSet }
//     — the secret is WRITE-ONLY (PUT `secret`: a string sets it, null clears
//     it, absent keeps it; never returned). A url must be a safe https
//     address (400 unsafe_url { message, fields }). Turning it on while
//     CLIENT_AGENT is off for the account: 403 client_agent_disabled
//     { fields }. GET adds clientAgentTool { visible } (server decision,
//     never the switch value).
//     Switching it ON requires a secret: a PUT whose stored result is
//     enabled with no secret (none kept, none sent) GENERATES one, stores it
//     sealed and returns it ONCE, as the top-level `generatedSecret` (a
//     string) of that PUT's 200 body only — never in a GET, a later PUT,
//     a log or an event.

type Scope = { userId: string; agentId: string | null };

async function scope(req: NextRequest): Promise<Scope | { error: Response }> {
  const r = await resolveTargetUserId(req);
  if ("unauthorized" in r) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if ("unverified" in r) return { error: unverifiedRefusal() };
  if ("forbidden" in r) return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  return { userId: r.userId, agentId: req.nextUrl.searchParams.get("agentId") || null };
}

async function accountOf(userId: string) {
  const [u] = await db
    .select({ plan: users.subscriptionPlan, google: users.googleRefreshToken, role: users.role, site: users.site })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return u ?? null;
}

const receptionistRow = (userId: string) =>
  db
    .select({
      toolsConfig: agentConfigs.toolsConfig,
      transferNumber: agentConfigs.transferNumber,
      transferNumberParked: agentConfigs.transferNumberParked,
    })
    .from(agentConfigs)
    .where(eq(agentConfigs.userId, userId))
    .limit(1);

const outboundRow = (userId: string, agentId: string) =>
  db
    .select({ toolsConfig: outboundAgents.toolsConfig })
    .from(outboundAgents)
    .where(and(eq(outboundAgents.id, agentId), eq(outboundAgents.userId, userId)))
    .limit(1);

/** The GET body, computed from what is stored now. */
async function view(s: Scope, once: { generatedSecret?: string } = {}): Promise<Response> {
  const [account, matrix, isAdmin] = await Promise.all([accountOf(s.userId), getPlanFeatureMatrix(), sessionIsAdmin()]);
  if (!account) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const plan = featuresForPlan(matrix, account.plan);
  const googleConnected = Boolean(account.google);
  let result;
  // The KEPT number: served when transfer is on, parked when it is off.
  let transferNumber: string;
  let outboundVisible: boolean | null = null;
  // T5: receptionist only; never shown for an outbound agent.
  let clientAgentVisible = false;
  let clientAgentOffOnly_ = false;
  if (s.agentId) {
    const [row] = await outboundRow(s.userId, s.agentId);
    if (!row) return NextResponse.json({ error: "not_found" }, { status: 404 });
    // T4: the account's inputs, OUTBOUND_TOOLS included (same as the call).
    const inputs = await capabilityInputsFor(s.userId);
    result = outboundCapabilities(row.toolsConfig, inputs.account, plan);
    transferNumber = inputs.account.transferNumber;
    outboundVisible = inputs.account.outboundToolsEnabled;
  } else {
    const [row] = await receptionistRow(s.userId);
    if (!row) return NextResponse.json({ error: "not_found" }, { status: 404 });
    const clientAgentOn = clientAgentEnabled(clientAgentMode(), account.role === "admin");
    // The capabilities are the call's own computation: unchanged by SITE11.
    result = receptionistCapabilities(row, await getTileToggles(s.userId), googleConnected, plan, clientAgentOn);
    // SITE11: once vox is live, a reception account is no longer offered the
    // account-level agent (lib/connectors/legacy.ts legacyCardOffered): its
    // row is hidden. The stored setting is kept and the calls still read it.
    // Once vox is live the row only shows while the agent is ON, to switch it
    // off (offOnly: the server accepts { enabled: false } only).
    const offered = legacyCardOffered(account);
    clientAgentVisible = clientAgentOn && (offered || result.tools.clientAgent.enabled === true);
    clientAgentOffOnly_ = clientAgentVisible && !offered;
    transferNumber = accountTransferNumber(row);
  }
  return NextResponse.json({
    // The client agent secret never leaves the server: secretSet instead.
    tools: publicTools(result.tools),
    capabilities: result.capabilities,
    account: { googleConnected, transferNumberSet: Boolean(transferNumber), transferNumber: transferNumber || null },
    upgrade: upgradePlans(result.capabilities, matrix, PLANS),
    // Outbound (T4): the server's decision from OUTBOUND_TOOLS for this
    // account — never the switch value. false = the screen shows no tools.
    ...(outboundVisible === null ? {} : { outboundTools: { visible: outboundVisible } }),
    // SITE11: offOnly only once vox is live (absent otherwise: today's body).
    clientAgentTool: clientAgentOffOnly_ ? { visible: clientAgentVisible, offOnly: true } : { visible: clientAgentVisible },
    ...(isAdmin ? { admin: { toolNames: TOOL_NAMES } } : {}),
    // The secret this PUT generated (the brick switched on without one): once.
    ...(once.generatedSecret ? { generatedSecret: once.generatedSecret } : {}),
  });
}

function sendsClientAgent(tools: unknown): boolean {
  return Boolean(tools) && typeof tools === "object" && !Array.isArray(tools) && Object.prototype.hasOwnProperty.call(tools, "clientAgent");
}

export async function GET(req: NextRequest) {
  const s = await scope(req);
  if ("error" in s) return s.error;
  return view(s);
}

export async function PUT(req: NextRequest) {
  const s = await scope(req);
  if ("error" in s) return s.error;
  // Site guard (lib/api/site-guard.ts, reception + leads only): any other site's account → 404, before anything else.
  const siteRefusal = await siteOnlyRefusal(s.userId, ["reception", "leads"]);
  if (siteRefusal) return siteRefusal;
  const body = (await req.json().catch(() => null)) as { tools?: unknown } | null;
  // SITE11: the account-level agent (tools.clientAgent) on a reception
  // account once vox is live: switching it OFF is always allowed (VP: a
  // customer must always be able to switch off what answers their calls);
  // anything else (on, url, mode, secret) → 409 wrong_site, nothing written.
  // Any other tool saves as before (the screen sends only the changed keys).
  if (!s.agentId && sendsClientAgent(body?.tools)) {
    const account = await accountOf(s.userId);
    const ca = (body!.tools as Record<string, unknown>).clientAgent;
    if (account && !legacyCardOffered(account) && !clientAgentOffOnly(ca)) {
      return NextResponse.json({ ...WRONG_SITE, fields: ["clientAgent"] }, { status: 409 });
    }
  }

  // T4: the outbound gate needs this account's OUTBOUND_TOOLS decision.
  // T5: the receptionist gate needs this account's CLIENT_AGENT decision.
  const inputs = await capabilityInputsFor(s.userId);
  const w = await writeTools(
    s.userId,
    s.agentId,
    body?.tools,
    s.agentId ? inputs.account.outboundToolsEnabled : false,
    s.agentId ? false : inputs.account.clientAgentEnabled,
  );
  if (!w.ok) return NextResponse.json(w.body, { status: w.status });
  await logEvent({
    source: "web",
    event: "tools_updated",
    message: s.agentId ? "Outbound agent tools updated" : "Tools updated",
    userId: s.userId,
  });
  return view(s, { generatedSecret: w.generatedSecret });
}
