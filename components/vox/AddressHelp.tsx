// After a refused address: the help's « accepted addresses », in a new tab (what was typed stays here).
import { useTranslations } from "next-intl";

import { addressHelpWanted } from "@/lib/connectors/client/wizard-url";

import type { VoxLocale } from "./locales";
import { voxHref } from "./routes";

/** `reason`: the address's problem; nothing for one the help doesn't answer. */
export function AddressHelp({ locale, reason }: { locale: VoxLocale; reason: string | null | undefined }) {
  const t = useTranslations("Vox.account.wizard.details");
  if (!addressHelpWanted(reason)) return null;
  return (
    <>
      {" "}
      <a className="vx-lnk" href={`${voxHref(locale, "help")}#address`} target="_blank" rel="noopener noreferrer" data-address-help="">
        {t("addressHelp")}
      </a>
    </>
  );
}
