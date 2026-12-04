// The "Vox" next-intl namespace. It lives in messages/vox/<locale>.json, not
// in messages/<locale>.json: today's site ships its message files to the
// browser (the dashboard provides the full set), so the vox copy must not
// travel with them, and today's files stay untouched.
import { createTranslator } from "next-intl";

import en from "@/messages/vox/en.json";
import fr from "@/messages/vox/fr.json";

import type { VoxLocale } from "./locales";

export const VOX_MESSAGES = { fr, en } as const;
export type VoxMessages = (typeof VOX_MESSAGES)["fr"];

/** The WHOLE Vox catalogue (tests). A page hands its client only one scope: client-messages.ts. */
export function voxMessages(locale: VoxLocale): VoxMessages {
  return VOX_MESSAGES[locale];
}

/** Server-side translator over the Vox namespace (no request config read). */
export function voxT(locale: VoxLocale) {
  return createTranslator({ locale, messages: VOX_MESSAGES[locale], namespace: "Vox" });
}
