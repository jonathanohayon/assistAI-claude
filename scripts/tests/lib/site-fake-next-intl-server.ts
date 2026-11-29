// Fake "next-intl/server" for site-render-harness.ts: the request locale is
// the one setRequestLocale was given, messages come from messages/<locale>.json.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("../../../", import.meta.url).pathname;
let locale = "fr";

export function setRequestLocale(l: string) {
  locale = l;
}

export async function getMessages() {
  return JSON.parse(readFileSync(join(ROOT, `messages/${locale}.json`), "utf8"));
}
