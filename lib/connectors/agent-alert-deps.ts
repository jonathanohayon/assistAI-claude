// The real effects of lib/connectors/agent-alert.ts, as ONE mutable object: the
// DB suite swaps the sender, the clock and the test question; production never
// does. SERVER-ONLY.
import { randomUUID } from "node:crypto";

import { and, eq, sql } from "drizzle-orm";

import { openStoredSecret } from "@/lib/crypto/unreadable-secret";
import { db } from "@/lib/db";
import { agentConfigs, appSettings, connectors, users } from "@/lib/db/schema";
import { displayTimeZone } from "@/lib/display-timezone";
import { sendAgentAlertEmail } from "@/lib/email";
import { fireSafely } from "@/lib/agent/fire-safely";
import type { CallEndInput } from "@/lib/call-end-body";
import { logEvent } from "@/lib/logger";
import { consumeRateLimit } from "@/lib/rate-limit-db";
import { publicAppOrigin, reminderLocale } from "@/lib/renewal-reminder";
import { voxAccountLocale } from "@/lib/site-paths";
import { accountSite } from "@/lib/site-url";
import { diagnoseClientAgent } from "@/lib/tools/client-agent-test";
import { voxAgentHref } from "@/components/vox/routes";

import {
  callOutcome,
  onAgentCallEnd,
  parseAgentAlertState,
  probeCause,
  type AgentAlertDeps,
  type AgentAlertMail,
  type AgentAlertTarget,
} from "./agent-alert";
import { AGENT_REACH_LIMIT } from "./agent-reach-policy";
import { clientAgentSetupIssue } from "./serving-checks";

export const agentAlertStateKey = (connectorId: string) => `agent_alert_state:${connectorId}`;

const mine = (userId: string, connectorId: string) => and(eq(connectors.id, connectorId), eq(connectors.userId, userId));

async function loadTarget(userId: string, connectorId: string): Promise<AgentAlertTarget | null> {
  const [r] = await db
    .select({
      name: connectors.name,
      url: connectors.url,
      mode: connectors.mode,
      secret: connectors.secret,
      enabled: connectors.enabled,
      deletedAt: connectors.deletedAt,
      email: users.email,
      locale: users.locale,
      site: users.site,
      timeZone: users.timeZone,
    })
    .from(connectors)
    .innerJoin(users, eq(users.id, connectors.userId))
    .where(mine(userId, connectorId))
    .limit(1);
  if (!r) return null;
  const { secret, deletedAt, mode, ...rest } = r;
  return {
    ...rest,
    userId,
    connectorId,
    mode: mode === "voice" ? "voice" : "lead",
    deleted: deletedAt !== null,
    setupIssue: clientAgentSetupIssue({ url: r.url, secret }) !== null,
  };
}

/** The connector « Tester »'s own request (signed, SSRF-checked), on the account's ONE budget for reaching its agent. Never writes last_test_*. */
async function probe(t: AgentAlertTarget): ReturnType<AgentAlertDeps["probe"]> {
  const verdict = await consumeRateLimit({ ...AGENT_REACH_LIMIT, accountId: t.userId });
  if (!verdict.ok) return null;
  const [row] = await db
    .select({ secret: connectors.secret, language: agentConfigs.primaryLanguage })
    .from(connectors)
    .leftJoin(agentConfigs, eq(agentConfigs.userId, connectors.userId))
    .where(mine(t.userId, t.connectorId))
    .limit(1);
  const secret = openStoredSecret("client_agent", row?.secret);
  // Never an unsigned question: the agent would refuse it, for a reason of ours.
  if (!secret) return null;
  return { cause: probeCause(await diagnoseClientAgent({ url: t.url, secret, language: row?.language ?? "fr", mode: t.mode })) };
}

async function send(m: AgentAlertMail): Promise<boolean> {
  const t = m.target;
  const site = accountSite(t.site);
  const base = {
    locale: reminderLocale(t.locale),
    name: t.name,
    at: m.at,
    timeZone: displayTimeZone({ timeZone: t.timeZone, site }),
    link: `${publicAppOrigin(site)}${voxAgentHref(voxAccountLocale(t.locale), t.connectorId)}`,
  };
  const r = await sendAgentAlertEmail(
    t.email,
    site,
    m.kind === "stopped" ? { ...base, kind: "stopped", cause: m.cause, mode: t.mode } : { ...base, kind: "recovered" },
  );
  // The console fallback (no e-mail key) reached nobody: not sent.
  return r.ok && !r.fallback;
}

export const agentAlertDeps: AgentAlertDeps = {
  now: () => Date.now(),
  token: () => randomUUID(),
  hasState: async (connectorId) => {
    const rows = await db.select({ key: appSettings.key }).from(appSettings).where(eq(appSettings.key, agentAlertStateKey(connectorId))).limit(1);
    return rows.length > 0;
  },
  mutate: (connectorId, change) => {
    const key = agentAlertStateKey(connectorId);
    return db.transaction(async (tx) => {
      // The row may not exist yet: the lock is on its key, held until the commit.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
      const [row] = await tx.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, key)).limit(1);
      const { next, result } = change(parseAgentAlertState(row?.value ?? null));
      if (next) {
        const value = JSON.stringify(next);
        await tx.insert(appSettings).values({ key, value }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
      } else if (row) {
        await tx.delete(appSettings).where(eq(appSettings.key, key));
      }
      return result;
    });
  },
  loadTarget,
  probe,
  send,
  log: (m, sent) =>
    logEvent({
      source: "email",
      event: sent ? "agent_alert_email_sent" : "agent_alert_email_failed",
      message: sent ? "agent_alert_email_sent" : "agent_alert_email_failed",
      ...(sent ? {} : { level: "warn" as const }),
      userId: m.target.userId,
      metadata: { connectorId: m.target.connectorId, kind: m.kind, ...(m.kind === "stopped" ? { cause: m.cause } : {}) },
    }),
};

const inFlight = new Set<Promise<boolean>>();

/** /api/calls/end's entry, once a real call's row is stored. Synchronous, never throws; the promise is for tests. */
export function fireAgentCallEnd(e: {
  userId: string;
  connectorId: string;
  callId: string | null;
  at: Date;
  call: Pick<CallEndInput, "clientAgentReached" | "turnMetrics" | "clientAgentFailure">;
}): Promise<boolean> {
  const p = fireSafely(async () => {
    const outcome = callOutcome(e.call);
    if (!outcome) return;
    try {
      await onAgentCallEnd({ userId: e.userId, connectorId: e.connectorId, callId: e.callId, at: e.at, outcome }, agentAlertDeps);
    } catch (err) {
      // The class only: never a message (it can quote an address).
      console.warn(`[agent-alert] handler failed (${err instanceof Error ? err.name : "unknown"})`);
    }
  });
  inFlight.add(p);
  void p.finally(() => inFlight.delete(p));
  return p;
}

/** Tests only: wait until every fired handler settled. */
export async function agentAlertsSettled(): Promise<void> {
  while (inFlight.size) await Promise.all([...inFlight]);
}
