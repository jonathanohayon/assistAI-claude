// The vox site's /robots.txt. Reached only through proxy.ts (a vox-host
// /robots.txt is rewritten to /vox-site/robots.txt; a direct /vox-site
// request answers 404 there). A route handler, not a robots.ts metadata
// file: Next only takes robots.ts at the app root, which would serve every
// host, and reception has no robots.txt. Body: ../sitemap-source.ts.
import { currentSite } from "@/lib/site-from-headers";

import { voxRobotsTxt } from "../sitemap-source";

// Per request: headers() (the site header) makes it dynamic, so SITE_HOSTS
// is read at request time, never frozen at build.
export async function GET(): Promise<Response> {
  const body = voxRobotsTxt(await currentSite());
  if (body === null) return new Response(null, { status: 404 });
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8" } });
}
