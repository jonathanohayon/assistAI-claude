// #725: the switch of the vox signed-in app shell (components/vox/AppShell.tsx):
// a CODE constant (VP: no Railway env), in this ONE server-side module.
//   false = every vox page renders exactly today's UI (the public header +
//     main + footer, the /compte tabs and the « Votre compte » label), no
//     extra read;
//   true  = the /compte pages render inside the shell.
// Read ONLY on the server (the root vox layout, the /compte layout, the
// « Mes agents » deps, the /compte render functions' default); client
// components get the value as a PROP (AccountNav, AppShell, BodyChrome). No
// client file imports this module (scripts/tests/vox-app-shell.test.ts walks
// the client graph). Zero imports. Turning it on = the one line below + its
// pin in scripts/tests/vox-app-shell.test.ts.
export const VOX_APP_SHELL_SERVED: boolean = false;

/**
 * For the browser harness: this module's path from the repo root and the exact OFF / ON source lines
 * (built from parts, so the OFF line appears ONCE in this file: the constant's own line).
 */
export const VOX_APP_SHELL_SOURCE = "lib/vox-app-shell-switch.ts";
const LINE = (value: boolean) => `export const ${"VOX_APP_SHELL_SERVED"}: boolean = ${value};`;
export const VOX_APP_SHELL_OFF_LINE = LINE(false);
export const VOX_APP_SHELL_ON_LINE = LINE(true);

/**
 * The harness's throwaway shell-ON copy: this module's source with the OFF line flipped to ON. Throws
 * unless the OFF line appears exactly once (a moved or renamed constant fails loudly, never silently off).
 */
export function voxAppShellFlippedOn(source: string): string {
  const parts = source.split(VOX_APP_SHELL_OFF_LINE);
  if (parts.length !== 2) throw new Error(`${VOX_APP_SHELL_SOURCE}: expected exactly one « ${VOX_APP_SHELL_OFF_LINE} », found ${parts.length - 1}`);
  return parts.join(VOX_APP_SHELL_ON_LINE);
}
