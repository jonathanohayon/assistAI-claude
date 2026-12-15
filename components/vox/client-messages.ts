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
// GATED copy (#692): a sub-namespace whose feature sits behind a server gate
// (VOX_GATED) is left out of every scope unless the caller passes that gate's
// value as on. The layout cannot know a page's gate, so it always ships the
// gated copy OFF; the page that computes the gate nests a provider with the
// gate on (app/vox-site/[locale]/page.tsx: the voice row of the try card).
// scripts/check-gated-messages.mjs proves it on the served HTML / RSC payload.
import { VOX_MESSAGES, type VoxMessages } from "./i18n";
import type { VoxLocale } from "./locales";

type Ns = keyof VoxMessages["Vox"];

export const VOX_CLIENT_SCOPES = {
  public: ["kit", "status", "testResult", "tryAgent", "listen"],
  auth: ["kit", "status", "auth"],
  account: ["kit", "status", "account", "testResult", "activate", "roles", "roleOption", "limits", "settings"],
} as const satisfies Record<string, readonly Ns[]>;

export type VoxClientScope = keyof typeof VOX_CLIENT_SCOPES;

/** What a vox client provider receives: some of the Vox namespaces. */
export type VoxClientMessages = { Vox: Partial<VoxMessages["Vox"]> };

/** Each gate's copy: a dotted path in the catalogue that reaches the client only with its gate on. */
export const VOX_GATED = {
  /** #669's voice row (page.tsx `voiceTry`: PUBLIC_AGENT_TEST + the sample + VOICE_TRY + fr/en). */
  voiceTry: "Vox.tryAgent.voice",
} as const;

export type VoxClientGates = { [G in keyof typeof VOX_GATED]?: boolean };

/**
 * `messages` without the path of every gate that is not on (`{ "A.b.c": false }`
 * drops messages.A.b.c). Only the objects on a dropped path are copied; every
 * other branch is the input's own object, and with every gate on the input
 * itself comes back (so the gate-on messages are today's, unchanged).
 */
export function withoutGated<T extends object>(messages: T, gates: Readonly<Record<string, boolean>>): T {
  let out = messages;
  for (const [dotted, on] of Object.entries(gates)) {
    if (on) continue;
    const keys = dotted.split(".");
    const drop = (node: unknown, i: number): unknown => {
      if (typeof node !== "object" || node === null || !(keys[i] in node)) return node;
      const copy: Record<string, unknown> = { ...(node as Record<string, unknown>) };
      if (i === keys.length - 1) delete copy[keys[i]];
      else copy[keys[i]] = drop(copy[keys[i]], i + 1);
      return copy;
    };
    out = drop(out, 0) as T;
  }
  return out;
}

/** The Vox namespaces of one scope, and nothing else; gated copy only for the gates passed as on. */
export function voxClientMessages(locale: VoxLocale, scope: VoxClientScope, gates: VoxClientGates = {}): VoxClientMessages {
  const all = VOX_MESSAGES[locale].Vox;
  const picked: Partial<VoxMessages["Vox"]> = {};
  for (const ns of VOX_CLIENT_SCOPES[scope] as readonly Ns[]) Object.assign(picked, { [ns]: all[ns] });
  const byPath = Object.fromEntries(Object.entries(VOX_GATED).map(([g, p]) => [p, gates[g as keyof typeof VOX_GATED] === true]));
  return withoutGated({ Vox: picked }, byPath);
}
