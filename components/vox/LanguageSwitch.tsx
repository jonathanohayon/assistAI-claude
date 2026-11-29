"use client";

// FR / EN switch for the footer: the same page in the other locale. The
// language names are written in their own language (lang attribute set).
import Link from "next/link";
import { usePathname } from "next/navigation";

import { VOX_LOCALES, type VoxLocale } from "./locales";
import { swapLocale } from "./routes";

const NAMES: Record<VoxLocale, string> = { fr: "Français", en: "English" };

export function LanguageSwitch({ locale, label }: { locale: VoxLocale; label: string }) {
  const pathname = usePathname();
  return (
    <nav aria-label={label} className="vx-foot__lang">
      {VOX_LOCALES.map((l) => (
        <Link
          key={l}
          href={swapLocale(pathname, l)}
          lang={l}
          hrefLang={l}
          aria-current={l === locale ? "true" : undefined}
        >
          {NAMES[l]}
        </Link>
      ))}
    </nav>
  );
}
