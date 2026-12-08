import { legalMetadata } from "../indexed-metadata";
import { legalPage } from "../legal-page";

// V11: the vox legal page "privacy" (footer). Text from content/vox-legal.ts; placeholder until supplied.
export const generateMetadata = legalMetadata("privacy");
export default legalPage("privacy");
