"use client";

// Moved from ./StyleSection.tsx (Q3, re-exported there): the developer fields draw it too, without a cycle.
/** The violet « ADMIN » badge (cf. app/[locale]/dashboard/config/shared-ui.tsx AdminBadge, size xs). */
export function AdminBadge({ label, title }: { label: string; title: string }) {
  return (
    <span
      data-vm-admin-badge
      title={title}
      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--vm-admin-bg)] px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wider text-[var(--vm-admin)]"
    >
      {label}
    </span>
  );
}
