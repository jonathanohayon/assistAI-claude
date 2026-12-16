// An unknown path under /compte (/fr/compte/nope). SERVER ONLY.
// Without compte/[...rest] it matched the vox root catch-all (../[...rest]) and got the PUBLIC
// 404, outside the shell. Here it gets the same gate as every real /compte page first:
//   signed out → the vox sign-in redirect (requireVoxAccount, the pages' own gate), so a 404
//                never tells a visitor which /compte paths exist;
//   signed in  → notFound(): compte/not-found.tsx, inside the shell.
// Real /compte routes are more specific than a catch-all and win (Next's route order;
// scripts/tests/vox-shell-errors.test.ts enumerates them).
import { notFound } from "next/navigation";

import { requireVox } from "../guard";
import { requireVoxAccount, type VoxAccountDeps } from "./account-source";

export async function renderAccountCatchAll(locale: string, deps: Pick<VoxAccountDeps, "userId">): Promise<never> {
  const l = await requireVox(locale);
  await requireVoxAccount(l, deps);
  notFound();
}
