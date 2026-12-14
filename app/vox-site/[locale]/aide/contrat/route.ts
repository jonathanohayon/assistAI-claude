// /<locale>/aide/contrat on the vox host: the contract as OpenAPI 3.1 JSON
// (../openapi.ts, built from the help's facts), downloaded as openapi.json
// (« Télécharger le contrat » on /aide). No extension in the path on purpose:
// on the vox site proxy.ts answers 404 to a path that looks like a file. Public,
// signed out, no database read; 404 off the vox site or for another locale.
// The document's words (the `language` description) follow the locale (M7).
import { currentSite } from "@/lib/site-from-headers";
import { isVoxLocale } from "@/components/vox/locales";

import { HELP_CONTRACT_FILENAME, voxOpenApi } from "../openapi";

export async function GET(_req: Request, { params }: { params: Promise<{ locale: string }> }): Promise<Response> {
  const { locale } = await params;
  if ((await currentSite()) !== "vox" || !isVoxLocale(locale)) return new Response(null, { status: 404 });
  return new Response(`${JSON.stringify(voxOpenApi(undefined, undefined, locale), null, 2)}\n`, {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="${HELP_CONTRACT_FILENAME}"`,
    },
  });
}
