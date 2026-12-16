// #671 OpenAI GPT-Live: the ADMIN screens' copy and their two pure display
// rules (VP 15/12). Browser-safe (imports only the shared cost formatter):
// the account page's switch and the reception « Moteur vocal » block read it;
// lib/gpt-live.ts re-exports the line for the server.
// ADMIN SCREENS ONLY: no tenant page imports this file
// (scripts/tests/gpt-live-ui.test.ts). No supplier voice name anywhere.

import { costKind, engineCostLabel, type AdminLocale } from "@/lib/admin-engine-cost";

/** The line under the switch, always visible (VP 15/12). */
export const GPT_LIVE_ADMIN_LINE: Record<"fr" | "en" | "he", string> = {
  fr: "Expérimental : deux voix seulement sur ce moteur (une féminine, une masculine, choisie d'après la voix du compte), phrases reformulées, pas d'hébreu, débit de parole non réglable.",
  en: "Experimental: only two voices on this engine (one female, one male, chosen from the account's voice), sentences rephrased, no Hebrew, speaking pace not adjustable.",
  he: "ניסיוני: רק שני קולות במנוע הזה (אחד נשי ואחד גברי, נבחר לפי הקול של החשבון), המשפטים מנוסחים מחדש, ללא עברית, קצב הדיבור אינו ניתן לכוונון.",
};

/** The account's GPT-Live state as the admin screens read it (GET /api/admin/users/[id]/engine `gptLive`). `cost` = an EngineCost. */
export type GptLiveBanner = {
  on: boolean;
  servable: boolean;
  reason?: "no_reception" | "language";
  cost: { usdPerMinute: number; source: string; kind?: string } | null;
};

/**
 * Does the call worker serve GPT-Live yet? FALSE until the worker pins
 * tamara-voice v0.5.0 and is released (before that, an account switched to
 * GPT-Live is served by OpenAI). While false, the account page's switch can't
 * be turned ON (it can still be turned off) and says so. A one-line PR flips
 * it after the worker release + its checks. A code constant, not an env.
 */
export const GPT_LIVE_SERVED = false;

/** The anchor of the account page's switch (the reception block's pointer links to it). */
export const GPT_LIVE_ANCHOR = "gpt-live";

export const GPT_LIVE_COPY = {
  name: "GPT-Live (expérimental)",
  /** After the price: the backend model is billed apart. */
  priceSuffix: "+ modèle de fond à part",
  switchLabel: "Les appels de ce compte passent par GPT-Live (expérimental)",
  /** While GPT_LIVE_SERVED is false (VP 15/12). */
  notServedYet: "Pas encore actif : en attente de la mise à jour du serveur vocal.",
  notServable: {
    language: "Indisponible : ce compte parle hébreu, et GPT-Live ne parle que français et anglais.",
    no_reception: "Indisponible : ce compte n'a pas la réception.",
  },
  saveError: {
    engine_language_unsupported: "Refusé : GPT-Live ne parle pas la langue de ce compte (français et anglais seulement).",
    voice_config_conflict: "Refusé : enregistrez d'abord les autres réglages de la voix, puis réessayez.",
    generic: (status: number) => `Le changement n'a pas été enregistré (erreur ${status}).`,
    network: "Le serveur ne répond pas : rien n'a changé.",
  },
  /** Under the reception « Moteur vocal » select, admin only. */
  pointer: "GPT-Live (expérimental) s'active sur la page du compte.",
  pointerLink: "Page du compte",
  notice: "Les appels de ce compte utilisent GPT-Live (réglé sur la page du compte).",
  leaving: "En enregistrant, ce compte quitte GPT-Live.",
} as const;

/**
 * GPT-Live's price on the admin screens: the server's `cost` through the
 * shared formatter ("compact"), then « + modèle de fond à part ». An unknown
 * figure (null / malformed) → « prix inconnu » ALONE (no suffix after it).
 */
export function gptLivePriceLabel(cost: unknown, locale: AdminLocale = "fr"): string {
  const label = engineCostLabel(cost ?? null, locale, "compact")!;
  return costKind(cost).kind === "unknown" ? label : `${label} ${GPT_LIVE_COPY.priceSuffix}`;
}

export type GptLiveUnderSelect = "pointer" | "notice" | "leaving";

/**
 * The ONE GPT-Live line under the reception « Moteur vocal » select (admin only):
 *   no state / no account viewed → none;
 *   GPT-Live off → the pointer to the account page's switch;
 *   on, the select = the SAVED option → the notice;
 *   on, the select changed since the last save → « leaving » (said at that moment).
 * `savedOption` = the option of the voice as last saved (re-read after each
 * save, with `gptLive`): after a save that left GPT-Live the state reads off
 * → the pointer, never a stale « leaving ».
 */
export function gptLiveUnderSelect(i: {
  gptLive: GptLiveBanner | null | undefined;
  asUserId: string | null | undefined;
  option: string;
  savedOption: string;
}): GptLiveUnderSelect | null {
  if (!i.gptLive || !i.asUserId) return null;
  if (!i.gptLive.on) return "pointer";
  return i.option === i.savedOption ? "notice" : "leaving";
}
