// An agent's round picture: the avatar its owner chose, else the agent's
// initial (never a face nobody chose). `alt` is « Avatar 7 » only, never a
// description of a person. No hook: server and client components both use it.
import { connectorAvatarPath, isConnectorAvatar } from "@/lib/connectors/avatars";

export type AvatarAlt = (n: number) => string;

export function AgentAvatar({ avatar, name, alt, size }: { avatar?: string | null; name: string; alt: AvatarAlt; size: "head" | "row" }) {
  const cls = `vx-avatar vx-avatar--${size}`;
  if (isConnectorAvatar(avatar)) {
    const px = size === "head" ? 72 : 40;
    // Plain <img>: the image optimizer is off (#509).
    return <img className={cls} src={connectorAvatarPath(avatar)} width={px} height={px} alt={alt(Number(avatar))} decoding="async" data-agent-avatar={avatar} />;
  }
  return (
    <span className={cls} aria-hidden="true" data-agent-avatar="none">
      {([...name.trim()][0] ?? "?").toLocaleUpperCase()}
    </span>
  );
}
