// The real files the app serves at a public path outside /_next: everything
// in public/ and the app-root metadata files (app/icon.svg). The proxy uses
// it on the vox site, where a file-looking path that is NOT one of these
// answers 404 instead of falling through to reception's page tree.
// A test (scripts/tests/vox-file-paths.test.ts) keeps this list equal to
// the files on disk, so a new public file cannot be forgotten.
//
// Pure: no fs read (the proxy runs on every request).
export const PUBLIC_FILES: ReadonlySet<string> = new Set([
  "/file.svg",
  "/globe.svg",
  "/next.svg",
  "/window.svg",
  "/videos/hero-bg-960.mp4",
  "/videos/hero-bg-poster.jpg",
  "/icon.svg",
]);

/** True for a real public file, or a Next internal path (/_next/…, /__nextjs…). */
export function isServedFilePath(pathname: string): boolean {
  if (pathname.startsWith("/_next/") || pathname.startsWith("/__nextjs")) return true;
  return PUBLIC_FILES.has(pathname);
}
