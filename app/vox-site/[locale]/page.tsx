import type { Metadata } from "next";

import { requireVox } from "./guard";

// PLACEHOLDER: V0 replaces it with the real vox home.
// Metadata is guarded too: Next resolves a page's metadata even when the
// layout answers 404, so a static `metadata` would leak the title into the
// 404 payload of a direct /vox-site request.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  await requireVox((await params).locale);
  return { title: "Vox Tamara", robots: { index: false, follow: false } };
}

export default async function VoxHome({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  // The layout guards already; the page guards too so it never renders alone.
  await requireVox((await params).locale);
  return <h1>Vox Tamara</h1>;
}
