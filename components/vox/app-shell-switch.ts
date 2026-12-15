// #725: the signed-in area's left-rail app shell (components/vox/AppShell.tsx)
// is behind the server code constant VOX_APP_SHELL_SERVED (lib/vox-app-shell-switch.ts,
// server only). This module holds only what client and server share: a
// client file may import it.
// Off, every vox page renders exactly as before #725
// (scripts/tests/vox-app-shell.test.ts); on, the /compte pages render inside
// the shell. The value travels as a prop:
//   - app/vox-site/[locale]/layout.tsx (voxBodyFrame: the public chrome or not),
//   - app/vox-site/[locale]/compte/layout.tsx (voxAccountBody: the shell or not),
//   - components/vox/AccountNav.tsx (`shell`: no tabs inside the shell),
//   - the /compte PageHead label (voxAccountHeadLabel: none inside the shell).

/** The customer space's top segment under app/vox-site/[locale]/ (VOX_PATHS: /compte/...). */
export const VOX_ACCOUNT_SEGMENT = "compte";

/**
 * PM (1): the /compte pages' PageHead label (« Votre compte »): off, as
 * before; inside the shell, none (one title per page: the h1).
 */
export function voxAccountHeadLabel(t: (key: "account.rail") => string, shell: boolean): string | undefined {
  return shell ? undefined : t("account.rail");
}
