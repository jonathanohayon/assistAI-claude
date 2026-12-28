// The vox site's own browser icon (public/vox/icon/, made by
// scripts/vox-icon.mjs). Reception keeps app/icon.svg, which Next links on
// every page that names no icon of its own: the vox root layout names these.
//
// Pure and import-free: the proxy reads it too.
export const VOX_FAVICON = "/vox/icon/favicon.ico";

/** The vox root layout's `icons` metadata. The .ico names its size, so a browser that can draws the SVG. */
export const VOX_ICONS = {
  icon: [
    { url: VOX_FAVICON, sizes: "48x48", type: "image/x-icon" },
    { url: "/vox/icon/icon.svg", sizes: "any", type: "image/svg+xml" },
  ],
  apple: [{ url: "/vox/icon/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
};
