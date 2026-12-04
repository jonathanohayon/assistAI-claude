// V5: the server side of the vox customer space. SERVER ONLY.
//
// Auth: the vox tree is only reached on the vox site (requireVox, ../guard),
// and a session there is a VOX session: Auth.js reads it within
// currentSite() (lib/auth/session-jwt.ts, SITE2), so an account of another
// site reads as no session. No session → /{locale}/connexion (the vox
// sign-in path; V4 builds the page itself).
//
// Switches (read HERE, never in the browser; the pages get booleans):
//   write = CONNECTORS_WRITE allows this session (lib/connectors/write-switch.ts:
//           unset/off → nobody, "admin" → an admin session, "on" → everyone)
//           AND CLIENT_AGENT lets this account use its agent
//           (lib/tools/client-agent-switch.ts). Closed → the read-only state.
//   PRODUCT_ORDERS is the server's own business: it reaches the page only as
//           canAdd (loadConnectorsPage → canAddConnector).
import { redirect } from "next/navigation";

import { voxAgentsView, type VoxAccess, type VoxAgentsView } from "@/components/vox/agents";
import type { VoxLocale } from "@/components/vox/locales";
import { SIGN_IN_PATH } from "@/lib/auth/sign-in-path";
import { connectorsWriteAllowed, connectorsWriteMode } from "@/lib/connectors/write-switch";
import type { ConnectorDetail, ConnectorsPageView } from "@/lib/connectors/types";
import type { TenantVoiceChoice } from "@/lib/voice/choice";
import { clientAgentEnabled, clientAgentMode } from "@/lib/tools/client-agent-switch";

type Env = Record<string, string | undefined>;

export type VoxAccountDeps = {
  /** The signed-in user's id on THIS site, or null. */
  userId: () => Promise<string | null>;
  /** Whether the signed-in user is an admin (CONNECTORS_WRITE=admin, CLIENT_AGENT=admin). */
  isAdmin: () => Promise<boolean>;
  /** The account's connectors page (GET /api/dashboard/connectors's reader). */
  loadPage: (userId: string) => Promise<ConnectorsPageView | null>;
  /** V6: one connector with its saved address (GET …/connectors/[id]'s reader, B7). Absent → null. */
  loadDetail?: (userId: string, id: string) => Promise<ConnectorDetail | null>;
  /** V6: the voice choice (#483): a connector's own (id), or the account's (null, the wizard). Absent → null. */
  loadVoiceChoice?: (userId: string, connectorId: string | null) => Promise<TenantVoiceChoice | null>;
  /**
   * TODO(tamaraVlad #562): the seam for #562's reader (a returning e-mail's
   * account, created in the ended-trial state). Absent → no field; a read
   * error → false (fail-open). #562 replaces this with its own reader.
   */
  loadTrialReused?: (userId: string) => Promise<boolean>;
  env: Env;
};

/** The real dependencies, loaded on first use (tests inject their own). */
export async function defaultVoxAccountDeps(): Promise<VoxAccountDeps> {
  const [{ auth }, { sessionIsAdmin }, { loadConnectorsPage }, { loadConnectorDetail }, { accountVoiceChoice, connectorVoiceChoice }] = await Promise.all([
    import("@/auth"),
    import("@/lib/api/auth-guards"),
    import("@/lib/connectors/page"),
    import("@/lib/connectors/detail"),
    import("@/lib/connectors/voice-choice"),
  ]);
  return {
    userId: async () => (await auth())?.user?.id ?? null,
    isAdmin: sessionIsAdmin,
    loadPage: (id) => loadConnectorsPage(id),
    loadDetail: (userId, id) => loadConnectorDetail(userId, id),
    loadVoiceChoice: async (userId, connectorId) => {
      const admin = await sessionIsAdmin();
      return connectorId ? connectorVoiceChoice(userId, connectorId, admin) : accountVoiceChoice(userId, admin);
    },
    env: process.env,
  };
}

/** Pure: the account facts from the two switches and the session's role. */
export function voxAccess(env: Env, isAdmin: boolean): VoxAccess {
  return {
    write: connectorsWriteAllowed(connectorsWriteMode(env), isAdmin) && clientAgentEnabled(clientAgentMode(env), isAdmin),
  };
}

/** The signed-in vox user's id, or a redirect to the vox sign-in page. */
export async function requireVoxAccount(locale: VoxLocale, deps: Pick<VoxAccountDeps, "userId">): Promise<string> {
  const id = await deps.userId();
  if (!id) redirect(SIGN_IN_PATH.vox(locale));
  return id;
}

export type VoxAccountData = {
  userId: string;
  isAdmin: boolean;
  access: VoxAccess;
  page: ConnectorsPageView;
  view: VoxAgentsView;
  /**
   * TODO(tamaraVlad #562): a returning e-mail's account (no trial of its own).
   * Optional until #562 lands; read strictly `=== true` (components/vox/trial-reused.ts).
   */
  trialReused?: boolean;
};

/** Session → page → view. A vanished account: back to sign-in. */
export async function loadVoxAccount(locale: VoxLocale, deps: VoxAccountDeps): Promise<VoxAccountData> {
  const userId = await requireVoxAccount(locale, deps);
  const [page, isAdmin, trialReused] = await Promise.all([
    deps.loadPage(userId),
    deps.isAdmin(),
    // Fail-open: a read error never breaks the page (false: everything unchanged).
    deps.loadTrialReused ? deps.loadTrialReused(userId).catch(() => false) : undefined,
  ]);
  if (!page) redirect(SIGN_IN_PATH.vox(locale));
  const access = voxAccess(deps.env, isAdmin);
  const data: VoxAccountData = { userId, isAdmin, access, page, view: voxAgentsView(page, access) };
  return trialReused === undefined ? data : { ...data, trialReused };
}
