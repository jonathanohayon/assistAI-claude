// An agent's round picture: the avatar its owner chose, else the agent's
// initial (never a face nobody chose). `alt` is « Avatar 7 » only, never a
// description of a person. No hook: server and client components both use it.
import { connectorAvatarPath, isConnectorAvatar } from "@/lib/connectors/avatars";

export type AvatarAlt = (n: number) => string;

/**
 * Where it is shown → its width from 900 px up, in CSS px (vox.css .vx-avatar--*:
 * the phone's « head » is 96 and « card » 56). The files are 256 × 256, so the
 * largest, 128, is sharp on a double-density screen.
 */
export const AVATAR_PX = { head: 128, card: 64, row: 40, rail: 32 } as const;

export function AgentAvatar({ avatar, name, alt, size }: { avatar?: string | null; name: string; alt: AvatarAlt; size: keyof typeof AVATAR_PX }) {
  const cls = `vx-avatar vx-avatar--${size}`;
  if (isConnectorAvatar(avatar)) {
    const px = AVATAR_PX[size];
    // Plain <img>: the image optimizer is off (#509).
    return <img className={cls} src={connectorAvatarPath(avatar)} width={px} height={px} alt={alt(Number(avatar))} decoding="async" data-agent-avatar={avatar} />;
  }
  return (
    <span className={cls} aria-hidden="true" data-agent-avatar="none">
      {([...name.trim()][0] ?? "?").toLocaleUpperCase()}
    </span>
  );
}
