import type { Metadata } from "next";

/** A vox page's metadata: its own title and description, and noindex until launch (T1). */
export function voxPageMetadata(title: string, description: string): Metadata {
  return { title, description, robots: { index: false, follow: false } };
}
