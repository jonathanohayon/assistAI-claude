// Fake "next-intl/server" for site-render-harness.ts: the request locale is
// the one setRequestLocale was given, messages come from messages/<locale>.json.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("../../../", import.meta.url).pathname;
let locale = "fr";

export function setRequestLocale(l: string) {
  locale = l;
}

// An explicit { locale } (getMessages({ locale }), as next-intl takes it) wins.
export async function getMessages(opts?: { locale?: string }) {
  return JSON.parse(readFileSync(join(ROOT, `messages/${opts?.locale ?? locale}.json`), "utf8"));
}
