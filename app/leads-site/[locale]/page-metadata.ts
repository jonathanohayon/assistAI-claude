import type { Metadata } from "next";

/** A leads page's metadata: its own title and description, and noindex until launch. */
export function leadsPageMetadata(title: string, description: string): Metadata {
  return { title, description, robots: { index: false, follow: false } };
}
