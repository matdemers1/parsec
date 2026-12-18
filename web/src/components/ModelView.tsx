import { useEffect, useRef, useState } from "react";
import { decodePreview } from "../../../src/shared/preview.ts";

/**
 * A library model in 3D (PARSEC-T-10.4): the indexer's light copy, as modelled, standing on a 10 mm bed grid. Drag to
 * turn it, scroll or pinch to zoom, double-click to put it back. Plain WebGL: one lit mesh and a grid, drawn only when
 * something changes.
 *
 * A plate (PARSEC-T-22.7) comes in its filaments, a colour per triangle, and with `bed` stands where it prints on the
 * printer's own bed: its grid, its no-print zones and, on a multi-colour plate, the prime tower's corner.
 */

type V3 = [number, number, number];

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Column-major 4×4s, as WebGL takes them. */
function perspective(fovy: number, aspect: number, near: number, far: number) {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
}
function lookAt(eye: V3, at: V3, up: V3) {
  const z = unit(sub(eye, at)), x = unit(cross(up, z)), y = cross(z, x);
  const d = (a: V3) => a[0] * eye[0] + a[1] * eye[1] + a[2] * eye[2];
  return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -d(x), -d(y), -d(z), 1]);
}
function mul(a: Float32Array, b: Float32Array) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}

const MESH_VS = `
attribute vec3 pos; attribute vec3 nrm; attribute vec3 col; uniform mat4 mvp; varying vec3 vN; varying vec3 vC;
void main() { vN = nrm; vC = col; gl_Position = mvp * vec4(pos, 1.0); }`;
const MESH_FS = `
precision mediump float; varying vec3 vN; varying vec3 vC; uniform vec3 eye;
void main() {
  vec3 n = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
  float key = max(dot(n, normalize(vec3(0.4, -0.6, 0.9))), 0.0);
  float head = max(dot(n, eye), 0.0);
  // A little white light on top, so a black filament still shows its shape.
  gl_FragColor = vec4(vC * (0.32 + 0.45 * key + 0.3 * head) + vec3(0.07 * key + 0.05 * head), 1.0);
}`;
const LINE_VS = `attribute vec3 pos; uniform mat4 mvp; void main() { gl_Position = mvp * vec4(pos, 1.0); }`;
const LINE_FS = `precision mediump float; uniform vec4 colour; void main() { gl_FragColor = vec4(colour.rgb * colour.a, colour.a); }`;

function program(gl: WebGLRenderingContext, vs: string, fs: string) {
  const p = gl.createProgram()!;
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vs],
    [gl.FRAGMENT_SHADER, fs],
  ] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  return p;
}

const rgb = (hex: string): V3 => {
  const n = parseInt(hex.replace("#", ""), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
const cssRgb = (name: string): V3 => {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim().split(/\s+/).map(Number);
  return v.length === 3 && v.every((x) => !isNaN(x)) ? [v[0] / 255, v[1] / 255, v[2] / 255] : [0.5, 0.5, 0.5];
};

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Loaded {
  /** Flat-shaded, one normal per triangle: positions and normals, three corners each. */
  pos: Float32Array;
  nrm: Float32Array;
  /** Each triangle's palette index, when it came in colour. */
  tri: Uint8Array | null;
  palette: string[];
  grid: Float32Array;
  major: Float32Array;
  /** Flat shapes on the bed (its plate, no-print zones), as triangles; and outlines (the bed's edge, the tower). */
  bedFill: Float32Array;
  zones: Float32Array;
  edges: Float32Array;
  tower: Float32Array;
  size: V3;
  /** How far the view has to take in: the part, or the whole bed. */
  span: V3;
}

const quad = (r: Rect, z = 0) => [r.x, r.y, z, r.x + r.w, r.y, z, r.x + r.w, r.y + r.h, z, r.x, r.y, z, r.x + r.w, r.y + r.h, z, r.x, r.y + r.h, z];
const outline = (r: Rect, z = 0) => [r.x, r.y, z, r.x + r.w, r.y, z, r.x + r.w, r.y, z, r.x + r.w, r.y + r.h, z, r.x + r.w, r.y + r.h, z, r.x, r.y + r.h, z, r.x, r.y + r.h, z, r.x, r.y, z];

/**
 * Centred on the bed (x, y) and standing on it (z = 0), as it prints. With a bed the plate keeps its place on it: the
 * bed's middle is the origin, the grid covers the bed in 10 mm cells.
 */
function build(buf: ArrayBuffer, bed?: { x: number; y: number }, zones: Rect[] = [], tower?: Rect | null): Loaded {
  const { positions, triangles, min, max, palette, colours } = decodePreview(buf);
  const c: V3 = bed ? [bed.x / 2, bed.y / 2, 0] : [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, min[2]];
  const n = triangles.length / 3;
  const pos = new Float32Array(n * 9), nrm = new Float32Array(n * 9);
  for (let t = 0; t < n; t++) {
    const v = [0, 1, 2].map((k) => {
      const i = triangles[t * 3 + k] * 3;
      return [positions[i] - c[0], positions[i + 1] - c[1], positions[i + 2] - c[2]] as V3;
    });
    const fn = unit(cross(sub(v[1], v[0]), sub(v[2], v[0])));
    for (let k = 0; k < 3; k++) {
      pos.set(v[k], t * 9 + k * 3);
      nrm.set(fn, t * 9 + k * 3);
    }
  }
  const size: V3 = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const minor: number[] = [], major: number[] = [];
  const shift = (r: Rect): Rect => ({ x: r.x - c[0], y: r.y - c[1], w: r.w, h: r.h });
  if (bed) {
    const [hx, hy] = [bed.x / 2, bed.y / 2];
    for (let x = 0; x <= bed.x; x += 10) (x % 50 === 0 ? major : minor).push(x - hx, -hy, 0, x - hx, hy, 0);
    for (let y = 0; y <= bed.y; y += 10) (y % 50 === 0 ? major : minor).push(-hx, y - hy, 0, hx, y - hy, 0);
    const top = Math.max(10, max[2]);
    const t = tower ? shift(tower) : null;
    return {
      pos,
      nrm,
      tri: colours ?? null,
      palette: palette ?? [],
      grid: new Float32Array(minor),
      major: new Float32Array(major),
      bedFill: new Float32Array(quad({ x: -hx, y: -hy, w: bed.x, h: bed.y }, -0.05)),
      zones: new Float32Array(zones.flatMap((z) => quad(shift(z), 0.02))),
      edges: new Float32Array(outline({ x: -hx, y: -hy, w: bed.x, h: bed.y })),
      // The tower's corner: its footprint and its height, as tall as the plate.
      tower: new Float32Array(
        t ? [...outline(t, 0.05), ...outline(t, top), ...[0, 1, 2, 3].flatMap((k) => { const [x, y] = [t.x + (k === 1 || k === 2 ? t.w : 0), t.y + (k >= 2 ? t.h : 0)]; return [x, y, 0, x, y, top]; })] : [],
      ),
      size,
      span: [bed.x, bed.y, Math.max(size[2], 20)],
    };
  }
  // A square of 10 mm cells reaching a little past the part; every 50 mm drawn stronger.
  const half = Math.ceil(Math.max(size[0], size[1]) / 2 / 10 + 2) * 10;
  for (let x = -half; x <= half; x += 10) {
    const into = x % 50 === 0 ? major : minor;
    into.push(x, -half, 0, x, half, 0, -half, x, 0, half, x, 0);
  }
  const none = new Float32Array(0);
  return { pos, nrm, tri: colours ?? null, palette: palette ?? [], grid: new Float32Array(minor), major: new Float32Array(major), bedFill: none, zones: none, edges: none, tower: none, size, span: size };
}

export function ModelView({
  url,
  colour = "#c9cdd2",
  className = "",
  bed,
  zones,
  tower,
  label = "3D model",
}: {
  url: string;
  colour?: string;
  className?: string;
  /** Show it on this bed, where it prints (a plate). */
  bed?: { x: number; y: number };
  zones?: Rect[];
  tower?: Rect | null;
  label?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<{ status: "loading" } | { status: "error"; message: string } | { status: "ready"; model: Loaded }>({ status: "loading" });

  useEffect(() => {
    const ac = new AbortController();
    setState({ status: "loading" });
    fetch(url, { signal: ac.signal, credentials: "same-origin" })
      .then(async (r) => {
        if (!r.ok) throw new Error(r.status === 404 ? "No 3D preview for this file yet." : `Couldn't load the preview (${r.status}).`);
        setState({ status: "ready", model: build(await r.arrayBuffer(), bed, zones, tower) });
      })
      .catch((e: Error) => !ac.signal.aborted && setState({ status: "error", message: e.message }));
    return () => ac.abort();
    // The bed's shapes are read once per load: they come with the plate, which changes the url when it changes.
  }, [url, bed?.x, bed?.y]);

  const model = state.status === "ready" ? state.model : null;
  const onBed = !!bed;
  useEffect(() => {
    const el = canvas.current;
    if (!el || !model) return;
    const gl = el.getContext("webgl", { antialias: true, alpha: true });
    if (!gl) {
      setState({ status: "error", message: "This browser can't draw 3D (no WebGL)." });
      return;
    }
    const meshP = program(gl, MESH_VS, MESH_FS), lineP = program(gl, LINE_VS, LINE_FS);
    const buffer = (data: Float32Array) => {
      const b = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      return b;
    };
    // A colour per corner: the triangle's filament, else the one colour given.
    const fallback = rgb(colour);
    const pal = model.palette.map(rgb);
    const col = new Float32Array(model.pos.length);
    for (let t = 0; t < col.length / 9; t++) {
      const c = (model.tri && pal[model.tri[t]]) || fallback;
      for (let k = 0; k < 3; k++) col.set(c, t * 9 + k * 3);
    }
    const bufs = {
      pos: buffer(model.pos),
      nrm: buffer(model.nrm),
      col: buffer(col),
      grid: buffer(model.grid),
      major: buffer(model.major),
      bedFill: buffer(model.bedFill),
      zones: buffer(model.zones),
      edges: buffer(model.edges),
      tower: buffer(model.tower),
    };
    const attr = (p: WebGLProgram, name: string, b: WebGLBuffer) => {
      const loc = gl.getAttribLocation(p, name);
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
      return loc;
    };
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    // The canvas is see-through and premultiplied: the line shader multiplies its own colour by its alpha.
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const [sx, sy, sz] = model.span;
    const radius = Math.hypot(sx, sy, sz) / 2 || 10;
    const home = { yaw: -Math.PI / 2 - 0.6, pitch: 0.45, dist: radius * 3.2 };
    const cam = { ...home };
    const target: V3 = [0, 0, (onBed ? model.size[2] : sz) / 2];
    const ink = cssRgb("--ink"), warn = cssRgb("--warn");
    // A plate's bed is seen from the front, a little above.
    if (onBed) {
      Object.assign(home, { yaw: -Math.PI / 2 - 0.35, pitch: 0.75, dist: radius * 2.3 });
      Object.assign(cam, home);
    }

    let frame = 0;
    const draw = () => {
      frame = 0;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(el.clientWidth * dpr)), h = Math.max(1, Math.round(el.clientHeight * dpr));
      if (el.width !== w || el.height !== h) {
        el.width = w;
        el.height = h;
      }
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const dir: V3 = [Math.cos(cam.pitch) * Math.cos(cam.yaw), Math.cos(cam.pitch) * Math.sin(cam.yaw), Math.sin(cam.pitch)];
      const eye: V3 = [target[0] + dir[0] * cam.dist, target[1] + dir[1] * cam.dist, target[2] + dir[2] * cam.dist];
      // A tall view (a phone) keeps the same width across, so the part still fits side to side.
      const fovy = w < h ? 2 * Math.atan(Math.tan(0.3) * (h / w)) : 0.6;
      const mvp = mul(perspective(fovy, w / h,cam.dist * 0.02, cam.dist + radius * 6), lookAt(eye, target, [0, 0, 1]));

      gl.useProgram(lineP);
      gl.uniformMatrix4fv(gl.getUniformLocation(lineP, "mvp"), false, mvp);
      // The grid sits just under the part so its bottom face doesn't flicker against it.
      gl.depthMask(false);
      for (const [b, data, alpha, mode, c] of [
        [bufs.bedFill, model.bedFill, 0.06, gl.TRIANGLES, ink],
        [bufs.zones, model.zones, 0.18, gl.TRIANGLES, ink],
        [bufs.grid, model.grid, 0.12, gl.LINES, ink],
        [bufs.major, model.major, 0.3, gl.LINES, ink],
        [bufs.edges, model.edges, 0.5, gl.LINES, ink],
        [bufs.tower, model.tower, 0.7, gl.LINES, warn],
      ] as const) {
        if (!data.length) continue;
        attr(lineP, "pos", b);
        gl.uniform4f(gl.getUniformLocation(lineP, "colour"), c[0], c[1], c[2], alpha);
        gl.drawArrays(mode, 0, data.length / 3);
      }
      gl.depthMask(true);

      gl.useProgram(meshP);
      gl.uniformMatrix4fv(gl.getUniformLocation(meshP, "mvp"), false, mvp);
      gl.uniform3f(gl.getUniformLocation(meshP, "eye"), ...dir);
      const a = attr(meshP, "pos", bufs.pos), b = attr(meshP, "nrm", bufs.nrm), cl = attr(meshP, "col", bufs.col);
      gl.drawArrays(gl.TRIANGLES, 0, model.pos.length / 3);
      gl.disableVertexAttribArray(a);
      gl.disableVertexAttribArray(b);
      gl.disableVertexAttribArray(cl);
    };
    const redraw = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    redraw();

    // Drag turns, two fingers pinch, the wheel zooms.
    const pointers = new Map<number, { x: number; y: number }>();
    let pinch = 0;
    const spread = () => {
      const [p, q] = [...pointers.values()];
      return Math.hypot(p.x - q.x, p.y - q.y);
    };
    const zoom = (f: number) => {
      cam.dist = Math.min(radius * 12, Math.max(radius * 0.6, cam.dist * f));
      redraw();
    };
    const down = (e: PointerEvent) => {
      el.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) pinch = spread();
    };
    const move = (e: PointerEvent) => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      if (pointers.size === 1) {
        cam.yaw -= dx * 0.008;
        cam.pitch = Math.min(1.5, Math.max(-1.4, cam.pitch + dy * 0.008));
        redraw();
      } else if (pointers.size === 2) {
        const d = spread();
        if (pinch) zoom(pinch / d);
        pinch = d;
      }
    };
    const up = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      pinch = 0;
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      zoom(Math.exp(e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015)));
    };
    const reset = () => {
      Object.assign(cam, home);
      redraw();
    };
    const key = (e: KeyboardEvent) => {
      const turns: Record<string, () => void> = {
        ArrowLeft: () => (cam.yaw += 0.15),
        ArrowRight: () => (cam.yaw -= 0.15),
        ArrowUp: () => (cam.pitch = Math.min(1.5, cam.pitch + 0.15)),
        ArrowDown: () => (cam.pitch = Math.max(-1.4, cam.pitch - 0.15)),
        "+": () => (cam.dist = Math.max(radius * 0.6, cam.dist / 1.2)),
        "=": () => (cam.dist = Math.max(radius * 0.6, cam.dist / 1.2)),
        "-": () => (cam.dist = Math.min(radius * 12, cam.dist * 1.2)),
        "0": () => Object.assign(cam, home),
      };
      if (!turns[e.key]) return;
      e.preventDefault();
      turns[e.key]();
      redraw();
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("dblclick", reset);
    el.addEventListener("keydown", key);
    const ro = new ResizeObserver(redraw);
    ro.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("dblclick", reset);
      el.removeEventListener("keydown", key);
      for (const b of Object.values(bufs)) gl.deleteBuffer(b);
      gl.deleteProgram(meshP);
      gl.deleteProgram(lineP);
    };
  }, [model, colour, onBed]);

  return (
    <div className={`relative ${className}`}>
      {model && <canvas ref={canvas} tabIndex={0} aria-label={`${label}: drag to turn, scroll or pinch to zoom, double-click to reset`} className="h-full w-full cursor-grab touch-none rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ginger/50 active:cursor-grabbing" />}
      {state.status === "loading" && <div className="absolute inset-0 flex items-center justify-center text-sm text-muted">Loading the model…</div>}
      {state.status === "error" && <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-muted">{state.message}</div>}
    </div>
  );
}

/** The 3D view in a dialog, for a library file: its name and size, the view, and the STL to download. */
export function ModelDialog({ slug, file, colour, onClose }: { slug: string; file: { id: number; title: string; size: [number, number, number] | null; bytes?: number }; colour?: string; onClose: () => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center" onClick={onClose}>
      <div role="dialog" aria-modal aria-label={file.title} className="flex w-full max-w-3xl flex-col gap-3 rounded-t-3xl border border-line bg-card p-4 sm:rounded-3xl sm:p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold">{file.title}</h2>
            {file.size && <div className="text-xs text-muted tabular">{file.size.map((v) => Math.round(v)).join(" × ")} mm, as it sits on the bed</div>}
          </div>
          <button className="btn shrink-0" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <ModelView url={`/api/libraries/${slug}/files/${file.id}/preview.bin`} colour={colour} className="h-[60vh] max-h-[640px] min-h-[280px] rounded-2xl bg-bg2" />
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          <span>Drag to turn · scroll or pinch to zoom · double-click to reset. A light copy: download the STL for the real thing.</span>
          <a className="btn-primary" href={`/api/libraries/${slug}/files/${file.id}/raw`} download>
            Download STL
          </a>
        </div>
      </div>
    </div>
  );
}
