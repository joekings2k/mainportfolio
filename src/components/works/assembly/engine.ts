import type { ArchiveLang, WorkItem } from "../data";
import type { BoardPose } from "./flight";
import { RING, SLABS, buildBoard, buildRing, type Scene, type Slab } from "./scenes";
import {
  LINE_FS, LINE_VS, SHADOW_FS, SHADOW_VS, SLAB_FS, SLAB_VS,
} from "./shaders";

type Options = {
  /** Tall scroll track; its overshoot past one viewport drives the scenes. */
  track: HTMLElement;
  canvas: HTMLCanvasElement;
  /** DOM box the board sits in at rest. Layout stays in CSS's hands. */
  slot: HTMLElement;
  /** Text column; steps back while a board is in pieces. */
  info: HTMLElement;
  items: Record<ArchiveLang, WorkItem[]>;
  lang: ArchiveLang;
  /** The scene now on show, reported halfway through each rebuild. */
  onShow: (lang: ArchiveLang, slot: number) => void;
  onReady: () => void;
  onFail: () => void;
};

export type AssemblyEngine = {
  switchTo: (lang: ArchiveLang) => void;
  /** Keys go down under a press, so nothing is raised when the board leaves. */
  press: (down: boolean) => void;
  /**
   * The picture on show and exactly how it is standing. Immediate when the
   * board is whole; otherwise it is put together first.
   */
  lift: () => Promise<BoardPose | null>;
  destroy: () => void;
};

type Program = { id: WebGLProgram; u: Record<string, WebGLUniformLocation | null> };
type Mat3 = [number, number, number, number, number, number, number, number, number];

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const ramp = (a: number, b: number, v: number) => clamp01((v - a) / (b - a));
const smooth = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Quick start, soft landing with a hint of overshoot. */
const settle = (t: number) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;

// Column-major 3×3 rotations. x right, y down, z towards the viewer.
const rotX = (a: number): Mat3 => [1, 0, 0, 0, Math.cos(a), Math.sin(a), 0, -Math.sin(a), Math.cos(a)];
const rotY = (a: number): Mat3 => [Math.cos(a), 0, -Math.sin(a), 0, 1, 0, Math.sin(a), 0, Math.cos(a)];
const rotZ = (a: number): Mat3 => [Math.cos(a), Math.sin(a), 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 1];
const mul = (a: Mat3, b: Mat3): Mat3 => {
  const o = new Array(9) as Mat3;
  for (let c = 0; c < 3; c++)
    for (let r = 0; r < 3; r++)
      o[c * 3 + r] = a[r] * b[c * 3] + a[3 + r] * b[c * 3 + 1] + a[6 + r] * b[c * 3 + 2];
  return o;
};

const FLOATS = 28; // per slab instance
/** Stable pseudo-random per slab, so every visit plays the same. */
const noise = (i: number, k: number) => {
  const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return v - Math.floor(v);
};

export function createAssembly(opts: Options): AssemblyEngine {
  const { track, canvas, slot, info, items } = opts;
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: true })!;
  let aniso: EXT_texture_filter_anisotropic | null = null;
  const compact = window.innerWidth < 768;

  let lang = opts.lang;
  const lists: Partial<Record<ArchiveLang, Scene[]>> = {};
  let ring: Promise<Scene> | null = null;
  let textures = new Map<Scene, { art: WebGLTexture; base: WebGLTexture }>();

  let W = 0, H = 0, dpr = 1;
  let raf = 0, last = 0, cur = -1, alive = true, visible = false;
  let shown = "";
  let change: { from: Scene; to: Scene; lang: ArchiveLang; t: number } | null = null;
  let wanted: ArchiveLang = lang;
  let flat = 0, flatGoal = 0, onFlat: (() => void) | null = null;
  let pressed = false;
  let standing: Omit<BoardPose, "art"> | null = null;
  let whole = false;
  const pointer = { x: 0, y: 0, tx: 0, ty: 0, on: 0, ton: 0 };
  const hover = Array.from({ length: SLABS }, () => ({ z: 0, v: 0 }));
  const inst = new Float32Array(SLABS * FLOATS);
  const plate = new Float32Array(FLOATS);
  const lines = new Float32Array(SLABS * 4 * 2 * 4);

  // ── GL ──────────────────────────────────────────────────────────────────
  let slabProg: Program, shadowProg: Program, lineProg: Program;
  let slabVao: WebGLVertexArrayObject, quadVao: WebGLVertexArrayObject, lineVao: WebGLVertexArrayObject;
  let instBuf: WebGLBuffer, lineBuf: WebGLBuffer;
  let vertexCount = 0;

  const compile = (vs: string, fs: string): Program => {
    const id = gl.createProgram()!;
    for (const [type, code] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, code);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost())
        throw new Error(gl.getShaderInfoLog(s) ?? "shader error");
      gl.attachShader(id, s);
      gl.deleteShader(s);
    }
    gl.linkProgram(id);
    if (!gl.getProgramParameter(id, gl.LINK_STATUS) && !gl.isContextLost())
      throw new Error(gl.getProgramInfoLog(id) ?? "link error");
    const u: Program["u"] = {};
    const n = gl.getProgramParameter(id, gl.ACTIVE_UNIFORMS) ?? 0;
    for (let i = 0; i < n; i++) {
      const { name } = gl.getActiveUniform(id, i)!;
      u[name] = gl.getUniformLocation(id, name);
    }
    return { id, u };
  };

  const bindInstances = () => {
    gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
    let at = 0;
    [3, 3, 3, 3, 4, 4, 4, 4].forEach((size, i) => {
      gl.enableVertexAttribArray(2 + i);
      gl.vertexAttribPointer(2 + i, size, gl.FLOAT, false, FLOATS * 4, at * 4);
      gl.vertexAttribDivisor(2 + i, 1);
      at += size;
    });
  };

  const initGL = () => {
    aniso = gl.getExtension("EXT_texture_filter_anisotropic");
    slabProg = compile(SLAB_VS, SLAB_FS);
    shadowProg = compile(SHADOW_VS, SHADOW_FS);
    lineProg = compile(LINE_VS, LINE_FS);
    instBuf = gl.createBuffer()!;
    lineBuf = gl.createBuffer()!;

    // Outline of a rounded rectangle as (corner, direction) pairs.
    const ARC = 7;
    const rim: number[][] = [];
    [[1, 1, 0], [-1, 1, 90], [-1, -1, 180], [1, -1, 270]].forEach(([cx, cy, from]) => {
      for (let i = 0; i < ARC; i++) {
        const a = ((from + (90 * i) / (ARC - 1)) * Math.PI) / 180;
        rim.push([cx, cy, Math.cos(a), Math.sin(a)]);
      }
    });
    const v: number[] = [];
    rim.forEach((p, i) => {
      const q = rim[(i + 1) % rim.length];
      for (const [z, kind] of [[0.5, 0], [-0.5, 1]])
        v.push(0, 0, 0, 0, z, kind, ...p, z, kind, ...q, z, kind);
      v.push(...p, 0.5, 2, ...q, 0.5, 2, ...p, -0.5, 2, ...q, 0.5, 2, ...q, -0.5, 2, ...p, -0.5, 2);
    });
    vertexCount = v.length / 6;

    slabVao = gl.createVertexArray()!;
    gl.bindVertexArray(slabVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 16);
    bindInstances();

    quadVao = gl.createVertexArray()!;
    gl.bindVertexArray(quadVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 0, 0, 1, -1, 0, 0, -1, 1, 0, 0, 1, 1, 0, 0]),
      gl.STATIC_DRAW
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    bindInstances();

    lineVao = gl.createVertexArray()!;
    gl.bindVertexArray(lineVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthFunc(gl.LEQUAL);
  };

  const upload = (source: HTMLCanvasElement) => {
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    return tex;
  };
  const texturesOf = (s: Scene) => {
    let t = textures.get(s);
    if (!t) textures.set(s, (t = { art: upload(s.art), base: upload(s.base) }));
    return t;
  };
  const release = (keep: Scene[]) => {
    for (const [s, t] of textures) {
      if (keep.includes(s)) continue;
      gl.deleteTexture(t.art);
      gl.deleteTexture(t.base);
      textures.delete(s);
    }
  };

  // ── Content ─────────────────────────────────────────────────────────────
  const load = async (l: ArchiveLang) => {
    if (lists[l]) return lists[l]!;
    await document.fonts.ready;
    ring ??= buildRing();
    const width = compact ? 1024 : 2048;
    const boards = await Promise.all(items[l].map((item) => buildBoard(item, width)));
    return (lists[l] = [...boards, await ring]);
  };

  // ── Motion ──────────────────────────────────────────────────────────────
  type Pose = { x: number; y: number; z: number; yaw: number; w: number; h: number; r: number };

  const pose = (scene: Scene, s: Slab, i: number, B: number, time: number): Pose => {
    if (scene.kind === "board")
      return { x: s.x * B, y: s.y * B, z: 0, yaw: 0, w: s.w * B, h: s.h * B, r: s.r * B };
    const tier = Math.floor(i / RING.perTier);
    const dir = tier % 2 ? -1 : 1;
    const a = ((i % RING.perTier) / RING.perTier) * Math.PI * 2 + tier * 0.4 + dir * time * 0.22;
    const R = B * 0.42;
    return {
      x: Math.sin(a) * R, y: (tier - (RING.tiers - 1) / 2) * s.h * B * 1.08, z: Math.cos(a) * R - R * 0.35,
      yaw: a, w: s.w * B, h: s.h * B, r: s.r * B,
    };
  };

  const put = (buf: Float32Array, i: number, p: number[], m: Mat3, size: number[], a: number[], b: number[], fx: number[]) => {
    buf.set([...p, ...m, ...size, ...a, ...b, ...fx], i * FLOATS);
  };

  const frame = (now: number) => {
    raf = 0;
    if (!alive || !visible) return;
    raf = requestAnimationFrame(frame);
    const list = lists[lang];
    if (!list || gl.isContextLost()) return;
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    const time = now / 1000;

    // Upload at most one scene per frame, so scrolling never hitches.
    const pending = list.find((s) => !textures.has(s));
    if (pending) texturesOf(pending);

    // where are we?
    const c = canvas.getBoundingClientRect();
    const r = track.getBoundingClientRect();
    const last_ = list.length - 1;
    const goal = clamp01(-r.top / Math.max(1, r.height - H)) * last_;
    if (cur < 0) cur = goal;
    cur += (goal - cur) * (1 - Math.exp(-dt * 9));
    if (Math.abs(goal - cur) < 0.0005) cur = goal;

    // Switching stacks waits for the board to be seated, then rebuilds it.
    const seat = Math.round(cur);
    if (!change && wanted !== lang && lists[wanted] && Math.abs(cur - seat) < 0.12) {
      change = { from: list[seat], to: lists[wanted]![seat], lang: wanted, t: 0 };
    }

    let A: Scene, Bs: Scene, u: number, entry = 1;
    if (change) {
      change.t = Math.min(1, change.t + dt / 1.7);
      A = change.from; Bs = change.to; u = change.t;
      if (u >= 0.5 || A === Bs) report(change.lang, seat);
      if (u >= 1 || A === Bs) {
        lang = change.lang;
        change = null;
        release(lists[lang]!);
      }
    } else {
      const i = Math.min(last_ - 1, Math.floor(cur));
      A = list[i]; Bs = list[i + 1];
      u = ramp(0.14, 0.86, cur - i);
      report(lang, u < 0.5 ? i : i + 1);
      // before the stage pins, the first board is still flying in
      entry = clamp01(1 - r.top / H);
    }

    flat += (flatGoal - flat) * (1 - Math.exp(-dt * 11));
    if (flatGoal && flat > 0.995) {
      flat = 1;
      onFlat?.();
      onFlat = null;
    }
    if (flat > 0) u = lerp(u, Math.round(u), flat);

    const follow = 1 - Math.exp(-dt * 7);
    pointer.x += (pointer.tx - c.left - W / 2 - pointer.x) * follow;
    pointer.y += (pointer.ty - c.top - H / 2 - pointer.y) * follow;
    pointer.on += (pointer.ton - pointer.on) * follow;

    // 0 seated … 1 fully exploded
    const L = smooth(ramp(0, 0.34, u)) * (1 - smooth(ramp(0.64, 1, u)));
    const e = smooth(ramp(0.1, 1, entry));
    const calm = (1 - L) * (1 - flat) * e;
    const text = (1 - smooth(ramp(0.06, 0.55, L))) * smooth(ramp(0.75, 1, entry));
    track.style.setProperty("--work-in", smooth(ramp(0.7, 1, entry)).toFixed(3));
    info.style.opacity = text.toFixed(3);
    info.style.visibility = text > 0.02 ? "visible" : "hidden";
    slot.style.pointerEvents = L < 0.1 && entry >= 0.98 && !change ? "auto" : "none";

    const box = slot.getBoundingClientRect();
    const B = box.width;
    const restX = box.left - c.left + B / 2 - W / 2;
    const cy = box.top - c.top + box.height / 2 - H / 2;
    const toRing = Bs.kind === "ring" ? smooth(ramp(0.25, 0.9, u)) : A.kind === "ring" ? 1 - smooth(ramp(0.1, 0.75, u)) : 0;

    // board attitude: near face-on at rest, isometric when it comes apart
    const iso = L * (1 - toRing);
    // the text has stepped aside, so the exploded view takes the whole stage
    const cx = restX * (1 - iso * 0.8);
    const within = (v: number) => Math.max(-0.8, Math.min(0.8, v)) * pointer.on;
    const nx = within((pointer.x - cx) / W), ny = within((pointer.y - cy) / H);
    const upright = 1 - flat;
    const tiltX = (0.1 - ny * 0.22) * calm + 0.86 * iso + 0.5 * (1 - e) - 0.34 * toRing * upright;
    const tiltY = (-0.17 + nx * 0.3) * calm * (1 - toRing) + nx * 0.35 * toRing * upright;
    const tiltZ = -0.5 * iso + 0.35 * (1 - e);
    const board = mul(rotX(tiltX), mul(rotY(tiltY), rotZ(tiltZ)));
    const zoom = lerp(1, W < 768 ? 0.82 : 1.02, iso) * lerp(1, W < 768 ? 0.8 : 1.04, toRing * upright);
    const S = B * zoom;
    const cam = Math.max(W, H) * 1.35;
    whole = L < 0.004 && entry >= 0.999 && !change && toRing === 0;
    standing = {
      x: c.left + W / 2 + cx, y: c.top + H / 2 + cy, width: S,
      tilt: [tiltX, tiltY, tiltZ], camera: cam,
    };
    const sink = iso * S * 0.1; // keep the exploded tower centred

    for (let i = 0; i < SLABS; i++) {
      const a = A.slabs[i], b = Bs.slabs[i];
      // ripple outwards from the middle, with a little disorder
      const wait = (Math.hypot(a.x, a.y) * 0.8 + noise(i, 1) * 0.6) * 0.24;
      const t = ramp(0.24 + wait, 0.52 + wait, u);
      const f = smooth(t);
      const arc = Math.sin(Math.PI * f);
      const pa = pose(A, a, i, S, time), pb = pose(Bs, b, i, S, time);
      const g = settle(t);

      // hover: keys rise under the cursor, on springs
      const h = hover[i];
      const ghost = lerp(+a.ghost, +b.ghost, f);
      const dx = (pointer.x - cx) / S - lerp(a.x, b.x, f), dy = (pointer.y - cy) / S - lerp(a.y, b.y, f);
      const near = pressed ? 0 : calm * pointer.on * (1 - toRing) * Math.exp(-(dx * dx + dy * dy) / 0.016);
      const want = near * S * 0.075 * (1 - ghost * 0.65);
      h.v += ((want - h.z) * 170 - h.v * 15) * dt;
      h.z += h.v * dt;

      const lift = L * lerp(a.lift, b.lift, f) * S * 0.44 + arc * S * 0.1 + Math.max(0, h.z) * upright;
      const seatZ = 0.6 - ghost * 0.35;
      const thick = lerp(2 + 9 * clamp01(lift / 40), 7, toRing);

      // entry: slabs arrive from all over
      const k = 1 - smooth(ramp(noise(i, 2) * 0.35, 0.6 + noise(i, 2) * 0.4, entry));
      const x = lerp(pa.x, pb.x, g) + (noise(i, 3) - 0.5) * W * 1.5 * k;
      const y = lerp(pa.y, pb.y, g) + (noise(i, 4) - 0.35) * H * 1.1 * k;
      const z = lerp(pa.z, pb.z, f) + lift + seatZ - thick / 2 + (noise(i, 5) - 0.3) * S * 0.9 * k;
      // spares are a hair smaller, so they never peek out from underneath
      const w = lerp(pa.w, pb.w, f) / 2 - ghost, hh = lerp(pa.h, pb.h, f) / 2 - ghost;
      const axis = A.kind === "ring" || Bs.kind === "ring" || noise(i, 6) > 0.42 ? 0 : 1;

      const spin = Math.PI * f;
      let m = axis ? rotX(spin) : rotY(spin);
      m = mul(rotY(lerp(pa.yaw, pb.yaw, f)), m);
      if (k > 0) m = mul(mul(rotZ((noise(i, 7) - 0.5) * 3 * k), rotX((noise(i, 8) - 0.5) * 5 * k)), m);

      put(inst, i, [x, y, z], m, [w, hh, thick, lerp(pa.r, pb.r, f)], a.uv, b.uv, [f, axis, ghost, lift]);

      // guides
      const top = z - thick / 2;
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy], j) => {
        const px = x + sx * w * 0.94, py = y + sy * hh * 0.94;
        lines.set([px, py, 0.5, 0, px, py, Math.max(0.5, top), Math.max(0, top)], (i * 4 + j) * 8);
      });
    }

    const plateScale = (1 - toRing) * smooth(ramp(0.35, 0.95, entry));
    const ph = [(S / 2) * plateScale, (S / 2 / lerp(A.kind === "ring" ? Bs.aspect : A.aspect, Bs.kind === "ring" ? A.aspect : Bs.aspect, smooth(ramp(0.3, 0.7, u)))) * plateScale];
    put(plate, 0, [0, 0, -7], [1, 0, 0, 0, 1, 0, 0, 0, 1], [ph[0], ph[1], 14, S * 0.012], [0, 0, 1, 1], [0, 0, 1, 1], [0, 0, 0, 0]);

    // ── draw ──
    const ta = texturesOf(A), tb = texturesOf(Bs);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (entry <= 0) return;
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    const common = ({ id, u: loc }: Program) => {
      gl.useProgram(id);
      gl.uniform2f(loc.uRes, W, H);
      gl.uniform2f(loc.uCenter, cx, cy + sink);
      gl.uniform1f(loc.uCam, cam);
      gl.uniformMatrix3fv(loc.uBoard, false, board);
    };
    const bind = (a: WebGLTexture, b: WebGLTexture) => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, a);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, b);
    };

    common(slabProg);
    gl.uniform1i(slabProg.u.uTexA, 0);
    gl.uniform1i(slabProg.u.uTexB, 1);
    gl.uniform1f(slabProg.u.uFlat, flat);
    gl.uniform2f(slabProg.u.uGlint, nx * 2, ny * 2);
    gl.uniform1f(slabProg.u.uDimA, Bs.kind === "ring" ? smooth(ramp(0.6, 0.9, u)) : 0);
    gl.uniform1f(slabProg.u.uSweep, A.kind === "ring" ? 1 : Bs.kind === "ring" ? 0 : ramp(0.3, 0.72, u));
    gl.bindVertexArray(slabVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
    if (plateScale > 0.001) {
      bind(ta.base, tb.base);
      gl.uniform1i(slabProg.u.uPlate, 1);
      gl.bufferData(gl.ARRAY_BUFFER, plate, gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, vertexCount, 1);
    }
    gl.bufferData(gl.ARRAY_BUFFER, inst, gl.DYNAMIC_DRAW);

    if (plateScale > 0.5) {
      gl.enable(gl.BLEND);
      gl.depthMask(false);
      common(shadowProg);
      gl.uniform2f(shadowProg.u.uPlateHalf, ph[0], ph[1]);
      gl.bindVertexArray(quadVao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, SLABS);
      gl.disable(gl.BLEND);
      gl.depthMask(true);
    }

    gl.useProgram(slabProg.id);
    bind(ta.art, tb.art);
    gl.uniform1i(slabProg.u.uPlate, 0);
    gl.bindVertexArray(slabVao);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, vertexCount, SLABS);

    const guide = L * (1 - toRing) * 0.6;
    if (guide > 0.01) {
      gl.enable(gl.BLEND);
      gl.depthMask(false);
      common(lineProg);
      gl.uniform1f(lineProg.u.uAlpha, guide);
      gl.bindVertexArray(lineVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf);
      gl.bufferData(gl.ARRAY_BUFFER, lines, gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.LINES, 0, SLABS * 8);
      gl.depthMask(true);
    }
  };

  const report = (l: ArchiveLang, s: number) => {
    const key = `${l}:${s}`;
    if (key === shown) return;
    shown = key;
    opts.onShow(l, s);
  };

  // ── Wiring ──────────────────────────────────────────────────────────────
  const wake = () => {
    if (!raf && visible && alive) {
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
  };
  const resize = () => {
    // Leaving the page collapses the canvas to nothing. Reallocating its buffer
    // then would stall the GPU right as the page transition takes off.
    if (!canvas.clientWidth) return;
    W = canvas.clientWidth;
    H = canvas.clientHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(W * dpr));
    canvas.height = Math.max(1, Math.round(H * dpr));
  };
  const onPointer = (ev: PointerEvent) => {
    if (ev.pointerType === "touch") return;
    // Kept in viewport space: the canvas scrolls under a resting pointer.
    pointer.tx = ev.clientX;
    pointer.ty = ev.clientY;
    pointer.ton = 1;
  };
  const onLeave = () => (pointer.ton = 0);
  const onLost = (ev: Event) => {
    ev.preventDefault();
    textures = new Map();
  };
  const onRestored = () => {
    initGL();
    wake();
  };

  initGL();
  resize();
  const resized = new ResizeObserver(resize);
  resized.observe(canvas);
  const seen = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    wake();
  });
  seen.observe(track);

  // Nothing is downloaded or cut until the section is within reach.
  const near = new IntersectionObserver(
    ([entry]) => {
      if (!entry.isIntersecting) return;
      near.disconnect();
      load(lang).then(
        () => {
          if (!alive) return;
          opts.onReady();
          wake();
          load(lang === "js" ? "go" : "js").catch(() => undefined);
        },
        () => alive && opts.onFail()
      );
    },
    { rootMargin: "150% 0px" }
  );
  near.observe(track);
  window.addEventListener("pointermove", onPointer, { passive: true });
  document.documentElement.addEventListener("pointerleave", onLeave);
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);

  return {
    switchTo(l) {
      wanted = l;
      load(l).catch(() => alive && opts.onFail());
    },
    press(down) {
      pressed = down;
    },
    lift() {
      const list = lists[lang];
      if (!list || cur < 0) return Promise.resolve(null);
      const { art, kind } = list[Math.round(cur)];
      if (kind !== "board") return Promise.resolve(null);
      const pose = () => (standing ? { ...standing, art } : null);
      if (whole) return Promise.resolve(pose());
      flatGoal = 1;
      return new Promise((done) => {
        // runs before the pose is refreshed, so read it a frame later
        onFlat = () => requestAnimationFrame(() => done(pose()));
      });
    },
    destroy() {
      alive = false;
      cancelAnimationFrame(raf);
      seen.disconnect();
      near.disconnect();
      resized.disconnect();
      window.removeEventListener("pointermove", onPointer);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      release([]);
      gl.deleteBuffer(instBuf);
      gl.deleteBuffer(lineBuf);
      [slabProg, shadowProg, lineProg].forEach((p) => gl.deleteProgram(p.id));
      info.style.opacity = "";
      info.style.visibility = "";
    },
  };
}
