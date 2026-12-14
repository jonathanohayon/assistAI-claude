// #671 OpenAI GPT-Live: the ADMIN screens' copy (VP 15/12). Browser-safe (no
// import): the account page's switch and the reception « Moteur vocal »
// block read it; lib/gpt-live.ts re-exports the line for the server.
// ADMIN SCREENS ONLY: no tenant page imports this file
// (scripts/tests/gpt-live-ui.test.ts). No supplier voice name anywhere.

/** The line under the switch, always visible (VP 15/12). */
export const GPT_LIVE_ADMIN_LINE: Record<"fr" | "en" | "he", string> = {
  fr: "Expérimental : deux voix seulement sur ce moteur (une féminine, une masculine, choisie d'après la voix du compte), phrases reformulées, pas d'hébreu.",
  en: "Experimental: only two voices on this engine (one female, one male, chosen from the account's voice), sentences rephrased, no Hebrew.",
  he: "ניסיוני: רק שני קולות במנוע הזה (אחד נשי ואחד גברי, נבחר לפי הקול של החשבון), המשפטים מנוסחים מחדש, ללא עברית.",
};

/** The account's GPT-Live state as the admin screens read it (GET /api/admin/users/[id]/engine `gptLive`). `cost` = an EngineCost. */
export type GptLiveBanner = {
  on: boolean;
  servable: boolean;
  reason?: "no_reception" | "language";
  cost: { usdPerMinute: number; source: string; kind?: string } | null;
};

/** The anchor of the account page's switch (the reception block's pointer links to it). */
export const GPT_LIVE_ANCHOR = "gpt-live";

export const GPT_LIVE_COPY = {
  name: "GPT-Live (expérimental)",
  /** After the price: the backend model is billed apart. */
  priceSuffix: "+ modèle de fond à part",
  switchLabel: "Les appels de ce compte passent par GPT-Live (expérimental)",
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
