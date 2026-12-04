// Vox LAUNCH GATES: conditions that must hold before vox goes public, but
// that are legitimately unmet today. They are NOT part of `npm test` (CI stays
// green while the texts are being drafted); `npm run gate:vox` runs them and
// FAILS LOUDLY while any is pending. scripts/tests/vox-legal.test.ts proves
// each gate on mutants and prints the pending items without failing.
import { VOX_SUPPORT_EMAIL } from "../../components/vox/support";
import { VOX_LEGAL, VOX_LEGAL_PAGES, type VoxLegalContent } from "../../content/vox-legal";
import en from "../../messages/vox/en.json";
import fr from "../../messages/vox/fr.json";

const LOCALES = ["fr", "en"] as const;

/** Words that mean "not written yet", in a supplied text. */
const DRAFT_MARKERS = /lorem ipsum|\bTODO\b|\bTBD\b|\bXXX\b|à compléter|to be completed|en cours de rédaction|being drafted|\[[^\]]*\]/i;

/**
 * Gate "legal texts": every legal page has a real text in every locale.
 * Pending = null, no non-blank paragraph, or a draft marker (the placeholder
 * sentence itself included). Returns the pending items; empty = gate passes.
 */
export function voxLegalGate(content: VoxLegalContent = VOX_LEGAL, placeholders: readonly string[] = []): string[] {
  const out: string[] = [];
  for (const page of VOX_LEGAL_PAGES) {
    for (const locale of LOCALES) {
      const text = content[page]?.[locale];
      const where = `legal ${page} (${locale})`;
      if (!text) {
        out.push(`${where}: placeholder, no text supplied`);
        continue;
      }
      const all = text.sections.flatMap((s) => [s.heading ?? "", ...s.paragraphs]).map((x) => x.trim());
      if (!text.sections.some((s) => s.paragraphs.some((p) => p.trim()))) out.push(`${where}: empty text`);
      for (const x of all) {
        if (DRAFT_MARKERS.test(x)) out.push(`${where}: draft marker in "${x.slice(0, 60)}"`);
        else if (placeholders.includes(x)) out.push(`${where}: the placeholder sentence`);
      }
    }
  }
  return out;
}

/**
 * Gate "support e-mail": the vox pages' one support contact
 * (components/vox/support.ts VOX_SUPPORT_EMAIL) is set to a plausible
 * address. Null keeps every support sentence linkless; a placeholder domain
 * (example.*, .test, .invalid, localhost) is still pending.
 */
export function voxSupportGate(email: string | null = VOX_SUPPORT_EMAIL): string[] {
  if (email === null) return ["support e-mail: VOX_SUPPORT_EMAIL is null (no mailbox yet; the pages show no support link)"];
  const v = email.trim();
  const m = v.match(/^[^\s@]+@([^\s@]+\.[a-z]{2,})$/i);
  if (!m) return [`support e-mail: "${v}" is not an e-mail address`];
  if (/(^|\.)(example\.[a-z]+|localhost)$|\.(test|invalid|example|local)$/i.test(m[1])) return [`support e-mail: "${v}" is a placeholder domain`];
  return [];
}

/** Every vox launch gate, by name → its pending items. */
export function voxLaunchGates(): Record<string, string[]> {
  return {
    "legal texts": voxLegalGate(VOX_LEGAL, [en.Vox.legal.placeholder, fr.Vox.legal.placeholder]),
    "support e-mail": voxSupportGate(),
  };
}
