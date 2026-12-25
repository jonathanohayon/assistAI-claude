// Public paths of the vox site, as the visitor sees them on vox.aitamara.com
// (SITE5 rewrites /<locale>/... to /vox-site/<locale>/...). Only the home
// exists in V0; the others land with V2 (pricing, how it works), V3 (help,
// legal) and V4 (sign-in, sign-up). One map, so they move together.
import type { VoxLocale } from "./locales";

export const VOX_PATHS = {
  home: "",
  how: "/fonctionnement",
  pricing: "/tarifs",
  help: "/aide",
  // V10: the non-developer start page, under the help.
  start: "/aide/demarrer",
  login: "/connexion",
  signup: "/inscription",
  // V4: the account pages around sign-in. The reset page's path is NOT here:
  // it is lib/password-reset/policy.ts RESET_PASSWORD_PATH (the e-mail link).
  forgot: "/mot-de-passe-oublie",
  verify: "/verification",
  legal: "/mentions-legales",
  privacy: "/confidentialite",
  terms: "/conditions",
  // V5: the customer space (behind the vox session). "newAgent" is the V6
  // wizard (app/vox-site/[locale]/compte/agents/nouveau, a static segment
  // that wins over [id]).
  agents: "/compte/agents",
  newAgent: "/compte/agents/nouveau",
  // The account's billing page; the vox HYP payment return lands there too
  // (lib/site-paths.ts accountBillingPath).
  billing: "/compte/facturation",
  // V7: the call log and one call (behind the vox session).
  calls: "/compte/appels",
  // V8: the account's own settings (profile, password, language, deletion).
  settings: "/compte/parametres",
} as const;

export type VoxPath = keyof typeof VOX_PATHS;

export function voxHref(locale: VoxLocale, path: VoxPath): string {
  return `/${locale}${VOX_PATHS[path]}`;
}

/** One agent's settings page in the customer space (V5). */
export function voxAgentHref(locale: VoxLocale, id: string): string {
  return `${voxHref(locale, "agents")}/${encodeURIComponent(id)}`;
}

/** The live test card's place on the agent's page (« Tester en direct »): components/vox/anchor-focus.ts moves there. */
export const VOX_LIVE_TEST_ANCHOR = "vx-live-test";

/** The agent's page, opened at its live test card. */
export function voxLiveTestHref(locale: VoxLocale, id: string): string {
  return `${voxAgentHref(locale, id)}#${VOX_LIVE_TEST_ANCHOR}`;
}

/** V6: the wizard resumed at its number step for an agent left before its number. */
export function voxResumeHref(locale: VoxLocale, id: string): string {
  return `${voxHref(locale, "newAgent")}?agent=${encodeURIComponent(id)}`;
}

/** V7: the call log (customer space). */
export function voxCallsHref(locale: VoxLocale): string {
  return voxHref(locale, "calls");
}

/** V7: one call of the log. */
export function voxCallHref(locale: VoxLocale, id: string): string {
  return `${voxHref(locale, "calls")}/${encodeURIComponent(id)}`;
}

/** The same path in another locale: swaps the first locale segment. */
export function swapLocale(pathname: string | null, to: VoxLocale): string {
  const segment = /\/(fr|en)(?=\/|$)/;
  if (!pathname || !segment.test(pathname)) return `/${to}`;
  return pathname.replace(segment, `/${to}`);
}
