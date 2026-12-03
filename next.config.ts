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
    // Turbopack FS cache pour `next build` : persiste les artefacts dans
    // .next/cache entre builds → 2e build divisé par ~3x sur Railway si
    // le dossier est préservé (Nixpacks le fait par défaut). Stable en
    // dev depuis Next 16.1, experimental en build.
    turbopackFileSystemCacheForBuild: true,
  },
};

export default withNextIntl(nextConfig);
