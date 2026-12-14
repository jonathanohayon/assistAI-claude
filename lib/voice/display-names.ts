// The customer-facing NAME of each catalogue voice (vox, VP 14/12): « Liat,
// voix féminine » instead of « Voix 1 », the same name on every engine page.
// DISPLAY ONLY: the stored choice stays the catalogue id (lib/voice/catalogue.ts);
// this map is keyed by that id, so removing a voice can never rename another.
// CLIENT-SAFE: no import, no supplier voice name (the catalogue's names stay
// server-side). Rules (scripts/tests/vox-voice-names.test.ts): one name per
// catalogue id; no two alike; never a supplier voice name, a team or founder
// name, Tamara, or the product name of a voice assistant; a retired id's name
// goes to VOICE_NAMES_RETIRED and is never given again.

export const VOICE_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  "voice-101": "Liat",
  "voice-102": "Noam",
  "voice-103": "Adam",
  "voice-104": "Shani",
  "voice-105": "Hugo",
  "voice-106": "Louis",
  "voice-107": "Gali",
  "voice-108": "Paul",
  "voice-109": "Tom",
  "voice-110": "Eli",
  "voice-111": "Judith",
  "voice-112": "Dana",
  "voice-113": "David",
  "voice-201": "Tali",
  "voice-202": "Daniel",
  "voice-203": "Samuel",
  "voice-204": "Simon",
  "voice-205": "Lucas",
  "voice-206": "Mila",
  "voice-207": "Carmel",
  "voice-208": "Yael",
  "voice-209": "Nathan",
  "voice-210": "Ines",
  "voice-211": "Ethan",
  "voice-212": "Ayala",
  "voice-213": "Gabriel",
  "voice-214": "Emma",
  "voice-215": "Raphael",
  "voice-216": "Alma",
  "voice-217": "Esther",
  "voice-218": "Anna",
  "voice-219": "Benjamin",
  "voice-220": "Elsa",
  "voice-221": "Ariel",
  "voice-222": "Omer",
  "voice-223": "Itai",
  "voice-224": "Amit",
  "voice-225": "Yair",
  "voice-226": "Rose",
  "voice-227": "Gil",
  "voice-228": "Jade",
  "voice-229": "Chloe",
  "voice-230": "Uri",
  "voice-301": "Max",
  "voice-302": "Zoe",
  "voice-303": "Oren",
  "voice-304": "Naomi",
  "voice-305": "Shira",
  "voice-306": "Oscar",
  "voice-307": "Sofia",
  "voice-308": "Victor",
  "voice-309": "Ella",
  "voice-310": "Joel",
  "voice-311": "Marc",
  "voice-312": "Margot",
  "voice-313": "Ronen",
  "voice-314": "Ilan",
  "voice-315": "Keren",
  "voice-316": "Robin",
  "voice-317": "Romy",
  "voice-318": "Sacha",
  "voice-319": "Theo",
  "voice-320": "Arthur",
  "voice-321": "Milo",
  "voice-322": "Nils",
  "voice-323": "Ivan",
  "voice-324": "Boaz",
  "voice-325": "Jonas",
  "voice-326": "Ruth",
  "voice-327": "Matteo",
  "voice-328": "Aaron",
};

/** Names of voices removed from the catalogue: never reused (empty today). */
export const VOICE_NAMES_RETIRED: readonly string[] = [];

/** A catalogue id's display name, or null for an id the map does not know. */
export function voiceDisplayName(id: string): string | null {
  return Object.prototype.hasOwnProperty.call(VOICE_DISPLAY_NAMES, id) ? VOICE_DISPLAY_NAMES[id] : null;
}
