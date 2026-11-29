// T1: the site a page request belongs to, as resolved by proxy.ts.
//
// The proxy (SITE3/SITE5) resolves the site from the host, deletes any
// incoming `x-tamara-site` header and sets its own on the request. This helper
// only reads that header back. Absent or invalid → "reception", which is what
// every request is today.
//
// Server only: headers() is a request-time API, so a page or layout that calls
// currentSite() renders dynamically. Today's root layouts therefore do NOT call
// it (they prerender statically and pass "reception" themselves); only the vox
// tree (app/vox-site), which is per-request anyway, does.
import { headers } from "next/headers";

import { isSite, type Site } from "./sites";

export const SITE_HEADER = "x-tamara-site";

/** The validated site of a header value: anything but a known site → "reception". */
export function siteFromHeaderValue(value: string | null | undefined): Site {
  return isSite(value) ? value : "reception";
}

/** The site of the current request (proxy header), "reception" by default. */
export async function currentSite(): Promise<Site> {
  return siteFromHeaderValue((await headers()).get(SITE_HEADER));
}
