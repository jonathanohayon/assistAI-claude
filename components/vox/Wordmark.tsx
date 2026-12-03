// The vox wordmark (C3 .mark), set in type, no logo image. A skin slot
// (components/vox/skin): an animated mark replaces this export there.
import Link from "next/link";

import { voxT } from "./i18n";
import type { VoxLocale } from "./locales";
import { voxHref } from "./routes";

export function Wordmark({ locale }: { locale: VoxLocale }) {
  const t = voxT(locale);
  return (
    <Link className="vx-mark" href={voxHref(locale, "home")} aria-label={t("shell.homeLabel")}>
      Vox Tamara
    </Link>
  );
}
