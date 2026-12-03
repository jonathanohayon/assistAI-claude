// The landing's photos (J1): the variants scripts/vox-images.mjs generated
// once into public/vox/ (the image optimizer is off, #509). Same-origin
// files only (CSP img-src 'self'). scripts/tests/vox-photos.test.ts checks
// this list against the files on disk and lib/public-files.ts.
export const VOX_PHOTO_FORMATS = [
  { ext: "avif", type: "image/avif" },
  { ext: "webp", type: "image/webp" },
  { ext: "jpg", type: "image/jpeg" },
] as const;

/** widths: the generated variants; size: the largest variant (its width/height attributes = the aspect ratio). */
export const VOX_PHOTOS = {
  phone: { widths: [400, 600], size: [600, 885] },
  meeting: { widths: [640, 1280], size: [1280, 714] },
  handsfree: { widths: [640, 1280], size: [1280, 714] },
  walking: { widths: [640, 928], size: [928, 1152] },
} as const satisfies Record<string, { widths: readonly number[]; size: readonly [number, number] }>;

export type VoxPhotoName = keyof typeof VOX_PHOTOS;

export function voxPhotoPath(name: VoxPhotoName, width: number, ext: (typeof VOX_PHOTO_FORMATS)[number]["ext"]): string {
  return `/vox/${name}-${width}.${ext}`;
}

/** Every public path the photos use (the files on disk, test-checked). */
export function voxPhotoFiles(): string[] {
  return (Object.keys(VOX_PHOTOS) as VoxPhotoName[]).flatMap((n) => VOX_PHOTOS[n].widths.flatMap((w) => VOX_PHOTO_FORMATS.map((f) => voxPhotoPath(n, w, f.ext))));
}
