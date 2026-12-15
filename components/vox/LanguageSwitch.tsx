"use client";

// FR / EN switch: the same page in the other locale. The language names are
// written in their own language (lang attribute set). Two mounts:
//   - the public footer (components/vox/Shell.tsx): a <nav> landmark, as before;
//   - the app shell's account block (components/vox/AppShell.tsx, the rail and
//     the 390 drawer): a named group (`as="group"`), so the page keeps ONE
//     navigation landmark (the rail's).
import Link from "next/link";
import { usePathname } from "next/navigation";

import { VOX_LOCALES, type VoxLocale } from "./locales";
import { swapLocale } from "./routes";

const NAMES: Record<VoxLocale, string> = { fr: "Français", en: "English" };

export function LanguageSwitch({ locale, label, as = "nav", className }: { locale: VoxLocale; label: string; as?: "nav" | "group"; className?: string }) {
  const pathname = usePathname();
  const links = VOX_LOCALES.map((l) => (
    <Link
      key={l}
      href={swapLocale(pathname, l)}
      lang={l}
      hrefLang={l}
      aria-current={l === locale ? "true" : undefined}
    >
      {NAMES[l]}
    </Link>
  ));
  const cls = className ? `vx-foot__lang ${className}` : "vx-foot__lang";
  return as === "group" ? (
    <div role="group" aria-label={label} className={cls} data-lang-switch="">
      {links}
    </div>
  ) : (
    <nav aria-label={label} className={cls}>
      {links}
    </nav>
  );
}
