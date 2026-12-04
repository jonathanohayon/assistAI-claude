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

type Tree = { [k: string]: string | Tree };
const pick = (o: string | Tree | undefined, dotted: string) =>
  dotted.split(".").filter(Boolean).reduce<string | Tree | undefined>((x, k) => (x && typeof x === "object" ? x[k] : undefined), o);

/** getTranslations({ locale, namespace }): plain keys and {name} values over messages/<locale>.json. */
export async function getTranslations(opts: { locale?: string; namespace?: string } = {}) {
  const all = JSON.parse(readFileSync(join(ROOT, `messages/${opts.locale ?? locale}.json`), "utf8")) as Tree;
  const ns = pick(all, opts.namespace ?? "");
  return (key: string, values: Record<string, string | number> = {}) => {
    const v = pick(ns, key);
    if (typeof v !== "string") throw new Error(`fake getTranslations: no message ${opts.namespace}.${key}`);
    return v.replace(/\{(\w+)\}/g, (m, n: string) => (n in values ? String(values[n]) : m));
  };
}

type Tree = { [k: string]: string | Tree };
const pick = (o: string | Tree | undefined, dotted: string) =>
  dotted.split(".").filter(Boolean).reduce<string | Tree | undefined>((x, k) => (x && typeof x === "object" ? x[k] : undefined), o);

/** getTranslations({ locale, namespace }): plain keys and {name} values over messages/<locale>.json. */
export async function getTranslations(opts: { locale?: string; namespace?: string } = {}) {
  const all = JSON.parse(readFileSync(join(ROOT, `messages/${opts.locale ?? locale}.json`), "utf8")) as Tree;
  const ns = pick(all, opts.namespace ?? "");
  return (key: string, values: Record<string, string | number> = {}) => {
    const v = pick(ns, key);
    if (typeof v !== "string") throw new Error(`fake getTranslations: no message ${opts.namespace}.${key}`);
    return v.replace(/\{(\w+)\}/g, (m, n: string) => (n in values ? String(values[n]) : m));
  };
}
