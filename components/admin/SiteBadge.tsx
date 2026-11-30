// SITE8: the account's site, as a badge, wherever an admin acts on an account
// (the users list, the header shared by every /admin/users/[userId]/* page).
// Presentational only (no hooks): usable from server and client components.
// The label comes from the caller (lib/site-labels.ts siteLabel), so the
// messages are never bundled into a client page.

import type { Site } from "@/lib/sites";

const TONE: Readonly<Record<Site, string>> = {
  reception: "bg-violet-100 text-violet-800 ring-violet-200",
  vox: "bg-blue-100 text-blue-900 ring-blue-200",
  leads: "bg-amber-100 text-amber-900 ring-amber-200",
};

export function SiteBadge({ site, label }: { site: Site; label: string }) {
  return (
    <span
      data-site={site}
      title={`Site : ${label}`}
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${TONE[site]}`}
    >
      {label}
    </span>
  );
}
