// #725: the signed-in area's left-rail app shell (components/vox/AppShell.tsx),
// STRUCTURE ONLY until the sketch is approved. A CODE constant, not an env
// switch (the pattern of sample-agent.ts VOX_SAMPLE_AGENT_LIVE): off, every
// vox page renders exactly as before #725 (the public header + main + footer,
// the /compte tabs under the page head; scripts/tests/vox-app-shell.test.ts);
// on, the /compte pages render inside the shell instead. Read by:
//   - app/vox-site/[locale]/layout.tsx (voxBodyFrame: the public chrome or not),
//   - app/vox-site/[locale]/compte/layout.tsx (voxAccountFrame: the shell or not),
//   - components/vox/AccountNav.tsx (the tabs: none inside the shell),
//   - the /compte PageHead label (voxAccountHeadLabel: none inside the shell).
// Import-free on purpose: a client file may read it.
export const VOX_APP_SHELL: boolean = false;

/** The customer space's top segment under app/vox-site/[locale]/ (VOX_PATHS: /compte/...). */
export const VOX_ACCOUNT_SEGMENT = "compte";

/**
 * PM (1): the /compte pages' PageHead label (« Votre compte »): off, as
 * before; inside the shell, none (one title per page: the h1).
 */
export function voxAccountHeadLabel(t: (key: "account.rail") => string, shell: boolean = VOX_APP_SHELL): string | undefined {
  return shell ? undefined : t("account.rail");
}
