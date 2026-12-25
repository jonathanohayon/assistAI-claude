// The app shell's rail re-reads after an agent mutation (#725 follow-up).
// The /compte layout renders the rail once; Next keeps a layout as is on a
// soft navigation, so after a create / rename / on-off / delete / test / a
// number claimed, the rail would show the old list until a hard reload. The
// fix: every mutation call site (the agent editor's store, the wizard's
// store) calls the function this context provides once the write SUCCEEDED;
// the shell (components/vox/AppShell.tsx VoxAppShell) provides it and
// re-reads ITS OWN data through a server action (compte/shell-actions.ts:
// the layout's same reads), never the page (a router refresh would re-render
// the wizard's page, which turns into « limit reached » once the trial's agent
// exists, unmounting the wizard mid-flow). The agent's page asks for more: refresh(true) also re-reads the page it is on
// and drops Next's copies of the others, so Back never shows the values of before a save. By the same server action, not
// router.refresh(): on a network cut that one RELOADS the page (what is typed, a new secret: lost), this one does nothing.
// No polling.
// Shell off: no provider, the default is a no-op (no request at all).
import { createContext, useContext } from "react";

import type { VoxShellAgent } from "./AppShell";

/** The rail's re-readable part: the agents and the plan line. */
export type VoxShellRail = { agents: VoxShellAgent[]; plan: string | null };

const NOOP = () => {};

export const VoxRailRefreshContext = createContext<(page?: boolean) => void>(NOOP);

/** The rail's refresh (a no-op outside the shell). Call it after a SUCCESSFUL agent write; `true`: the page too. */
export function useVoxRailRefresh(): (page?: boolean) => void {
  return useContext(VoxRailRefreshContext);
}

/**
 * The refresh: calls `read` (the server action) and hands its answer to `apply`. The LATEST call
 * wins (an older answer arriving after a newer one is dropped); a failed or empty read keeps the
 * rail as it is (fail-open). Returns the call's promise (tests await it; callers ignore it).
 */
export function voxRailRefresher(read: ((page?: boolean) => Promise<VoxShellRail | null>) | undefined, apply: (rail: VoxShellRail) => void): (page?: boolean) => Promise<void> {
  let latest = 0;
  return async (page) => {
    if (!read) return;
    const id = ++latest;
    let rail: VoxShellRail | null = null;
    try {
      rail = await (page ? read(true) : read());
    } catch {
      return;
    }
    if (rail && id === latest) apply(rail);
  };
}
