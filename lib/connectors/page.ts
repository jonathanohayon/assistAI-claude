// The connectors page (B1, states B7): the pure assembly + the server loader
// behind GET /api/dashboard/connectors. Read only: nothing here writes.
// The secret NEVER leaves the loader: loadConnectorRows reads it only to run
// the static serving checks (lib/connectors/serving-checks.ts: could it be
// opened, is there one) and hands on `secretSet` + `setupIssue`, never the
// value (explicit field picks, the admin-routes-no-secrets rule).
// numberLabel (phone_numbers.label) is written by ADMINS only and can carry a
// past customer's name: it is sent to an ADMIN viewer only (B7).

import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { realCallOnly } from "@/lib/calls/is-test";
import { agentConfigs, calls, connectors, phoneNumbers, users } from "@/lib/db/schema";
import { voxFreeUnlimited } from "@/lib/free-unlimited";
import { oldestTenantNumberWithLabel } from "@/lib/phone/oldest-number";
import { currencyForLocale } from "@/lib/hyp";
import { activeTrialProducts } from "@/lib/product-trials";
import { ACCOUNT_PRODUCTS_PICK, getCatalogueRow, loadProductTrials } from "@/lib/products";
import { clientAgentEnabled, clientAgentMode } from "@/lib/tools/client-agent-switch";

import { connectProductActive, withDeletable, type ConnectorCard } from "./deletable";
import { canAddConnector, connectorsInTrial, maxConnectors, type ConnectorAccount } from "./entitlement";
import { connectorRowView, legacyConnectorView, type ConnectorCallSummary, type ConnectorRowPick } from "./legacy";
import { defaultConnectorLimits, type ConnectorLimits } from "./limits";
import type { LegacyConversion } from "./materialize";
import {
  DEFAULT_CONNECTOR_EXTRA_MONTHLY,
  defaultConnectorExtraMonthly,
  nextConnectorPrice,
  type ConnectorExtraMonthly,
  type ConnectorPriceCurrency,
} from "./price";
import { deleteReleasesNumberSql } from "./number-claims";
import { connectorSetupIssue } from "./serving-checks";
import { isSampleAgentUrl } from "@/lib/sample-agent";
import type { ConnectorsPageView } from "./types";

/**
 * Pure: the page from the account's connector cards (rows oldest first, else
 * the derived card). C1b: `deletable` per card (lib/connectors/deletable.ts,
 * `productActive` = connectProductActive) and canAdd.price (the next
 * connector's extra price in `currency`, lib/connectors/price.ts).
 */
export function connectorsPageView(args: {
  connectors: ConnectorCard[];
  account: ConnectorAccount;
  limits: ConnectorLimits;
  productActive: boolean;
  currency: ConnectorPriceCurrency;
  prices?: ConnectorExtraMonthly;
  env?: Record<string, string | undefined>;
  /** B4: omitted = no conversion pending. */
  legacyConversion?: LegacyConversion;
}): ConnectorsPageView {
  const used = args.connectors.length;
  const inTrial = connectorsInTrial(args.account);
  const canAdd = canAddConnector(args.account, used, args.limits, args.env ?? process.env);
  // A free unlimited account orders nothing: no extra price for it.
  const price = args.account.freeUnlimited ? null : nextConnectorPrice({ inTrial, used, currency: args.currency, prices: args.prices ?? DEFAULT_CONNECTOR_EXTRA_MONTHLY });
  return {
    connectors: withDeletable(args.connectors, args.productActive),
    limits: { max: maxConnectors(args.account, args.limits), used, inTrial },
    canAdd: canAdd.ok ? { ok: true, price } : { ok: false, reason: canAdd.reason, price },
    legacyConversion: args.legacyConversion ?? { willConvert: false, numberE164: null },
  };
}

type Env = Record<string, string | undefined>;

/**
 * The account's live connector rows, oldest first. The stored secret is read
 * HERE only, for the static serving checks, and dropped: the result carries
 * secretSet + setupIssue, never the value.
 */
export async function loadConnectorRows(userId: string, env: Env = process.env): Promise<ConnectorRowPick[]> {
  const rows = await db
    .select({
      id: connectors.id,
      name: connectors.name,
      avatar: connectors.avatar,
      url: connectors.url,
      secret: connectors.secret,
      mode: connectors.mode,
      enabled: connectors.enabled,
      lastTestAt: connectors.lastTestAt,
      lastTestOk: connectors.lastTestOk,
      phoneNumberId: connectors.phoneNumberId,
      accountPhoneRowId: phoneNumbers.id,
      // B7: the delete's own release test (lib/connectors/number-claims.ts), batched here.
      deleteReleasesNumber: deleteReleasesNumberSql(userId, connectors.phoneNumberId),
      phoneNumber: phoneNumbers.phoneNumber,
      phoneLabel: phoneNumbers.label,
    })
    .from(connectors)
    .leftJoin(phoneNumbers, and(eq(phoneNumbers.id, connectors.phoneNumberId), eq(phoneNumbers.userId, connectors.userId)))
    // A soft-deleted connector is never listed (nor counted).
    .where(and(eq(connectors.userId, userId), isNull(connectors.deletedAt)))
    .orderBy(connectors.createdAt, connectors.id);
  return rows.map(({ url, secret, phoneNumberId, accountPhoneRowId, deleteReleasesNumber, ...r }) => ({
    ...r,
    secretSet: secret !== null,
    ...(isSampleAgentUrl(url) ? { demo: true as const } : {}),
    // A numberless connector releases nothing (the EXISTS is false on NULL anyway).
    deleteReleasesNumber: phoneNumberId !== null && deleteReleasesNumber === true,
    // Only an enabled connector can be "setup_incomplete" (off wins).
    setupIssue: r.enabled ? connectorSetupIssue({ phoneNumberId, accountPhoneRowId, url, secret }, env) : null,
  }));
}

/**
 * The calls of the given connectors, from calls.connector_id: per connector
 * the newest call and the newest call with a recorded outcome
 * (client_agent_reached not null). ONE statement for the whole list (no N+1).
 */
export async function loadConnectorCalls(userId: string, ids: string[]): Promise<Map<string, ConnectorCallSummary>> {
  if (!ids.length) return new Map();
  const rows = await db
    .select({
      connectorId: calls.connectorId,
      // mapWith: the column's own driver mapping (the timestamp string → Date).
      lastAt: sql<Date | null>`max(${calls.createdAt})`.mapWith(calls.createdAt),
      outcomeAt: sql<Date | null>`max(${calls.createdAt}) FILTER (WHERE ${calls.clientAgentReached} IS NOT NULL)`.mapWith(calls.createdAt),
      reached: sql<boolean | null>`(array_agg(${calls.clientAgentReached} ORDER BY ${calls.createdAt} DESC, ${calls.id} DESC) FILTER (WHERE ${calls.clientAgentReached} IS NOT NULL))[1]`,
    })
    .from(calls)
    // Real calls only: a test session is never a connector's last call.
    .where(and(eq(calls.userId, userId), isNotNull(calls.connectorId), inArray(calls.connectorId, ids), realCallOnly()))
    .groupBy(calls.connectorId);
  const out = new Map<string, ConnectorCallSummary>();
  for (const r of rows) {
    if (!r.connectorId) continue;
    out.set(r.connectorId, {
      lastCallAt: r.lastAt ? new Date(r.lastAt) : null,
      lastOutcome: r.outcomeAt && r.reached !== null ? { at: new Date(r.outcomeAt), ok: r.reached } : null,
    });
  }
  return out;
}

/** B7: the admin-written number label is dropped unless the viewer is an admin. */
export function forViewer<T extends { numberLabel?: string }>(cards: T[], adminViewer: boolean): T[] {
  if (adminViewer) return cards;
  return cards.map((c) => {
    if (!("numberLabel" in c)) return c;
    const { numberLabel: _hidden, ...rest } = c;
    void _hidden;
    return rest as T;
  });
}

export type ConnectorsPageOptions = {
  /** An admin viewer (admin session, own or ?asUserId) keeps numberLabel. Default false. */
  adminViewer?: boolean;
  env?: Env;
};

/** The whole page for an account, or null when the account does not exist. */
export async function loadConnectorsPage(userId: string, opts: ConnectorsPageOptions = {}): Promise<ConnectorsPageView | null> {
  const env = opts.env ?? process.env;
  const [account] = await db
    .select({ ...ACCOUNT_PRODUCTS_PICK, role: users.role, locale: users.locale, site: users.site, paidUntil: users.paidUntil })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!account) return null;
  const [rows, row, trials] = await Promise.all([loadConnectorRows(userId, env), getCatalogueRow(), loadProductTrials(userId)]);
  const limits = row.connectorLimits ?? defaultConnectorLimits();
  const prices = row.connectorExtraMonthly ?? defaultConnectorExtraMonthly();
  const accountIsAdmin = account.role === "admin";
  const productActive = connectProductActive(
    { ...account, activeTrials: activeTrialProducts(trials, new Date()) },
    accountIsAdmin,
    clientAgentEnabled(clientAgentMode(env), accountIsAdmin),
  );
  let views: ConnectorCard[];
  let legacyConversion: LegacyConversion = { willConvert: false, numberE164: null };
  if (rows.length) {
    const byConnector = await loadConnectorCalls(userId, rows.map((r) => r.id));
    views = rows.map((r) => connectorRowView(r, byConnector.get(r.id) ?? null));
  } else {
    const [[cfg], mainNumber, [anyRow]] = await Promise.all([
      db.select({ toolsConfig: agentConfigs.toolsConfig }).from(agentConfigs).where(eq(agentConfigs.userId, userId)).limit(1),
      oldestTenantNumberWithLabel(userId),
      // Soft-deleted rows INCLUDED: once the account has ever had a row, the
      // legacy card never comes back (the empty state instead).
      db.select({ id: connectors.id }).from(connectors).where(eq(connectors.userId, userId)).limit(1),
    ]);
    const legacy = legacyConnectorView(
      // SITE11: the account decides whether the card is offered (legacyCardOffered).
      { connectorRowCount: anyRow ? 1 : 0, toolsConfig: cfg?.toolsConfig ?? null, mainNumber, account: { site: account.site, role: account.role } },
      env,
    );
    views = legacy ? [legacy] : [];
    // What a first write converts (lib/connectors/materialize.ts): an ENABLED
    // derived card only. Since B7 the card also shows switched off (no conversion).
    const converting = legacy?.enabled ? legacy : null;
    legacyConversion = { willConvert: converting !== null, numberE164: converting ? converting.numberE164 : null };
  }
  return connectorsPageView({
    connectors: forViewer(views, opts.adminViewer === true),
    account: { ...account, freeUnlimited: voxFreeUnlimited(account) },
    limits,
    productActive,
    // The account's billing currency, as billing-stats / orders resolve it (he → ILS, else EUR).
    currency: currencyForLocale(account.locale),
    prices,
    env,
    legacyConversion,
  });
}
