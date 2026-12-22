// The avatars an owner can pick for an agent: the ONE list (the save's
// validation, the picker, the pictures' paths). CLIENT-SAFE, zero imports.
// An avatar is purely visual: connectors.avatar is read by the owner's pages
// only (lib/connectors/page.ts), never by the call path, the voice or the
// request to the customer's agent. null = none chosen (the agent's initial);
// nothing ever picks one for the owner.
export const CONNECTOR_AVATARS = [
  "01", "02", "03", "04", "05", "06", "07", "08", "09", "10",
  "11", "12", "13", "14", "15", "16", "17", "18", "19", "20",
] as const;

export type ConnectorAvatar = (typeof CONNECTOR_AVATARS)[number];

export function isConnectorAvatar(v: unknown): v is ConnectorAvatar {
  return typeof v === "string" && (CONNECTOR_AVATARS as readonly string[]).includes(v);
}

/** The picture's public path (public/vox/avatars, declared in lib/public-files.ts). */
export function connectorAvatarPath(id: ConnectorAvatar): string {
  return `/vox/avatars/avatar-${id}.webp`;
}
