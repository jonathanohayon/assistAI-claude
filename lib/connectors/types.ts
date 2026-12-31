// Connectors: the view types the dashboard renders (B1).
// CLIENT-SAFE: this module has zero imports on purpose, so a client component
// can import it without pulling server code (or a secret) into the bundle.
// A connector = one plugged-in agent with its own dedicated number. Zero
// connector rows = today's behaviour exactly (the account-level
// tools_config.clientAgent); that legacy setting is shown as a DERIVED card
// (id "legacy", derived: true) riding on the main number.

/** How the client's agent is used: Tamara leads the call, or only lends her voice. */
export type ConnectorMode = "lead" | "voice";

/**
 * The card's state pill (B7, lib/connectors/state.ts): "off" when disabled;
 * "setup_incomplete" (+ setupIssue) when the call path would not serve it;
 * "unreachable" when the more recent of the last test / last call failed;
 * else "online".
 */
export type ConnectorState = "online" | "off" | "unreachable" | "setup_incomplete";

export type ConnectorView = {
  /** The row's uuid, or "legacy" for the derived card. */
  id: string | "legacy";
  name: string;
  /** The picture its owner chose (an id of ./avatars.ts); absent = none: the page shows the initial. */
  avatar?: string;
  /** The connector's number in E.164, or null when it has none yet. */
  numberE164: string | null;
  /**
   * The number's label (phone_numbers.label), when it has one. Written by
   * admins only: sent to an ADMIN viewer only (B7), never to a tenant.
   */
  numberLabel?: string;
  mode: ConnectorMode;
  enabled: boolean;
  /** True only for the legacy card derived from tools_config.clientAgent. */
  derived: boolean;
  state: ConnectorState;
  setupIssue?: "no_secret" | "secret_unreadable" | "unsafe_url" | "no_number";
  /** ISO timestamp of the last call on this connector, or null. */
  lastCallAt: string | null;
  /** ISO timestamp of the last "Test" run, or null. */
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  /**
   * Whether the client agent answered on the newest call that recorded it
   * (the loader's last call outcome). Present only when such a call exists.
   */
  lastCallReached?: boolean;
  /** Its address is the demo agent's (lib/sample-agent.ts); absent = its owner's own. The address itself is not sent here. */
  demo?: true;
  /** Whether a secret is stored. The secret itself is NEVER sent. */
  secretSet: boolean;
  /**
   * C1b: whether the card may be deleted (server-side rule,
   * lib/connectors/deletable.ts). The first connector is not while the
   * product is active; the derived legacy card never is.
   */
  deletable: boolean;
  /**
   * B7: true when deleting this connector WOULD release its number (bought
   * through a B5 claim: the DELETE's own test, lib/connectors/number-claims.ts
   * releasingClaimWhere). false for a numberless connector, the derived
   * legacy card, and a kept number (reception onboarding, admin-mapped).
   * The DELETE's numberKept = !deleteReleasesNumber. Always sent by the
   * server; absent (older fixtures) = false.
   */
  deleteReleasesNumber?: boolean;
};

/** C1b: a monthly price in the account's currency. */
export type ConnectorPrice = { monthly: number; currency: "EUR" | "ILS" };

// SITE11: "wrong_site" = a reception account once vox is live (new connectors are made on vox).
export type CanAddConnectorReason = "trial_limit" | "max_reached" | "orders_closed" | "wrong_site";

export type ConnectorsPageView = {
  connectors: ConnectorView[];
  limits: {
    /** Connectors allowed on this account right now. */
    max: number;
    /** Connectors counted against max (the derived legacy card counts as 1). */
    used: number;
    inTrial: boolean;
  };
  canAdd: {
    ok: boolean;
    reason?: CanAddConnectorReason;
    /**
     * C1b: the price of the NEXT connector when it would be a paid extra
     * (paid account, >= 1 connector incl. the derived legacy card), else null
     * (trial, or the first one, included in the product). Display only.
     */
    price?: ConnectorPrice | null;
  };
  /**
   * B4: whether the account's NEXT connector write (creating a connector, or
   * editing the derived legacy card) first turns the legacy setting into a
   * real connector on the main number. The FE shows the notice once, before
   * saving, and sends `acknowledgeLegacyConversion: true` with that write.
   * Always sent by the GET; absent (older fixtures) = no conversion.
   */
  legacyConversion?: { willConvert: boolean; numberE164: string | null };
};

/** The voice a connector stores (connectors.voice_config), as stored. Opaque here (client-safe, zero imports). */
export type ConnectorVoiceConfig = Record<string, unknown>;

/**
 * B7: GET /api/dashboard/connectors/[id] → one connector with the customer's
 * own saved address (they typed it) and its voice as stored. NEVER the
 * secret (secretSet only). For "legacy": the account-level url, and the
 * account voice (agent_configs.voice_config) as stored.
 */
export type ConnectorDetail = ConnectorView & {
  url: string;
  /** null = no own voice (a connector uses the account's). */
  voiceConfig: ConnectorVoiceConfig | null;
  /**
   * The stored secret was made while the agent was on the demo, was not shown
   * to its owner, and has not been regenerated since: on their own address
   * they need to regenerate it. false = shown, or not known.
   */
  secretNeverShown: boolean;
};
