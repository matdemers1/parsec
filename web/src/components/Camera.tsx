import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Icon } from "./Layout.tsx";

/**
 * A printer's camera (PARSEC-T-17.3). The live view plays the printer's own H.264 as fragmented MP4 over a WebSocket
 * (go2rtc's MSE protocol), so nothing is re-encoded; browsers without Media Source Extensions get MJPEG instead.
 * Pages start on a snapshot; the live view runs only while someone asks to watch.
 */

type MSCtor = typeof MediaSource;
const mediaSource = (): MSCtor | null => {
  const w = window as unknown as { ManagedMediaSource?: MSCtor; MediaSource?: MSCtor };
  return w.ManagedMediaSource ?? w.MediaSource ?? null;
};
const CODECS = ["avc1.640029", "avc1.64002A", "avc1.640033", "avc1.4D401F", "hvc1.1.6.L153.B0", "mp4a.40.2", "mp4a.40.5", "opus"];

export function LiveCamera({ printerId, overlay }: { printerId: number; overlay?: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [mode, setMode] = useState<"mse" | "mjpeg">(() => (mediaSource() ? "mse" : "mjpeg"));
  const [state, setState] = useState<"connecting" | "live" | "error">("connecting");
  const [problem, setProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (mode !== "mse") return;
    const MS = mediaSource();
    const v = video.current;
    if (!MS || !v) return;
    let closed = false;
    let gotData = false;
    const ms = new MS();
    if ("ManagedMediaSource" in window) (v as HTMLVideoElement & { disableRemotePlayback: boolean }).disableRemotePlayback = true;
    const url = URL.createObjectURL(ms);
    v.src = url;
    let ws: WebSocket | null = null;
    let sb: SourceBuffer | null = null;
    const queue: ArrayBuffer[] = [];
    const pump = () => {
      if (!sb || sb.updating || !queue.length || ms.readyState !== "open") return;
      try {
        sb.appendBuffer(queue.shift()!);
      } catch {
        queue.length = 0;
      }
    };
    const keepLive = () => {
      if (!sb || sb.updating || !v.buffered.length) return;
      const end = v.buffered.end(v.buffered.length - 1);
      // Stay near the live edge, and don't let the buffer grow without end.
      if (end - v.currentTime > 2.5) v.currentTime = end - 0.4;
      const start = v.buffered.start(0);
      if (v.currentTime - start > 20) {
        try {
          sb.remove(start, v.currentTime - 10);
        } catch {
          /* removing while busy; next time */
        }
      }
    };
    ms.addEventListener("sourceopen", () => {
      if (closed) return;
      ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/printers/${printerId}/camera/ws`);
      ws.binaryType = "arraybuffer";
      ws.onopen = () => ws!.send(JSON.stringify({ type: "mse", value: CODECS.filter((c) => MS.isTypeSupported(`video/mp4; codecs="${c}"`)).join() }));
      ws.onmessage = (e) => {
        if (typeof e.data === "string") {
          const m = JSON.parse(e.data) as { type: string; value: string };
          if (m.type === "mse") {
            sb = ms.addSourceBuffer(m.value);
            sb.mode = "segments";
            sb.addEventListener("updateend", () => {
              keepLive();
              pump();
            });
          } else if (m.type === "error") {
            setProblem(m.value);
            setState("error");
          }
          return;
        }
        queue.push(e.data as ArrayBuffer);
        pump();
        if (!gotData) {
          gotData = true;
          void v.play().catch(() => {});
        }
      };
      ws.onclose = () => {
        if (closed) return;
        setState("error");
        // Try again in a moment: the printer may have dropped the feed, or the network blinked.
        setTimeout(() => !closed && setAttempt((a) => a + 1), 5000);
      };
    });
    const onPlaying = () => {
      setState("live");
      setProblem(null);
    };
    v.addEventListener("playing", onPlaying);
    return () => {
      closed = true;
      v.removeEventListener("playing", onPlaying);
      ws?.close();
      v.removeAttribute("src");
      v.load();
      URL.revokeObjectURL(url);
    };
  }, [printerId, mode, attempt]);

  const fullscreen = () => {
    const v = video.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (box.current?.requestFullscreen) void box.current.requestFullscreen();
    else v?.webkitEnterFullscreen?.();
  };

  return (
    <div ref={box} className="relative aspect-video w-full overflow-hidden bg-black">
      {mode === "mse" ? (
        <video ref={video} className="h-full w-full object-contain" muted autoPlay playsInline />
      ) : (
        <img src={`/api/printers/${printerId}/camera/stream.mjpeg?a=${attempt}`} alt="Live camera" className="h-full w-full object-contain" onLoad={() => setState("live")} onError={() => setState("error")} />
      )}
      <span className="absolute left-3 top-3 flex items-center gap-1.5 rounded-md bg-black/60 px-2 py-0.5 text-[11px] font-semibold text-white">
        <span className={`h-1.5 w-1.5 rounded-full ${state === "live" ? "bg-red-500" : state === "error" ? "bg-amber-400" : "bg-white/60"}`} />
        {state === "live" ? "LIVE" : state === "error" ? "RECONNECTING" : "CONNECTING"}
      </span>
      {state !== "live" && (
        <div className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-white/70">
          {state === "error" ? (problem ?? "The camera isn't answering. Retrying…") : "Connecting to the camera…"}
        </div>
      )}
      <div className="absolute bottom-3 right-3 flex gap-1.5">
        {mode === "mse" && state === "error" && (
          <button className="rounded-lg bg-black/60 px-2.5 py-1.5 text-xs text-white hover:bg-black/80" onClick={() => setMode("mjpeg")}>
            Try MJPEG
          </button>
        )}
        <button className="grid h-8 w-8 place-items-center rounded-lg bg-black/60 text-white hover:bg-black/80" onClick={fullscreen} aria-label="Full screen" title="Full screen">
          <Icon name="expand" className="h-4 w-4" />
        </button>
      </div>
      {overlay}
    </div>
  );
}

/**
 * A snapshot from the camera, taken once when shown, not refreshed on its own: watching every printer's camera all the
 * time loads them over Wi-Fi for nothing. The server keeps each printer's last frame for a few minutes, so reloading
 * the page doesn't ask the printers again; Refresh does. `link` makes the picture open the printer; `onLive` adds
 * Watch live.
 */
export function CameraStill({ printerId, label, link, onLive }: { printerId: number; label?: string; link?: string; onLive?: () => void }) {
  const [shot, setShot] = useState<{ url: string; at: string | null } | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "failed">("loading");
  const [fresh, setFresh] = useState(0);
  useEffect(() => {
    let stop = false;
    setState("loading");
    fetch(`/api/printers/${printerId}/camera/frame.jpg${fresh ? `?fresh=1&n=${fresh}` : ""}`, { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        const url = URL.createObjectURL(await r.blob());
        if (stop) return URL.revokeObjectURL(url);
        setShot({ url, at: r.headers.get("X-Frame-At") });
        setState("ok");
      })
      .catch(() => !stop && setState("failed"));
    return () => {
      stop = true;
    };
  }, [printerId, fresh]);
  // Each snapshot's object URL goes when the next replaces it, or the camera leaves the page.
  useEffect(() => () => void (shot && URL.revokeObjectURL(shot.url)), [shot]);
  const at = shot?.at ? new Date(shot.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : null;
  const picture = (
    <>
      {shot && <img src={shot.url} alt={label ?? "Camera"} className="h-full w-full object-contain" />}
      {!shot && <div className="absolute inset-0 grid place-items-center text-sm text-white/60">{state === "failed" ? "Camera unavailable" : "Taking a snapshot…"}</div>}
    </>
  );
  const btn = "flex h-8 items-center gap-1.5 rounded-lg bg-black/60 px-2.5 text-xs text-white hover:bg-black/80 disabled:opacity-60";
  return (
    <div className="relative aspect-video w-full overflow-hidden bg-black">
      {link ? (
        <Link to={link} className="block h-full w-full" aria-label={label ? `Open ${label}` : "Open the printer"}>
          {picture}
        </Link>
      ) : (
        picture
      )}
      {shot && (
        <span className="pointer-events-none absolute left-3 top-3 rounded-md bg-black/60 px-2 py-0.5 text-[11px] font-semibold text-white">
          {state === "failed" ? "LAST SNAPSHOT" : "SNAPSHOT"}
          {at && <span className="font-normal text-white/70"> · {at}</span>}
        </span>
      )}
      <div className="absolute bottom-3 right-3 flex gap-1.5">
        <button className={btn} disabled={state === "loading"} onClick={() => setFresh((n) => n + 1)} title="Take a new snapshot">
          {state === "loading" && shot ? "Taking…" : "Refresh"}
        </button>
        {onLive && (
          <button className={btn} onClick={onLive}>
            <Icon name="play" className="h-3.5 w-3.5" />
            Watch live
          </button>
        )}
      </div>
    </div>
  );
}
