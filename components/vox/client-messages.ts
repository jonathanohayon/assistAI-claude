// The vox messages a page hands to its CLIENT components, by page kind.
// A client provider's messages travel in the page's HTML (the RSC payload),
// so each kind gets only the top-level Vox namespaces its client components
// read; server-rendered strings stay on the server (voxT). Before J1 every
// vox page carried the whole catalogue (auth strings on the landing).
//   public   the landing, /fonctionnement, /tarifs, /aide (the layout's scope):
//            the kit (Toast, Pill, CopyField, Switch, Dialog) + status (the
//            404 / error pages, StatusPage.tsx; every scope repeats it, as a
//            boundary may render under any of them) + the landing's flagged
//            hero blocks (J3): testResult (the test sentences, shared with
//            the account), tryAgent (the tester), listen (the player)
//   auth     the sign-in / sign-up / reset / verify pages (auth-render.tsx)
//   account  /compte/** (compte/layout.tsx); testResult = the test
//            sentences the agent page and the wizard show
// A nested provider REPLACES the outer messages (use-intl), so each scope
// repeats the kit. scripts/tests/vox-messages-scope.test.ts checks every
// client component's namespaces against the scope that renders it.
import { VOX_MESSAGES, type VoxMessages } from "./i18n";
import type { VoxLocale } from "./locales";

type Ns = keyof VoxMessages["Vox"];

export const VOX_CLIENT_SCOPES = {
  public: ["kit", "status", "testResult", "tryAgent", "listen"],
  auth: ["kit", "status", "auth"],
  account: ["kit", "status", "account", "testResult", "activate", "roles", "limits", "settings"],
} as const satisfies Record<string, readonly Ns[]>;

export type VoxClientScope = keyof typeof VOX_CLIENT_SCOPES;

/** What a vox client provider receives: some of the Vox namespaces. */
export type VoxClientMessages = { Vox: Partial<VoxMessages["Vox"]> };

/** The Vox namespaces of one scope, and nothing else. */
export function voxClientMessages(locale: VoxLocale, scope: VoxClientScope): VoxClientMessages {
  const all = VOX_MESSAGES[locale].Vox;
  const picked: Partial<VoxMessages["Vox"]> = {};
  for (const ns of VOX_CLIENT_SCOPES[scope] as readonly Ns[]) Object.assign(picked, { [ns]: all[ns] });
  return { Vox: picked };
}
