// #725: the /compte layout's frame, by the code switch VOX_APP_SHELL
// (components/vox/app-shell-switch.ts). SERVER ONLY (the layout passes the reads).
//   off → exactly the pre-#725 tree: the account messages scope, #537's
//         EmailUnverifiedGuard, the page (its tabs under its head);
//   on  → the same scope and guard, the page inside the app shell.
import type { ReactNode } from "react";

import { VoxAppShell, type VoxAppShellProps } from "@/components/vox/AppShell";
import { EmailUnverifiedGuard } from "@/components/vox/EmailUnverifiedGuard";
import type { VoxLocale } from "@/components/vox/locales";
import { VoxMessagesScope } from "@/components/vox/MessagesScope";

export function voxAccountFrame({
  locale,
  email,
  shell,
  children,
}: {
  locale: VoxLocale;
  email: string | null;
  /** The shell's props (switch on), or null (switch off: today's tree). */
  shell: Omit<VoxAppShellProps, "children"> | null;
  children: ReactNode;
}) {
  return (
    <VoxMessagesScope locale={locale} scope="account">
      <EmailUnverifiedGuard site="vox" locale={locale} email={email} />
      {shell ? <VoxAppShell {...shell}>{children}</VoxAppShell> : children}
    </VoxMessagesScope>
  );
}
