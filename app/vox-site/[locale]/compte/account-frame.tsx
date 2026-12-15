// #725: the /compte pages' body, by the server constant VOX_APP_SHELL_SERVED
// (lib/vox-app-shell-switch.ts). SERVER ONLY (the layout passes the reads).
//   off (shell null) → the page as is: exactly the pre-#725 tree;
//   on               → the page inside the app shell.
import type { ReactNode } from "react";

import { VoxAppShell, type VoxAppShellProps } from "@/components/vox/AppShell";

export function voxAccountBody(shell: Omit<VoxAppShellProps, "children"> | null, children: ReactNode): ReactNode {
  return shell ? <VoxAppShell {...shell}>{children}</VoxAppShell> : children;
}
