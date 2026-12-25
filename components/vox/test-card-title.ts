// The live test card's title, from the card's OWN words (components/voice-module/test-messages.ts): a page that sends
// someone to the card quotes what is written on it. Read on the server, handed down as a string.
import { TEST_CARD_MESSAGES } from "../voice-module/test-messages";
import type { VoxLocale } from "./locales";

export function voxTestCardTitle(locale: VoxLocale): string {
  return TEST_CARD_MESSAGES[locale].title;
}
