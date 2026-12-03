// The mock values the public pages' pictures show (specimens, the phone's
// contact list): never a real line or address. Own module so the skin (the
// hero) and the sections both read them without importing each other.

/** Mock phone numbers (the +33 1 00 00 00 0x reserved-looking range), never real lines. */
export const MOCK_NUMBERS = ["+33 1 00 00 00 01", "+33 1 00 00 00 02", "+33 1 00 00 00 03", "+33 1 00 00 00 04"] as const;
/** Mock agent address of the specimens. */
export const MOCK_AGENT_URL = "https://agent.example.test/voix";
