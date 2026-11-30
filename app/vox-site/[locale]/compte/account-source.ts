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
import { voxHref } from "@/components/vox/routes";
import { connectorsWriteAllowed, connectorsWriteMode } from "@/lib/connectors/write-switch";
import type { ConnectorsPageView } from "@/lib/connectors/types";
import { clientAgentEnabled, clientAgentMode } from "@/lib/tools/client-agent-switch";

type Env = Record<string, string | undefined>;

export type VoxAccountDeps = {
  /** The signed-in user's id on THIS site, or null. */
  userId: () => Promise<string | null>;
  /** Whether the signed-in user is an admin (CONNECTORS_WRITE=admin, CLIENT_AGENT=admin). */
  isAdmin: () => Promise<boolean>;
  /** The account's connectors page (GET /api/dashboard/connectors's reader). */
  loadPage: (userId: string) => Promise<ConnectorsPageView | null>;
  env: Env;
};

/** The real dependencies, loaded on first use (tests inject their own). */
export async function defaultVoxAccountDeps(): Promise<VoxAccountDeps> {
  const [{ auth }, { sessionIsAdmin }, { loadConnectorsPage }] = await Promise.all([
    import("@/auth"),
    import("@/lib/api/auth-guards"),
    import("@/lib/connectors/page"),
  ]);
  return {
    userId: async () => (await auth())?.user?.id ?? null,
    isAdmin: sessionIsAdmin,
    loadPage: (id) => loadConnectorsPage(id),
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
  if (!id) redirect(voxHref(locale, "login"));
  return id;
}

export type VoxAccountData = { access: VoxAccess; page: ConnectorsPageView; view: VoxAgentsView };

/** Session → page → view. A vanished account: back to sign-in. */
export async function loadVoxAccount(locale: VoxLocale, deps: VoxAccountDeps): Promise<VoxAccountData> {
  const userId = await requireVoxAccount(locale, deps);
  const [page, isAdmin] = await Promise.all([deps.loadPage(userId), deps.isAdmin()]);
  if (!page) redirect(voxHref(locale, "login"));
  const access = voxAccess(deps.env, isAdmin);
  return { access, page, view: voxAgentsView(page, access) };
}
