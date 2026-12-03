// The "Leads" next-intl namespace, in messages/leads/<locale>.json (not in
// today's messages/<locale>.json, which travel to the browser with today's
// dashboard). Server-side only for now: the shell has no client component.
import { createTranslator } from "next-intl";

import en from "@/messages/leads/en.json";
import fr from "@/messages/leads/fr.json";
import he from "@/messages/leads/he.json";

import type { LeadsLocale } from "./locales";

export const LEADS_MESSAGES = { fr, he, en } as const;

/** Server-side translator over the Leads namespace (no request config read). */
export function leadsT(locale: LeadsLocale) {
  return createTranslator({ locale, messages: LEADS_MESSAGES[locale], namespace: "Leads" });
}
