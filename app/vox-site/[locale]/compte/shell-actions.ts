"use server";

// The app shell's rail re-read (components/vox/rail-refresh.ts): called by
// the shell after every successful agent write (create, rename, on / off,
// delete, test, a number claimed), bound to the page's locale by the /compte
// layout. The SAME reads as the layout's render (shell-source.ts
// loadVoxShellRail): the session's own account only (no id travels from the
// browser), fail-open. A server action is a public endpoint: with the shell
// off, or off the vox site, or with a locale that is not vox's, it reads
// nothing and answers null (the rail keeps what it shows).
import type { VoxShellRail } from "@/components/vox/rail-refresh";
import { VOX_APP_SHELL_SERVED } from "@/lib/vox-app-shell-switch";

import { requireVox } from "../guard";
import { defaultVoxAccountDeps } from "./account-source";
import { defaultVoxBillingDeps } from "./billing-source";
import { loadVoxShellRail } from "./shell-source";

export async function voxShellRailAction(locale: string): Promise<VoxShellRail | null> {
  if (!VOX_APP_SHELL_SERVED) return null;
  const l = await requireVox(locale);
  return loadVoxShellRail(l, defaultVoxAccountDeps, defaultVoxBillingDeps);
}
