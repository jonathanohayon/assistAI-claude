import { notFound } from "next/navigation";

// Task G: an unknown path under a vox locale (/fr/does-not-exist on the vox
// host, rewritten to /vox-site/fr/does-not-exist) would otherwise match no
// vox route and fall to reception's app/[locale]/[...rest] (locale
// "vox-site") and its 404. Matching it here renders ../not-found.tsx inside
// the vox root layout. Real vox routes are more specific and win.
export default function VoxCatchAllNotFound() {
  notFound();
}
