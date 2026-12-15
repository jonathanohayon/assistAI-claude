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
// exists, unmounting the wizard mid-flow). No polling.
// Shell off: no provider, the default is a no-op (no request at all).
import { createContext, useContext } from "react";

import type { VoxShellAgent } from "./AppShell";

/** The rail's re-readable part: the agents and the plan line. */
export type VoxShellRail = { agents: VoxShellAgent[]; plan: string | null };

const NOOP = () => {};

export const VoxRailRefreshContext = createContext<() => void>(NOOP);

/** The rail's refresh (a no-op outside the shell). Call it after a SUCCESSFUL agent write. */
export function useVoxRailRefresh(): () => void {
  return useContext(VoxRailRefreshContext);
}

/**
 * The refresh: calls `read` (the server action) and hands its answer to `apply`. The LATEST call
 * wins (an older answer arriving after a newer one is dropped); a failed or empty read keeps the
 * rail as it is (fail-open). Returns the call's promise (tests await it; callers ignore it).
 */
export function voxRailRefresher(read: (() => Promise<VoxShellRail | null>) | undefined, apply: (rail: VoxShellRail) => void): () => Promise<void> {
  let latest = 0;
  return async () => {
    if (!read) return;
    const id = ++latest;
    let rail: VoxShellRail | null = null;
    try {
      rail = await read();
    } catch {
      return;
    }
    if (rail && id === latest) apply(rail);
  };
}
