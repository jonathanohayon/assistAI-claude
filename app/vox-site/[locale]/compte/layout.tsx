import { EmailUnverifiedGuard } from "@/components/vox/EmailUnverifiedGuard";
import { VoxMessagesScope } from "@/components/vox/MessagesScope";
import { VOX_APP_SHELL_SERVED } from "@/lib/vox-app-shell-switch";

import { voxSignOutAction } from "../auth-actions";
import { requireVox } from "../guard";
import { voxSessionEmail } from "../session-source";
import { voxAccountBody } from "./account-frame";
import { defaultVoxAccountDeps } from "./account-source";
import { defaultVoxBillingDeps } from "./billing-source";
import { voxShellRailAction } from "./shell-actions";
import { loadVoxShellRail, voxShellProps } from "./shell-source";

// The vox customer space (/compte/...), one layout for two jobs:
//   - J1: the customer space's client messages (components/vox/
//     client-messages.ts "account"). The root layout provides the public
//     scope only; every /compte page nests this one, so the account copy
//     never rides on a public page;
//   - #537's client backstop: an API 403 email_unverified sends the browser
//     to /<locale>/verification. The public vox pages are outside this
//     segment and never mount it.
// #725: with VOX_APP_SHELL_SERVED on (a server code constant, lib/vox-app-shell-switch.ts; off today), a third: the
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
  // The rail's reads, only with the shell on: the « Mes agents » reader (loadConnectorsPage) and the
  // billing page's account row (the plan line).
  // railAction: the same reads again after an agent write (shell-actions.ts; no polling).
  let shell = null;
  if (VOX_APP_SHELL_SERVED) {
    const { agents, plan } = await loadVoxShellRail(locale, defaultVoxAccountDeps, defaultVoxBillingDeps);
    shell = {
      ...voxShellProps(locale, agents, { email, plan }),
      signOutAction: voxSignOutAction.bind(null, locale),
      railAction: voxShellRailAction.bind(null, locale),
    };
  }
  return (
    <VoxMessagesScope locale={locale} scope="account">
      <EmailUnverifiedGuard site="vox" locale={locale} email={email} />
      {voxAccountBody(shell, children)}
    </VoxMessagesScope>
  );
}
