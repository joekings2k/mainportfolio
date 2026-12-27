import { AVATAR, headDepth } from "./avatar";

/** Small seeded PRNG so the choreography is identical on every visit. */
export function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type TextRaster = {
  canvas: HTMLCanvasElement;
  /** Size in CSS px. */
  width: number;
  height: number;
  /** Raster centre relative to the element's top-left, in CSS px. */
  cx: number;
  cy: number;
};

/**
 * Redraw a DOM element's text into a canvas, glyph for glyph, at the positions
 * the browser laid it out. Measuring each character's own Range means wrapping,
 * kerning, letter-spacing and mixed fonts are all inherited from the real
 * layout, so the canvas copy sits exactly on top of the original.
 */
export function rasterizeText(el: HTMLElement, dpr: number): TextRaster | null {
  const PAD = 48;
  // Browsers snap text to the device pixel grid; do the same, or the copy is
  // off by a fraction of a pixel and the hand-over shows as a flicker.
  const snap = (v: number) => Math.round(v * dpr) / dpr;
  const box = el.getBoundingClientRect();
  const left = snap(box.left);
  const top = snap(box.top);
  const glyphs: { ch: string; x: number; y: number; style: CSSStyleDeclaration }[] = [];
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx || !box.width) return null;

  const fontOf = (s: CSSStyleDeclaration, scale = 1) =>
    `${s.fontStyle} ${s.fontWeight} ${parseFloat(s.fontSize) * scale}px ${s.fontFamily}`;

  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  const range = document.createRange();
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const style = getComputedStyle(node.parentElement!);
    // Layout rounds the ascent in device pixels, so measure it at that size.
    ctx.font = fontOf(style, dpr);
    const ascent = Math.round(ctx.measureText("H").fontBoundingBoxAscent) / dpr;
    for (let i = 0; i < node.length; i++) {
      const ch = node.data[i];
      if (/\s/.test(ch)) continue;
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const q = range.getBoundingClientRect();
      if (!q.width) continue;
      glyphs.push({ ch, x: q.left - left, y: snap(q.top + ascent) - top, style });
      l = Math.min(l, q.left - left);
      t = Math.min(t, q.top - top);
      r = Math.max(r, q.right - left);
      b = Math.max(b, q.bottom - top);
    }
  }
  if (!glyphs.length) return null;

  l = Math.floor(l) - PAD;
  t = Math.floor(t) - PAD;
  const width = Math.ceil(r) + PAD - l;
  const height = Math.ceil(b) + PAD - t;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, -l * dpr, -t * dpr);

  // Glow first, crisp glyphs second, so no glyph is tinted by its neighbour.
  for (const glow of [true, false]) {
    for (const g of glyphs) {
      const shadow = /^(rgba?\([^)]+\)) 0px 0px ([\d.]+)px/.exec(g.style.textShadow);
      if (glow && !shadow) continue;
      ctx.shadowColor = glow ? shadow![1] : "transparent";
      ctx.shadowBlur = glow ? parseFloat(shadow![2]) * dpr : 0;
      ctx.font = fontOf(g.style);
      ctx.fillStyle = g.style.color;
      ctx.fillText(g.ch, g.x, g.y);
    }
  }
  return { canvas, width, height, cx: l + width / 2, cy: t + height / 2 };
}

/** Sort key: mostly left-to-right, loosened so streams cross a little. */
const flowOrder = (x: number, spread: number, rnd: () => number) =>
  x / spread + rnd() * 0.3;

export type TextPoints = {
  /** x, y (CSS px from the raster centre), greenness 0..1 */
  data: Float32Array;
  /** Average area one particle has to cover, in CSS px². */
  cell: number;
};

/** Scatter `n` points over the solid part of the glyphs. */
export function sampleText(
  raster: TextRaster,
  n: number,
  rnd: () => number
): TextPoints | null {
  const { canvas, width, height } = raster;
  const { width: w, height: h } = canvas;
  const px = canvas.getContext("2d")!.getImageData(0, 0, w, h).data;
  const ink: number[] = [];
  for (let i = 0; i < w * h; i++) if (px[i * 4 + 3] > 165) ink.push(i);
  if (!ink.length) return null;

  const pts: { x: number; y: number; g: number; k: number }[] = [];
  for (let j = 0; j < n; j++) {
    // Stratified pick: even coverage without visible clumps.
    const i = ink[Math.floor(((j + rnd()) / n) * ink.length)];
    const x = (((i % w) + rnd()) / w - 0.5) * width;
    const y = ((Math.floor(i / w) + rnd()) / h - 0.5) * height;
    const g = Math.min(1, Math.max(0, (px[i * 4 + 1] - px[i * 4]) / 70));
    pts.push({ x, y, g, k: flowOrder(x, width, rnd) });
  }
  pts.sort((a, b) => a.k - b.k);
  const data = new Float32Array(n * 3);
  pts.forEach((p, j) => data.set([p.x, p.y, p.g], j * 3));
  return { data, cell: (ink.length / (w * h)) * ((width * height) / n) };
}

export type FacePoints = {
  /** x, y, z (image px from AVATAR.center), kind: 0 ink, 1 iris, 2 pupil */
  data: Float32Array;
  /** Stipple pitch in image px. */
  pitch: number;
};

/** Turn the portrait into an `n`-dot ink stipple. */
export function sampleFace(
  img: HTMLImageElement,
  n: number,
  rnd: () => number
): FacePoints {
  const { eyes, irisRadius, pupilRadius, glint, center } = AVATAR;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;

  const inkGrid = (gw: number) => {
    const gh = Math.round((gw * AVATAR.height) / AVATAR.width);
    canvas.width = gw;
    canvas.height = gh;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, gw, gh);
    const px = ctx.getImageData(0, 0, gw, gh).data;
    const k = AVATAR.width / gw;
    const ink = new Float32Array(gw * gh);
    let sum = 0;
    for (let i = 0; i < gw * gh; i++) {
      const x = (i % gw) * k;
      const y = Math.floor(i / gw) * k;
      // The irises are rebuilt below as loose discs so they can look around.
      // Above the lid line the dark pixels belong to the lashes: keep those.
      const inIris = eyes.some(
        (e) => y > e.y - 27 && Math.hypot(x - e.x, y - e.y) < irisRadius + 2
      );
      if (inIris) continue;
      const luma =
        (px[i * 4] * 0.2126 + px[i * 4 + 1] * 0.7152 + px[i * 4 + 2] * 0.0722) / 255;
      ink[i] = (px[i * 4 + 3] / 255) * Math.pow(1 - luma, 2);
      sum += ink[i];
    }
    return { ink, sum, gw, gh, k };
  };

  // Pick the grid whose total ink is about n dots.
  const probe = inkGrid(400);
  const { ink, gw, gh, k } = inkGrid(Math.round(400 * Math.sqrt((n * 0.96) / probe.sum)));

  type P = { x: number; y: number; kind: number; k: number };
  const pts: P[] = [];
  const add = (x: number, y: number, kind: number) =>
    pts.push({ x, y, kind, k: flowOrder(x, AVATAR.width, rnd) });

  // Irises, solid enough to read as flat colour.
  const perEye = Math.round(((Math.PI * irisRadius ** 2) / (k * k)) * 1.5);
  for (const e of eyes) {
    for (let i = 0; i < perEye; i++) {
      const r = irisRadius * Math.sqrt((i + 0.5) / perEye);
      const a = i * 2.399963;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (Math.hypot(x - glint.x, y - glint.y) < glint.r) continue;
      if (y < -31 - 0.12 * x + 0.008 * x * x) continue; // under the upper lid
      add(e.x + x, e.y + y, r < pupilRadius ? 2 : 1);
    }
  }

  // Serpentine Floyd–Steinberg: an even, engraved-looking stipple.
  for (let y = 0; y < gh; y++) {
    const dir = y % 2 ? -1 : 1;
    for (let s = 0; s < gw; s++) {
      const x = dir > 0 ? s : gw - 1 - s;
      const i = y * gw + x;
      const on = ink[i] > 0.5 ? 1 : 0;
      const err = ink[i] - on;
      if (on) add((x + 0.5 + (rnd() - 0.5) * 0.5) * k, (y + 0.5 + (rnd() - 0.5) * 0.5) * k, 0);
      const ahead = x + dir;
      if (ahead >= 0 && ahead < gw) {
        ink[i + dir] += (err * 7) / 16;
        if (y + 1 < gh) ink[i + gw + dir] += err / 16;
      }
      const behind = x - dir;
      if (y + 1 < gh) {
        ink[i + gw] += (err * 5) / 16;
        if (behind >= 0 && behind < gw) ink[i + gw - dir] += (err * 3) / 16;
      }
    }
  }

  // Land on exactly n without touching the eyes.
  const inkStart = pts.findIndex((p) => p.kind === 0);
  while (pts.length > n) {
    const i = inkStart + Math.floor(rnd() * (pts.length - inkStart));
    pts[i] = pts[pts.length - 1];
    pts.pop();
  }
  while (pts.length < n) {
    const p = pts[inkStart + Math.floor(rnd() * (pts.length - inkStart))];
    add(p.x + (rnd() - 0.5) * k, p.y + (rnd() - 0.5) * k, 0);
  }

  pts.sort((a, b) => a.k - b.k);
  const data = new Float32Array(n * 4);
  pts.forEach((p, j) =>
    data.set([p.x - center.x, p.y - center.y, headDepth(p.x, p.y), p.kind], j * 4)
  );
  return { data, pitch: k };
}
