"use client";

// The header's « Fonctionnement » (VP 14/12): on the home it lands on the
// three steps (its anchor, same page); elsewhere it opens /fonctionnement.
// The decision is home-nav.ts voxNavHowHref (pure, tested).
import Link from "next/link";
import { usePathname } from "next/navigation";

import { voxNavHowHref } from "./home-nav";
import type { VoxLocale } from "./locales";

export function NavHowLink({ locale, label }: { locale: VoxLocale; label: string }) {
  const pathname = usePathname();
  return <Link href={voxNavHowHref(locale, pathname)}>{label}</Link>;
}
