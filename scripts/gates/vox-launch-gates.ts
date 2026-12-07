// Vox LAUNCH GATES: conditions that must hold before vox goes public, but
// that are legitimately unmet today. They are NOT part of `npm test` (CI stays
// green while the texts are being drafted); `npm run gate:vox` runs them and
// FAILS LOUDLY while any is pending. scripts/tests/vox-legal.test.ts proves
// each gate on mutants and prints the pending items without failing.
import { VOX_LEGAL, VOX_LEGAL_PAGES, voxLegalStrings, type VoxLegalContent } from "../../content/vox-legal";
import en from "../../messages/vox/en.json";
import fr from "../../messages/vox/fr.json";
import { supportWhatsapp } from "../../lib/support-whatsapp";
import { voxSupportEmail } from "../../lib/vox-support-email";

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
      const all = voxLegalStrings(text).map((x) => x.trim());
      if (!text.sections.some((s) => s.paragraphs.some((p) => p.trim()) || (s.items ?? []).some((i) => i.text.trim()))) out.push(`${where}: empty text`);
      for (const x of all) {
        if (DRAFT_MARKERS.test(x)) out.push(`${where}: draft marker in "${x.slice(0, 60)}"`);
        else if (placeholders.includes(x)) out.push(`${where}: the placeholder sentence`);
      }
    }
  }
  return out;
}

/**
 * Gate "support contact": the vox pages have at least one support contact,
 * read by the pages' own readers: the WhatsApp number (SUPPORT_WHATSAPP,
 * lib/support-whatsapp.ts) OR a plausible address (VOX_SUPPORT_EMAIL,
 * lib/vox-support-email.ts). Neither (unset, or invalid: the pages then show
 * no link either) keeps every support sentence linkless. An address that IS
 * set but is a placeholder domain (example.*, .test, .invalid, localhost) is
 * pending even with a number, since the pages would show it.
 */
export function voxSupportGate(email: string | null = voxSupportEmail(), phone: string | null = supportWhatsapp()): string[] {
  if (email === null) {
    return phone === null ? ["support contact: neither SUPPORT_WHATSAPP nor VOX_SUPPORT_EMAIL is set (the pages show no support link)"] : [];
  }
  const v = email.trim();
  const m = v.match(/^[^\s@]+@([^\s@]+\.[a-z]{2,})$/i);
  if (!m) return [`support contact: "${v}" is not an e-mail address`];
  if (/(^|\.)(example\.[a-z]+|localhost)$|\.(test|invalid|example|local)$/i.test(m[1])) return [`support contact: "${v}" is a placeholder domain`];
  return [];
}

/** Every vox launch gate, by name → its pending items. */
export function voxLaunchGates(env: Record<string, string | undefined> = process.env): Record<string, string[]> {
  return {
    "legal texts": voxLegalGate(VOX_LEGAL, [en.Vox.legal.placeholder, fr.Vox.legal.placeholder]),
    "support contact": voxSupportGate(voxSupportEmail(env), supportWhatsapp(env)),
  };
}
