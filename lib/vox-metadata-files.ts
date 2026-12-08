// The vox site's own metadata files, at these exact public paths on the vox
// host only: proxy.ts rewrites each to the same path under the vox tree
// (app/vox-site/sitemap.ts, app/vox-site/robots.txt/route.ts). Import-free:
// the proxy reads it on every request.
export const VOX_SITEMAP_FILE = "/sitemap.xml";
export const VOX_ROBOTS_FILE = "/robots.txt";
export const VOX_METADATA_FILES: readonly string[] = [VOX_SITEMAP_FILE, VOX_ROBOTS_FILE];
