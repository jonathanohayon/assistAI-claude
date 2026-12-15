// V7: the two "Appels" pages over injected dependencies (the page files pass
// the real ones; the tests pass mocks). SERVER ONLY. Auth as V5: no vox
// session → /{locale}/connexion; off the vox site → 404.
import { notFound, redirect } from "next/navigation";

import { AccountNav } from "@/components/vox/AccountNav";
import { voxDate } from "@/components/vox/AgentList";
import { voxAgentsView } from "@/components/vox/agents";
import { TextLink } from "@/components/vox/Button";
import { voxT } from "@/components/vox/i18n";
import { voxCallsHref } from "@/components/vox/routes";
import { SIGN_IN_PATH } from "@/lib/auth/sign-in-path";
import { voxAccountHeadLabel } from "@/components/vox/app-shell-switch";
import { VOX_APP_SHELL_SERVED } from "@/lib/vox-app-shell-switch";
import { PageHead } from "@/components/vox/Section";

import { requireVox } from "../../guard";
import { requireVoxAccount, voxAccess, voxAccountTimeZone } from "../account-source";
import { agentNamesByNumber, CallDetail, CallLog } from "./CallViews";
import { voxCallsT } from "./copy";
import { isUuid, listQuery, type VoxCallsDeps } from "./source";

type SP = Record<string, string | string[] | undefined>;

/** Session → the account's agents (names by number). A vanished account: back to sign-in. */
async function account(l: Parameters<typeof voxT>[0], deps: VoxCallsDeps) {
  const userId = await requireVoxAccount(l, deps);
  const [page, isAdmin, timeZone] = await Promise.all([deps.loadPage(userId), deps.isAdmin(), voxAccountTimeZone(userId, deps)]);
  if (!page) redirect(SIGN_IN_PATH.vox(l));
  const view = voxAgentsView(page, voxAccess(deps.env, isAdmin));
  return { userId, names: agentNamesByNumber(view, l), timeZone };
}

/** `shell`: the app shell switch (default: the code switch; the routes pass nothing). */
export async function renderCallsPage(locale: string, sp: SP, deps: VoxCallsDeps, now = new Date(), shell: boolean = VOX_APP_SHELL_SERVED) {
  const l = await requireVox(locale);
  const t = voxCallsT(l);
  const { userId, names, timeZone } = await account(l, deps);
  const q = listQuery(sp, now);
  const data = await deps.listCalls({ userId, period: q.period, cursor: q.cursor });
  return (
    <>
      <PageHead label={voxAccountHeadLabel(voxT(l), shell)} title={t("h1")} lede={t("lede")} />
      <AccountNav locale={l} current="calls" shell={shell} />
      <div className="vx-wrap vx-account__wrap">
        <CallLog data={data} locale={l} days={q.days} paged={q.cursor !== null} names={names} timeZone={timeZone} t={t} />
      </div>
    </>
  );
}

export async function renderCallPage(locale: string, id: string, deps: VoxCallsDeps, now = new Date(), shell: boolean = VOX_APP_SHELL_SERVED) {
  const l = await requireVox(locale);
  const t = voxCallsT(l);
  const { userId, names, timeZone } = await account(l, deps);
  if (!isUuid(id)) notFound();
  const call = await deps.getCall(userId, id);
  if (!call) notFound();
  return (
    <>
      <div className="vx-wrap vx-account__back">
        <TextLink href={voxCallsHref(l)}>{t("detail.back")}</TextLink>
      </div>
      <PageHead label={voxAccountHeadLabel(voxT(l), shell)} title={t("detail.h1", { when: voxDate(call.createdAt, l, timeZone) })} />
      <AccountNav locale={l} current="calls" shell={shell} />
      <div className="vx-wrap vx-account__wrap">
        <CallDetail call={call} locale={l} names={names} timeZone={timeZone} t={t} now={now} />
      </div>
    </>
  );
}
