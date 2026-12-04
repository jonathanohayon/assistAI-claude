"use client";

// J3, "Écouter un appel" (F4 .pl): a play / pause button, the title, the
// position once the file's length is known, and a waveform whose bars fill
// as the excerpt plays. The page renders it ONLY when the server validated
// VOX_LISTEN_SAMPLE_URL (a served same-origin /vox/ audio file,
// hero-flags.ts); this file reads no environment. A file that fails to
// load removes the player: never an empty or broken player.
// The waveform is drawn, not measured (aria-hidden): fixed bar heights.
import { useRef, useState } from "react";
import { useTranslations } from "next-intl";

/** The drawn waveform: relative bar heights (1–9), fixed so server and client agree. */
export const LISTEN_BARS = [3, 5, 8, 4, 6, 9, 5, 3, 6, 8, 7, 4, 2, 5, 7, 9, 6, 4, 3, 5, 8, 6, 4, 7, 9, 5, 3, 4, 6, 8, 5, 3, 2, 4, 6, 7] as const;

export function ListenPlayer({ src }: { src: string }) {
  const t = useTranslations("Vox");
  const audio = useRef<HTMLAudioElement>(null);
  const [broken, setBroken] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const [len, setLen] = useState<number | null>(null);
  if (broken) return null;
  const played = len ? Math.round((pos / len) * LISTEN_BARS.length) : 0;
  const toggle = () => {
    const a = audio.current;
    if (!a) return;
    if (a.paused) void a.play().catch(() => setPlaying(false));
    else a.pause();
  };
  return (
    <div className="vx-listen" data-vx-listen="">
      <div className="vx-listen__h">
        <button type="button" className="vx-listen__b" aria-pressed={playing} aria-label={t("listen.play")} onClick={toggle} />
        <div className="vx-listen__txt">
          <b className="vx-listen__t">{t("listen.title")}</b>
          <small className="vx-listen__sub">{t("listen.sub")}</small>
        </div>
        {len ? (
          <span className="vx-listen__time" aria-hidden="true" dir="ltr">
            {clock(pos)} / {clock(len)}
          </span>
        ) : null}
      </div>
      <div className="vx-listen__wave" aria-hidden="true">
        {LISTEN_BARS.map((h, i) => (
          <i key={i} className={i < played ? `vx-listen__bar vx-listen__bar--${h} vx-listen__bar--on` : `vx-listen__bar vx-listen__bar--${h}`} />
        ))}
      </div>
      <audio
        ref={audio}
        src={src}
        preload="metadata"
        onError={() => setBroken(true)}
        onLoadedMetadata={(e) => setLen(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : null)}
        onTimeUpdate={(e) => setPos(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setPos(0);
        }}
      />
    </div>
  );
}

/** Seconds → m:ss (the excerpt's own position, never a claim about a call). */
function clock(s: number): string {
  const whole = Math.max(0, Math.floor(s));
  const sec = whole % 60;
  return `${(whole - sec) / 60}:${sec < 10 ? "0" : ""}${sec}`;
}
