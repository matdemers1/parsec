import { useEffect, useRef, useState } from "react";
import { Icon } from "./Layout.tsx";

/**
 * A printer's camera (PARSEC-T-17.3). The live view plays the printer's own H.264 as fragmented MP4 over a WebSocket
 * (go2rtc's MSE protocol), so nothing is re-encoded; browsers without Media Source Extensions get MJPEG instead.
 * The still is a frame grabbed every few seconds, for the Printers cards.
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

/** A still from the camera, refreshed every few seconds while the page is in view. */
export function CameraStill({ printerId, everyMs = 8000, label }: { printerId: number; everyMs?: number; label?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = () => {
      if (stop) return;
      if (document.visibilityState !== "visible") {
        timer = setTimeout(load, everyMs);
        return;
      }
      // Load off screen, then swap, so the old frame stays up while the next one comes.
      const next = `/api/printers/${printerId}/camera/frame.jpg?t=${Date.now()}`;
      const img = new Image();
      img.onload = () => {
        if (stop) return;
        setSrc(next);
        setFailed(false);
        timer = setTimeout(load, everyMs);
      };
      img.onerror = () => {
        if (stop) return;
        setFailed(true);
        timer = setTimeout(load, everyMs * 3);
      };
      img.src = next;
    };
    load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [printerId, everyMs]);
  return (
    <div className="relative aspect-video w-full overflow-hidden bg-black">
      {src && <img src={src} alt={label ?? "Camera"} className="h-full w-full object-contain" />}
      {!src && <div className="absolute inset-0 grid place-items-center text-sm text-white/60">{failed ? "Camera unavailable" : "Loading the camera…"}</div>}
      {src && (
        <span className="absolute left-3 top-3 rounded-md bg-black/60 px-2 py-0.5 text-[11px] font-semibold text-white">{failed ? "LAST FRAME" : "CAMERA"}</span>
      )}
    </div>
  );
}
