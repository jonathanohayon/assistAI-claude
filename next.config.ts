import createNextIntlPlugin from "next-intl/plugin";
import type { NextConfig } from "next";

const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

// Admin-only mock dashboard (app/[locale]/dashboard-preview/**): never indexed,
// whatever the status (404 for everyone but a signed-in admin, see its layout).
const NOINDEX_PATHS = [
  "/dashboard-preview/:path*",
  "/:locale(fr|en|he)/dashboard-preview/:path*",
];

// The locale-prefixed /{fr,en,he}/admin → /admin redirect lives in the proxy
// (proxy.ts adminRoute), per site: a next.config redirect runs before the
// proxy, on every host, and looped with the vox locale middleware
// (/admin → /fr/admin → /admin …). Vox has no admin: it answers 404 there.

const nextConfig: NextConfig = {
  // The app never uses next/image, so the Image Optimization API
  // (/_next/image) is switched off: it carried critical advisories
  // (GHSA-2464-fhr4-w9xw, GHSA-2xp9-vwfh-vxw4, GHSA-cjq9-62q9-8jv4). With
  // `unoptimized`, Next answers /_next/image with a 404 before reading any
  // parameter (measured on a built app, every host). Guarded by
  // scripts/tests/image-optimizer-off.test.ts.
  images: { unoptimized: true },
  async headers() {
    return NOINDEX_PATHS.map((source) => ({
      source,
      headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
    }));
  },
  experimental: {
    // OFF, explicitly: on Next 16.3+ the build-time filesystem cache is ON by
    // DEFAULT (node_modules/next/dist/docs/.../turbopackFileSystemCache.md:
    // "turbopackFileSystemCacheForBuild (default: true)"), so deleting the
    // flag would leave it on. On 09/12 a release served new markup with an
    // OLD stylesheet; a clean build of the same commit was correct. The
    // mechanism is NOT established (a warm cache on one machine did not
    // reproduce it): this removes one candidate, it is not the proven fix;
    // the protection is a live check of every release. An experimental
    // cache must not decide what production serves. Guarded by
    // scripts/tests/build-cache-off.test.ts.
    turbopackFileSystemCacheForBuild: false,
  },
};

export default withNextIntl(nextConfig);
