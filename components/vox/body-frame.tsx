// #725: the root vox layout's body chrome, by the server constant VOX_APP_SHELL_SERVED
// (lib/vox-app-shell-switch.ts, passed in as `shell`). SERVER (no hook here).
//   off → exactly the pre-#725 tree: header, <main id={VOX_MAIN_ID}>, footer;
//   on  → VoxBodyChrome: the same on every public page; on a /compte page the
//         children only (the /compte layout draws the app shell and its main).
import type { ReactNode } from "react";

import { VoxBodyChrome } from "./BodyChrome";
import { VOX_MAIN_ID } from "./shell-ids";

export function voxBodyFrame(shell: boolean, { header, footer, children }: { header: ReactNode; footer: ReactNode; children: ReactNode }) {
  if (shell) {
    return (
      <VoxBodyChrome header={header} footer={footer}>
        {children}
      </VoxBodyChrome>
    );
  }
  return (
    <>
      {header}
      <main id={VOX_MAIN_ID}>{children}</main>
      {footer}
    </>
  );
}
