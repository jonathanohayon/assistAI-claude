"use client";
// The prerendered landings' support link, resolved at REQUEST time: the server
// prop (built at build time, possibly null) is the first paint; on mount the
// page asks /api/public/support-contact for the current link and uses it. A
// failed or malformed answer keeps the server's value. The answer comes from
// our own same-origin route (built by lib/support-contact.ts, the one builder);
// only an https URL is accepted. No number and no link builder live here.
import { useEffect, useState } from "react";

export type RuntimeSupport = { site: "reception" | "leads"; locale: string };

export function isSupportUrl(v: unknown): v is string {
  if (typeof v !== "string") return false;
  try {
    return new URL(v).protocol === "https:";
  } catch {
    return false;
  }
}

export function useRuntimeSupportUrl(initial: string | null, runtime?: RuntimeSupport): string | null {
  const [url, setUrl] = useState<string | null>(initial);
  const site = runtime?.site;
  const locale = runtime?.locale;
  useEffect(() => {
    if (!site || !locale) return;
    const ctl = new AbortController();
    fetch(`/api/public/support-contact?site=${site}&locale=${locale}`, { signal: ctl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { whatsappUrl?: unknown } | null) => {
        if (!j) return;
        if (j.whatsappUrl === null) setUrl(null);
        else if (isSupportUrl(j.whatsappUrl)) setUrl(j.whatsappUrl);
      })
      .catch(() => {});
    return () => ctl.abort();
  }, [site, locale]);
  return url;
}
