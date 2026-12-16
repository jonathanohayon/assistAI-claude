import { defaultVoxAccountDeps } from "../account-source";
import { renderAccountCatchAll } from "../catch-all";

// Any unknown /compte path: the pages' sign-in gate, then the shell's 404 (../catch-all.ts).
export default async function VoxAccountCatchAll({ params }: { params: Promise<{ locale: string }> }) {
  return renderAccountCatchAll((await params).locale, await defaultVoxAccountDeps());
}
