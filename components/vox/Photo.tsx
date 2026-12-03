// Photo (J1): one of the landing's pre-generated photos (photos.ts) as a
// <picture>: AVIF, then WebP, then the JPEG <img>, each with its widths and
// the layout's `sizes`. Explicit width/height = the aspect ratio, so nothing
// shifts while it loads. Lazy unless it is the hero's (`priority`).
// Plain <img>: the app does not use next/image (the optimizer is off, #509).
import { VOX_PHOTO_FORMATS, VOX_PHOTOS, voxPhotoPath, type VoxPhotoName } from "./photos";

export function Photo({ name, alt, sizes, priority = false }: { name: VoxPhotoName; alt: string; sizes: string; priority?: boolean }) {
  const p = VOX_PHOTOS[name];
  const set = (ext: (typeof VOX_PHOTO_FORMATS)[number]["ext"]) => p.widths.map((w) => `${voxPhotoPath(name, w, ext)} ${w}w`).join(", ");
  const [width, height] = p.size;
  return (
    <picture className="vx-photo">
      {VOX_PHOTO_FORMATS.slice(0, -1).map((f) => (
        <source key={f.ext} type={f.type} srcSet={set(f.ext)} sizes={sizes} />
      ))}
      {/* eslint-disable-next-line @next/next/no-img-element -- next/image is not used (optimizer off, #509) */}
      <img
        className="vx-photo__img"
        src={voxPhotoPath(name, p.widths[p.widths.length - 1], "jpg")}
        srcSet={set("jpg")}
        sizes={sizes}
        width={width}
        height={height}
        alt={alt}
        loading={priority ? "eager" : "lazy"}
        decoding="async"
        fetchPriority={priority ? "high" : undefined}
      />
    </picture>
  );
}
