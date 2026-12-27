import { AVATAR, headDepth } from "./avatar";
import {
  mulberry32,
  rasterizeText,
  sampleFace,
  sampleText,
  type FacePoints,
  type TextRaster,
} from "./sampling";
import { EYE_FS, PARTICLE_FS, PARTICLE_VS, QUAD_VS, TEXT_FS } from "./shaders";
import { TL } from "./timeline";

type Options = {
  /** Tall scroll track; its overshoot past one viewport drives the shot. */
  track: HTMLElement;
  /** Sticky viewport the canvas lives in. */
  stage: HTMLElement;
  canvas: HTMLCanvasElement;
  /** Hero wrapper; fades out as the words break up. */
  hero: HTMLElement;
  /** Headline the particles come from. */
  source: HTMLElement;
  /** Heading they turn into. */
  target: HTMLElement;
};

type Program = { id: WebGLProgram; u: Record<string, WebGLUniformLocation | null> };
type Text = TextRaster & { tex: WebGLTexture; dot: number };

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const ramp = (a: number, b: number, v: number) => clamp01((v - a) / (b - a));
const smooth = (t: number) => t * t * (3 - 2 * t);

const PAPER = "#FFFFFF";
const INK = "#0A0B0A";
const GLYPHS = ["{", "}", "<", ">", "/", ";", "(", ")", "=", "*", "[", "]", "&", "#", "+", "$"];

export function createEyeDive(opts: Options): () => void {
  const { track, stage, canvas, hero, source, target } = opts;
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false })!;

  let W = 0, H = 0, dpr = 1, count = 0;
  let raf = 0, last = 0, progress = -1;
  let visible = false, alive = true, ready = false;
  let img: HTMLImageElement | null = null;
  let face: FacePoints | null = null;
  let src: Text | null = null;
  let dst: Text | null = null;
  const pointer = { x: 0, y: 0, tx: 0, ty: 0, on: 0, ton: 0 };

  // ── GL resources ────────────────────────────────────────────────────────
  let points: Program, text: Program, eye: Program;
  let quadVao: WebGLVertexArrayObject, pointVao: WebGLVertexArrayObject;
  let buffers: WebGLBuffer[] = [];
  let atlas: WebGLTexture;

  const compile = (vs: string, fs: string): Program => {
    const id = gl.createProgram()!;
    for (const [type, code] of [
      [gl.VERTEX_SHADER, vs],
      [gl.FRAGMENT_SHADER, fs],
    ] as const) {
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
    const total = gl.getProgramParameter(id, gl.ACTIVE_UNIFORMS) ?? 0;
    for (let i = 0; i < total; i++) {
      const { name } = gl.getActiveUniform(id, i)!;
      u[name] = gl.getUniformLocation(id, name);
    }
    return { id, u };
  };

  const upload = (source: HTMLCanvasElement) => {
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  };

  const initGL = () => {
    points = compile(PARTICLE_VS, PARTICLE_FS);
    text = compile(QUAD_VS, TEXT_FS);
    eye = compile(QUAD_VS, EYE_FS);

    quadVao = gl.createVertexArray()!;
    gl.bindVertexArray(quadVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]),
      gl.STATIC_DRAW
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    pointVao = gl.createVertexArray()!;
    gl.bindVertexArray(pointVao);
    buffers = [2, 4, 3, 4].map((size, loc) => {
      const b = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      return b;
    });
    gl.bindVertexArray(null);

    const sheet = document.createElement("canvas");
    sheet.width = sheet.height = 256;
    const ctx = sheet.getContext("2d")!;
    ctx.font = "500 50px 'Roboto Mono', monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#fff";
    GLYPHS.forEach((g, i) => ctx.fillText(g, (i % 4) * 64 + 32, Math.floor(i / 4) * 64 + 34));
    atlas = upload(sheet);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  };

  // ── Geometry: words → face → words ──────────────────────────────────────
  const build = () => {
    if (!alive || !img || gl.isContextLost()) return;
    W = canvas.clientWidth;
    H = canvas.clientHeight;
    if (!W || !H) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);

    const n = W < 768 ? 28000 : 72000;
    const rnd = mulberry32(7);
    if (!face || n !== count) face = sampleFace(img, n, rnd);
    count = n;

    const a = rasterizeText(source, dpr);
    const b = rasterizeText(target, dpr);
    const pa = a && sampleText(a, n, rnd);
    const pb = b && sampleText(b, n, rnd);
    if (!a || !b || !pa || !pb) return;

    // Irises first, so the lids are painted over them when they look around.
    const order = Array.from({ length: n }, (_, i) => i);
    const kind = (i: number) => (face!.data[i * 4 + 3] > 0 ? 0 : 1);
    order.sort((i, j) => kind(i) - kind(j));

    const arrays = [new Float32Array(n * 2), new Float32Array(n * 4), new Float32Array(n * 3), new Float32Array(n * 4)];
    order.forEach((from, to) => {
      arrays[0].set(pa.data.subarray(from * 3, from * 3 + 2), to * 2);
      arrays[1].set(face!.data.subarray(from * 4, from * 4 + 4), to * 4);
      arrays[2].set(pb.data.subarray(from * 3, from * 3 + 3), to * 3);
      arrays[3].set([rnd(), rnd(), rnd(), rnd()], to * 4);
    });
    arrays.forEach((data, i) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffers[i]);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    });

    if (src) gl.deleteTexture(src.tex);
    if (dst) gl.deleteTexture(dst.tex);
    src = { ...a, tex: upload(a.canvas), dot: Math.sqrt(pa.cell) * 1.45 };
    dst = { ...b, tex: upload(b.canvas), dot: Math.sqrt(pb.cell) * 1.45 };
    ready = true;
    wake();
  };

  // ── DOM side: hand the words over to the canvas and back ────────────────
  const set = (el: HTMLElement, prop: "opacity" | "backgroundColor" | "visibility", v: string) => {
    if (el.style[prop] !== v) el.style[prop] = v;
  };
  const syncDom = (p: number, live: boolean) => {
    const started = live && p > 0.0005;
    const chrome = 1 - ramp(0.005, 0.09, p);
    set(source, "opacity", started ? "0" : "1");
    set(hero, "opacity", chrome.toFixed(3));
    set(hero, "visibility", chrome > 0 ? "visible" : "hidden");
    set(target, "opacity", live && p < TL.done ? "0" : "1");
    set(stage, "backgroundColor", p > TL.diveEnd ? INK : PAPER);
  };

  const readProgress = () => {
    const r = track.getBoundingClientRect();
    return clamp01(-r.top / Math.max(1, r.height - H));
  };

  // ── Frame ───────────────────────────────────────────────────────────────
  const frame = (now: number) => {
    raf = 0;
    if (!alive || !visible || !ready || !src || !dst) return;
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    const time = now / 1000;

    const goal = readProgress();
    if (progress < 0) progress = goal;
    progress += (goal - progress) * (1 - Math.exp(-dt * 11));
    if (Math.abs(goal - progress) < 0.0002) progress = goal;
    const p = progress;

    const follow = 1 - Math.exp(-dt * 7);
    pointer.x += (pointer.tx - pointer.x) * follow;
    pointer.y += (pointer.ty - pointer.y) * follow;
    pointer.on += (pointer.ton - pointer.on) * follow;

    syncDom(p, true);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    raf = requestAnimationFrame(frame);
    if (p <= 0.0005 || p >= TL.done) return;

    // camera
    const cam = Math.max(W, H) * 1.15;
    const faceS = Math.min((H * 0.84) / AVATAR.height, (W * 0.9) / AVATAR.width);
    const dive = ramp(TL.diveStart, TL.diveEnd, p);
    const calm = 1 - smooth(ramp(0, 0.35, dive));
    const nx = (pointer.x / (W / 2)) * pointer.on;
    const ny = (pointer.y / (H / 2)) * pointer.on;
    // the head keeps turning towards you while it assembles
    const yaw = calm * (nx * 0.3 + Math.sin(time * 0.5) * 0.05) - 0.75 * (1 - smooth(ramp(0.12, 0.47, p)));
    const pitch = calm * (-ny * 0.18 + Math.cos(time * 0.4) * 0.025);

    // project the pupil exactly like the vertex shader does
    const e = AVATAR.eyes[0];
    const gx = nx * 11 * calm, gy = ny * 6 * calm;
    let x = (e.x - AVATAR.center.x + gx) * faceS;
    let y = (e.y - AVATAR.center.y + gy) * faceS;
    let z = headDepth(e.x, e.y) * faceS;
    [x, z] = [x * Math.cos(yaw) + z * Math.sin(yaw), z * Math.cos(yaw) - x * Math.sin(yaw)];
    [y, z] = [y * Math.cos(pitch) - z * Math.sin(pitch), z * Math.cos(pitch) + y * Math.sin(pitch)];
    const k = cam / (cam - z);
    const fx = x * k, fy = y * k;

    // exponential push-in, so the speed feels constant all the way down
    const pupilPx = AVATAR.pupilRadius * faceS * k;
    const maxZoom = (Math.hypot(W, H) * 0.7) / pupilPx;
    const push = dive * dive * (1.7 - 0.7 * dive);
    const zoom = Math.exp(Math.log(maxZoom) * push);
    const aim = 1 - smooth(ramp(0, 0.6, dive));
    const tx = fx * aim, ty = fy * aim;
    const dilate = 1 + 0.75 * smooth(ramp(0.45, 1, dive));

    // both headings are measured live, so they stay glued to the real layout
    const c = canvas.getBoundingClientRect();
    const place = (el: HTMLElement, t: Text): [number, number] => {
      const r = el.getBoundingClientRect();
      const snap = (v: number) => Math.round(v * dpr) / dpr;
      return [snap(r.left) - c.left + t.cx - W / 2, snap(r.top) - c.top + t.cy - H / 2];
    };
    const srcC = place(source, src);
    const dstC = place(target, dst);

    const drawText = (t: Text, center: [number, number], mode: number) => {
      gl.useProgram(text.id);
      gl.bindVertexArray(quadVao);
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      gl.uniform2f(text.u.uRes, W, H);
      gl.uniform2f(text.u.uCenter, center[0], center[1]);
      gl.uniform2f(text.u.uSize, t.width, t.height);
      gl.uniform1f(text.u.uP, p);
      gl.uniform1i(text.u.uMode, mode);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };

    const drawPoints = (mode: number, trail: number) => {
      const { id, u } = points;
      gl.useProgram(id);
      gl.bindVertexArray(pointVao);
      gl.bindTexture(gl.TEXTURE_2D, atlas);
      gl.uniform1i(u.uMode, mode);
      gl.uniform1f(u.uTrail, trail);
      gl.uniform1f(u.uP, p);
      gl.uniform1f(u.uTime, time % 1000);
      gl.uniform1f(u.uDpr, dpr);
      gl.uniform2f(u.uRes, W, H);
      gl.uniform2f(u.uSrcC, srcC[0], srcC[1]);
      gl.uniform2f(u.uSrcSize, src!.width, src!.height);
      gl.uniform2f(u.uDstC, dstC[0], dstC[1]);
      gl.uniform2f(u.uDstSize, dst!.width, dst!.height);
      gl.uniform1f(u.uSrcDot, src!.dot);
      gl.uniform1f(u.uDstDot, dst!.dot);
      gl.uniform1f(u.uFaceDot, face!.pitch * faceS * 1.12);
      gl.uniform1f(u.uFaceS, faceS);
      gl.uniform2f(u.uRot, yaw, pitch);
      gl.uniform2f(u.uGaze, gx, gy);
      gl.uniform1f(u.uCam, cam);
      gl.uniform1f(u.uZoom, zoom);
      gl.uniform2f(u.uFocus, fx, fy);
      gl.uniform2f(u.uFocusTo, tx, ty);
      gl.uniform3f(u.uPointer, pointer.x, pointer.y, pointer.on * calm);
      gl.uniform1f(u.uPupilPx, dive >= 1 ? 1e6 : pupilPx * zoom * dilate);
      gl.drawArrays(gl.POINTS, 0, count);
    };

    if (p < TL.erodeEnd + 0.01) drawText(src, srcC, 0);
    if (dive < 1) drawPoints(0, 0);
    if (dive > 0) {
      gl.useProgram(eye.id);
      gl.bindVertexArray(quadVao);
      gl.uniform2f(eye.u.uRes, W, H);
      gl.uniform2f(eye.u.uCenter, 0, 0);
      gl.uniform2f(eye.u.uSize, W, H);
      gl.uniform2f(eye.u.uFocusTo, tx, ty);
      gl.uniform1f(eye.u.uScale, faceS * k * zoom);
      gl.uniform1f(eye.u.uDilate, dilate);
      gl.uniform1f(eye.u.uOpen, smooth(ramp(0.35, 0.8, dive)));
      gl.uniform1f(eye.u.uAlpha, smooth(ramp(1.3, 4, zoom)));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (zoom > 6) for (let i = 6; i >= 0; i--) drawPoints(1, i);
    }
    if (p > TL.landStart - 0.01) drawText(dst, dstC, 1);
  };

  const wake = () => {
    if (!raf && visible && alive) {
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
  };

  // ── Wiring ──────────────────────────────────────────────────────────────
  const onPointer = (ev: PointerEvent) => {
    if (ev.pointerType === "touch") return;
    pointer.tx = ev.clientX - W / 2;
    pointer.ty = ev.clientY - H / 2;
    pointer.ton = 1;
  };
  const onLeave = () => (pointer.ton = 0);

  const seen = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) wake();
    else if (ready) {
      // Left the shot: settle on whichever end we scrolled out of.
      progress = readProgress();
      syncDom(progress, true);
    }
  });

  let timer = 0;
  const rebuild = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(build, 120);
  };
  const resized = new ResizeObserver(rebuild);

  const onLost = (ev: Event) => {
    ev.preventDefault();
    ready = false;
    src = dst = null;
    syncDom(readProgress(), false);
  };
  const onRestored = () => {
    initGL();
    build();
  };

  initGL();
  const image = new Image();
  image.src = AVATAR.url;
  // Glyphs must be measured in their final fonts, or the copies won't line up.
  Promise.all([image.decode(), document.fonts.ready]).then(
    () => {
      if (!alive) return;
      img = image;
      build();
      resized.observe(canvas);
      resized.observe(source);
      resized.observe(target);
    },
    () => undefined // no portrait, no show: the page still reads normally
  );
  seen.observe(track);
  document.fonts.addEventListener("loadingdone", rebuild);
  window.addEventListener("pointermove", onPointer, { passive: true });
  document.documentElement.addEventListener("pointerleave", onLeave);
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);

  return () => {
    alive = false;
    cancelAnimationFrame(raf);
    window.clearTimeout(timer);
    seen.disconnect();
    resized.disconnect();
    document.fonts.removeEventListener("loadingdone", rebuild);
    window.removeEventListener("pointermove", onPointer);
    document.documentElement.removeEventListener("pointerleave", onLeave);
    canvas.removeEventListener("webglcontextlost", onLost);
    canvas.removeEventListener("webglcontextrestored", onRestored);
    if (src) gl.deleteTexture(src.tex);
    if (dst) gl.deleteTexture(dst.tex);
    gl.deleteTexture(atlas);
    buffers.forEach((b) => gl.deleteBuffer(b));
    [points, text, eye].forEach((prog) => gl.deleteProgram(prog.id));
    for (const el of [source, hero, target]) {
      el.style.opacity = "";
      el.style.visibility = "";
    }
  };
}
