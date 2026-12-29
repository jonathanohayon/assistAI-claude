// What an outbound call of an account OUTSIDE the call-centres app is told and
// says first, over many agents. Mock data only. The digests
// (outbound-prompt-digests.json) were captured before the app's fixed opening
// (lib/call-centres-api/opening.ts) existed, with:
//   npx tsx scripts/tests/fixtures/outbound-prompt-cases.ts > scripts/tests/fixtures/outbound-prompt-digests.json
// Run it again only for a change of these texts that is wanted.
import { createHash } from "node:crypto";

import { outboundSessionInstructions } from "../../../lib/agent/session-instructions";
import { GOAL_PRESETS } from "../../../lib/campaigns/constants";
import { buildCampaignGreeting } from "../../../lib/campaigns/prompt";
import { DEFAULT_PERSONA } from "../../../lib/persona/contract";
import { effectiveOutboundDisclosure, outboundGreetingWithDisclosure } from "../../../lib/persona/outbound-disclosure";

const DISCLOSURES = [{ enabled: false, text: "" }, { enabled: true, text: "" }, { enabled: true, text: "Je suis une IA." }];
const GREETINGS = ["", "Bonjour {{name}}, ici Dana !", "Bonjour, ici l'assistante IA de Mock.", "Hello. Is this {{name}}?"];
const contact = { contactName: "Mock Contact", phoneNumber: "+33199000001", vars: { ville: "Mockville" } };

/** language + goal preset (or "no agent" + goal preset) → the digest of every agent's texts. */
export function promptDigests(): Record<string, string> {
  const out: Record<string, string> = {};
  const add = (name: string, texts: string[]) => {
    out[name] = createHash("sha256").update(JSON.stringify(texts)).digest("hex").slice(0, 16);
  };
  const texts = (goalPreset: string, language: "fr" | "en" | "he", persona: { agentName: string; greeting?: string }, personaConfig: unknown) => {
    const campaign = { goalPreset, objective: "Appeler {{name}} à {{ville}}.", persona: { ...persona, language, successCriteria: "Un oui." } };
    const baseGreeting = buildCampaignGreeting({ persona }, contact);
    const disclosure = effectiveOutboundDisclosure(personaConfig);
    return [
      outboundSessionInstructions({ campaign, contact, framings: undefined, primaryLanguage: language, spokenLanguages: [], baseGreeting, disclosure }),
      outboundGreetingWithDisclosure(baseGreeting, disclosure, { language, agentName: persona.agentName }),
    ];
  };
  for (const preset of [...GOAL_PRESETS, "legacy_unknown"]) {
    for (const language of ["fr", "en", "he"] as const) {
      add(
        `${language} ${preset}`,
        DISCLOSURES.flatMap((aiDisclosure) =>
          GREETINGS.flatMap((greeting) =>
            texts(preset, language, { agentName: "Dana", greeting, ...{ instructions: "Reste bref.", knowledge: "Offre mock." } }, { ...DEFAULT_PERSONA, primaryLanguage: language, aiDisclosure }),
          ),
        ),
      );
    }
    add(`no agent ${preset}`, texts(preset, "fr", { agentName: "Sarah" }, undefined));
  }
  return out;
}

if (process.argv[1]?.endsWith("outbound-prompt-cases.ts")) process.stdout.write(JSON.stringify(promptDigests(), null, 1) + "\n");
