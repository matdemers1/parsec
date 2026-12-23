import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons.tsx";

/**
 * Barcode scanning (PARSEC-T-14.2): the phone's camera, a photo, or a USB/Bluetooth scanner typing into the field.
 * The browser's own BarcodeDetector is used where there is one (Chrome on Android); iPhone Safari has none, so a ZXing
 * build in WebAssembly, served by Parsec itself, reads the frames instead.
 */

export interface Read {
  text: string;
  format: string;
}

type Detect = (img: ImageData | Blob) => Promise<Read[]>;

// The native detector names formats in snake case, ZXing in run-together words. One spelling for both.
const NATIVE: Record<string, string> = {
  ean_13: "EAN-13",
  ean_8: "EAN-8",
  upc_a: "UPC-A",
  upc_e: "UPC-E",
  code_128: "Code 128",
  code_39: "Code 39",
  code_93: "Code 93",
  itf: "ITF",
  codabar: "Codabar",
  qr_code: "QR Code",
  data_matrix: "Data Matrix",
  aztec: "Aztec",
  pdf417: "PDF417",
};
const ZXING: Record<string, string> = {
  EAN13: "EAN-13",
  EAN8: "EAN-8",
  UPCA: "UPC-A",
  UPCE: "UPC-E",
  Code128: "Code 128",
  Code39: "Code 39",
  Code93: "Code 93",
  QRCode: "QR Code",
  DataMatrix: "Data Matrix",
};

interface NativeDetector {
  detect(img: ImageBitmapSource): Promise<{ rawValue: string; format: string }[]>;
}
type NativeDetectorClass = { new (o: { formats: string[] }): NativeDetector; getSupportedFormats(): Promise<string[]> };

let detector: Promise<Detect> | null = null;

async function zxing(): Promise<Detect> {
  const [{ prepareZXingModule, readBarcodes }, { default: wasmUrl }] = await Promise.all([import("zxing-wasm/reader"), import("zxing-wasm/reader/zxing_reader.wasm?url")]);
  // Fetch the WASM from Parsec, not the package's default CDN.
  prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? wasmUrl : prefix + path) }, fireImmediately: true });
  return async (img) => (await readBarcodes(img, { tryHarder: true, maxNumberOfSymbols: 1 })).filter((r) => r.isValid && r.text).map((r) => ({ text: r.text, format: ZXING[r.format] ?? r.format }));
}

/** The best detector this browser has, made once. */
export function getDetector(): Promise<Detect> {
  detector ??= (async () => {
    const BD = (window as unknown as { BarcodeDetector?: NativeDetectorClass }).BarcodeDetector;
    if (BD) {
      try {
        const formats = await BD.getSupportedFormats();
        if (formats.length) {
          const d = new BD({ formats });
          return async (img) => {
            const src = img instanceof Blob ? await createImageBitmap(img) : img;
            return (await d.detect(src)).filter((b) => b.rawValue).map((b) => ({ text: b.rawValue, format: NATIVE[b.format] ?? b.format }));
          };
        }
      } catch {
        // Fall through to ZXing.
      }
    }
    return zxing();
  })();
  return detector;
}

const CAMERA_ERRORS: Record<string, string> = {
  NotAllowedError: "Camera access was refused. Allow it for this site (on iPhone: Settings → Apps → Safari → Camera), or take a photo or type the number below.",
  NotFoundError: "No camera found. Take a photo or type the number below.",
  NotReadableError: "The camera is busy in another app.",
};

/**
 * Reads one barcode, then waits: `onRead` gets it and the parent shows what it was. Remount (change `key`) to scan the
 * next one.
 */
export function Scanner({ onRead, start = false }: { onRead: (r: Read) => void; /** Turn the camera on straight away. */ start?: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const [on, setOn] = useState(start);
  const [error, setError] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const done = useRef(false);
  const read = (r: Read) => {
    if (done.current) return;
    done.current = true;
    onRead(r);
  };

  // The camera, while it's on: a frame every ~250 ms until something reads.
  useEffect(() => {
    if (!on) return;
    let stream: MediaStream | null = null;
    let timer = 0;
    let stopped = false;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error("This browser can't use the camera here."), { name: "NoCamera" });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
        if (stopped) return stream.getTracks().forEach((t) => t.stop());
        const v = video.current!;
        v.srcObject = stream;
        await v.play();
        const detect = await getDetector();
        // A frame with nothing readable just returns nothing; a decoder that throws on frame after frame is broken
        // (it couldn't load, say), and saying so beats scanning forever.
        let failures = 0;
        const tick = async () => {
          if (stopped || done.current) return;
          if (v.readyState >= 2 && v.videoWidth) {
            const scale = Math.min(1, 1280 / v.videoWidth);
            canvas.width = Math.round(v.videoWidth * scale);
            canvas.height = Math.round(v.videoHeight * scale);
            ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
            try {
              const [hit] = await detect(ctx.getImageData(0, 0, canvas.width, canvas.height));
              failures = 0;
              if (hit) return read(hit);
            } catch (e) {
              if (++failures >= 3) {
                setError(`The barcode reader failed: ${(e as Error).message}`);
                setOn(false);
                return;
              }
            }
          }
          timer = window.setTimeout(tick, 250);
        };
        void tick();
      } catch (e) {
        const err = e as Error;
        setError(CAMERA_ERRORS[err.name] ?? err.message);
        setOn(false);
      }
    })();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [on]);

  const fromPhoto = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const [hit] = await (await getDetector())(file);
      if (hit) read(hit);
      else setError("No barcode found in that photo. Get closer, keep it flat and in focus, and try again.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {on && (
        <div className="relative overflow-hidden rounded-2xl bg-black">
          <video ref={video} className="aspect-[4/3] w-full object-cover" playsInline muted aria-label="Camera" />
          <div className="pointer-events-none absolute inset-x-[10%] top-1/2 h-[38%] -translate-y-1/2 rounded-2xl border-[3px] border-white/80" />
          <button type="button" className="btn-ghost btn-sm absolute bottom-3 right-3" onClick={() => setOn(false)}>
            Stop the camera
          </button>
        </div>
      )}
      <form
        className="relative"
        onSubmit={(e) => {
          e.preventDefault();
          if (typed.trim()) read({ text: typed, format: "typed" });
        }}
      >
        <Icon name="scan" className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-fg-muted" />
        <input className="input !h-12 !pl-12 !pr-24 text-[15px]" placeholder="Scan or type a barcode" aria-label="Barcode" autoComplete="off" autoFocus={!matchMedia("(pointer: coarse)").matches} value={typed} onChange={(e) => setTyped(e.target.value)} />
        {typed.trim() && (
          <button className="btn-ghost btn-sm absolute right-2 top-1/2 -translate-y-1/2">Look it up</button>
        )}
      </form>
      <div className="flex flex-wrap gap-2">
        {!on && (
          <button
            type="button"
            className="btn-ghost hidden coarse:inline-flex"
            onClick={() => {
              setError(null);
              setOn(true);
            }}
          >
            <Icon name="scan" className="h-4 w-4" />
            Use the camera
          </button>
        )}
        <label className={`btn-ghost cursor-pointer ${busy ? "opacity-50" : ""}`}>
          <Icon name="camera" className="h-4 w-4" />
          {busy ? "Reading it" : "Use a photo"}
          <input className="sr-only" type="file" accept="image/*" disabled={busy} onChange={(e) => void fromPhoto(e.target.files?.[0])} />
        </label>
      </div>
      {error && <p className="text-sm text-status-bad">{error}</p>}
    </div>
  );
}
