// V7: the "Appels" copy. Its own files (messages/vox/calls/<locale>.json),
// outside VOX_MESSAGES: the vox layout ships VOX_MESSAGES to the browser on
// EVERY vox page (public ones included), and this copy speaks of measured
// figures, which stay inside the customer space. Read on the server only;
// the pages are server components and pass strings.
import { createTranslator } from "next-intl";

import type { VoxLocale } from "@/components/vox/locales";
import en from "@/messages/vox/calls/en.json";
import fr from "@/messages/vox/calls/fr.json";

export const VOX_CALLS_MESSAGES = { fr, en } as const;

export function voxCallsT(locale: VoxLocale) {
  return createTranslator({ locale, messages: VOX_CALLS_MESSAGES[locale], namespace: "VoxCalls" });
}

export type VoxCallsT = ReturnType<typeof voxCallsT>;
