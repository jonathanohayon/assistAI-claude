import { VOX_APP_SHELL } from "@/components/vox/app-shell-switch";

import { voxSignOutAction } from "../auth-actions";
import { requireVox } from "../guard";
import { voxSessionEmail } from "../session-source";
import { voxAccountFrame } from "./account-frame";
import { defaultVoxAccountDeps } from "./account-source";
import { loadVoxShellAgents, VoxShellAccount, voxShellProps } from "./shell-source";

// The vox customer space (/compte/...), one layout for two jobs:
//   - J1: the customer space's client messages (components/vox/
//     client-messages.ts "account"). The root layout provides the public
//     scope only; every /compte page nests this one, so the account copy
//     never rides on a public page;
//   - #537's client backstop: an API 403 email_unverified sends the browser
//     to /<locale>/verification. The public vox pages are outside this
//     segment and never mount it.
// #725: with VOX_APP_SHELL on (a code constant, off today), a third: the
// left-rail app shell around every /compte page (account-frame.tsx); off, the
// tree is exactly the pre-#725 one and no extra read happens.
export default async function VoxAccountLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const locale = await requireVox((await params).locale);
  const email = await voxSessionEmail();
  // The rail's agents: the « Mes agents » reader (loadConnectorsPage), read only with the shell on.
  const shell = VOX_APP_SHELL
    ? voxShellProps(
        locale,
        await loadVoxShellAgents(locale, await defaultVoxAccountDeps()),
        <VoxShellAccount locale={locale} email={email} signOutAction={voxSignOutAction.bind(null, locale)} />,
      )
    : null;
  return voxAccountFrame({ locale, email, shell, children });
}
