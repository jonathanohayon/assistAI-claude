// #725: the server switch of the vox signed-in app shell (components/vox/
// AppShell.tsx). Env VOX_APP_SHELL:
//   unset / anything but "on" = OFF (fail-closed): every vox page renders
//     exactly today's UI (the public header + main + footer, the /compte tabs
//     and the « Votre compte » label under the page head), no extra read;
//   "on" (any case, trimmed: the house spelling, lib/voice/engine-choice-switch.ts)
//     = the /compte pages render inside the shell. "1", "true", "yes" = OFF.
// SERVER ONLY: read at REQUEST time (never captured at module load) by the
// root vox layout, the /compte layout, the « Mes agents » deps and the
// /compte render functions' default; client components get the value as a
// PROP (AccountNav, AppShell, BodyChrome). No client file imports this module
// (scripts/tests/vox-app-shell.test.ts walks the client graph). Zero imports.
export function voxAppShellEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return (env.VOX_APP_SHELL ?? "").trim().toLowerCase() === "on";
}
