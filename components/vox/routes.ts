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
  login: "/connexion",
  signup: "/inscription",
  legal: "/mentions-legales",
  privacy: "/confidentialite",
  terms: "/conditions",
  // V5: the customer space (behind the vox session). "newAgent" is the V6
  // wizard's path: until V6 it is not built, and /compte/agents/nouveau
  // falls through to the agent page, which 404s on an unknown id.
  agents: "/compte/agents",
  newAgent: "/compte/agents/nouveau",
  // V7: the call log and one call (behind the vox session).
  calls: "/compte/appels",
} as const;

export type VoxPath = keyof typeof VOX_PATHS;

export function voxHref(locale: VoxLocale, path: VoxPath): string {
  return `/${locale}${VOX_PATHS[path]}`;
}

/** One agent's settings page in the customer space (V5). */
export function voxAgentHref(locale: VoxLocale, id: string): string {
  return `${voxHref(locale, "agents")}/${encodeURIComponent(id)}`;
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
