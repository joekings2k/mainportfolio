import { archive, type WorkItem } from "../data";
import type { ArchCover } from "../coverArt";
import { BOARD_SIZE, PARTS, gridParts, type PartMap, type Rect } from "./parts";

/** Every scene is built from the same number of slabs, so any can become any. */
export const SLABS = 24;
export const RING = { perTier: 8, tiers: 3 };

export type Slab = {
  /** Centre and size, in board widths, origin at the board centre. */
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
  uv: [number, number, number, number];
  /** How high it floats in the exploded view, 0..1. */
  lift: number;
  /** Spare slab: rides under a real one as its wireframe. */
  ghost: boolean;
};

export type Scene = {
  kind: "board" | "ring";
  aspect: number;
  /** Full picture, used on the slabs. */
  art: HTMLCanvasElement;
  /** Same picture with every component cut out, used on the plate. */
  base: HTMLCanvasElement;
  slabs: Slab[];
};

const SANS = "'Plus Jakarta Sans', sans-serif";
const MONO = "'Roboto Mono', monospace";
const GREEN = "#7BC47F";

const makeCanvas = (w: number, h: number) => {
  const c = document.createElement("canvas");
  c.width = Math.round(w);
  c.height = Math.round(h);
  return [c, c.getContext("2d", { willReadFrequently: true })!] as const;
};

const rounded = (ctx: CanvasRenderingContext2D, [x, y, w, h, r = 0]: Rect) => {
  const k = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.arcTo(x + w, y, x + w, y + h, k);
  ctx.arcTo(x + w, y + h, x, y + h, k);
  ctx.arcTo(x, y + h, x, y, k);
  ctx.arcTo(x, y, x + w, y, k);
  ctx.closePath();
};

const loadImage = async (src: string) => {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
};

/** Average colour just outside a rectangle: what the hole should look like. */
const surround = (ctx: CanvasRenderingContext2D, [x, y, w, h]: Rect) => {
  const { width, height } = ctx.canvas;
  const c = [0, 0, 0];
  let n = 0;
  for (let i = 0; i <= 6; i++) {
    for (const [px, py] of [
      [x + (w * i) / 6, y - 4],
      [x + (w * i) / 6, y + h + 4],
      [x - 4, y + (h * i) / 6],
      [x + w + 4, y + (h * i) / 6],
    ]) {
      if (px < 0 || py < 0 || px >= width || py >= height) continue;
      const d = ctx.getImageData(px, py, 1, 1).data;
      for (let j = 0; j < 3; j++) c[j] += d[j];
      n++;
    }
  }
  return n ? c.map((v) => Math.round(v / n)) : [18, 20, 18];
};

/** Cut a picture into slabs plus the plate they came out of. */
const cut = (art: HTMLCanvasElement, map: PartMap): Scene => {
  const [sw, sh] = map.size;
  const bw = Math.min(1280, art.width);
  const k = bw / sw;
  const [base, ctx] = makeCanvas(bw, sh * k);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(art, 0, 0, base.width, base.height);

  const scaled = map.rects.map((r) => r.map((v) => (v ?? 0) * k) as Rect);
  const fills = scaled.map((r) => surround(ctx, r));
  scaled.forEach((r, i) => {
    const [cr, cg, cb] = fills[i];
    rounded(ctx, r);
    ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
    ctx.fill();
    // the empty socket, hidden whenever the slab is seated
    const [x, y, w, h, rad = 0] = r;
    rounded(ctx, [x + 2.5, y + 2.5, Math.max(1, w - 5), Math.max(1, h - 5), rad]);
    const bright = cr * 0.3 + cg * 0.59 + cb * 0.11 > 130;
    ctx.fillStyle = bright ? "rgba(10,11,10,.07)" : "rgba(0,0,0,.35)";
    ctx.fill();
    ctx.setLineDash([7, 5]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = bright ? "rgba(20,90,45,.75)" : "rgba(123,196,127,.8)";
    ctx.stroke();
  });

  // Large to small: big slabs stay low, small ones float highest, and between
  // scenes large pieces turn into large pieces.
  const order = [...map.rects].sort((a, b) => b[2] * b[3] - a[2] * a[3]).slice(0, SLABS);
  const slabs: Slab[] = order.map(([x, y, w, h, r = 0], i) => ({
    x: (x + w / 2 - sw / 2) / sw,
    y: (y + h / 2 - sh / 2) / sw,
    w: w / sw,
    h: h / sw,
    r: r / sw,
    uv: [x / sw, y / sh, w / sw, h / sh],
    lift: 0.22 + 0.78 * (i / Math.max(1, order.length - 1)),
    ghost: false,
  }));
  const real = slabs.length;
  for (let i = 0; slabs.length < SLABS; i++) {
    const s = slabs[i % real];
    slabs.push({ ...s, lift: s.lift * 0.45, ghost: true });
  }
  return { kind: "board", aspect: sw / sh, art, base, slabs };
};

/** Backend projects have no screenshot, so their system diagram is the UI. */
const drawArchitecture = (item: { title: string; note: string; stack: string[]; cover: ArchCover; built: string[] }) => {
  const [W, H] = BOARD_SIZE;
  const [c, ctx] = makeCanvas(W, H);
  const rects: Rect[] = [];
  ctx.fillStyle = "#171C18";
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(255,255,255,.045)";
  ctx.lineWidth = 2;
  for (let x = 64; x < W; x += 64) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 64; y < H; y += 64) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }

  /** Largest font size, up to `size`, at which the text fits. */
  const fit = (text: string, weight: number, size: number, family: string, max: number) => {
    ctx.font = `${weight} ${size}px ${family}`;
    const w = ctx.measureText(text).width;
    if (w > max) ctx.font = `${weight} ${Math.floor((size * max) / w)}px ${family}`;
  };
  const node = (
    r: Rect,
    text: string,
    o: { fill: string; stroke: string; ink: string; size: number; weight?: number; family?: string; dash?: boolean; align?: "left" }
  ) => {
    rects.push(r);
    rounded(ctx, [r[0] + 2, r[1] + 2, r[2] - 4, r[3] - 4, r[4]]);
    ctx.fillStyle = o.fill;
    ctx.fill();
    ctx.setLineDash(o.dash ? [16, 12] : []);
    ctx.lineWidth = 4;
    ctx.strokeStyle = o.stroke;
    ctx.stroke();
    fit(text, o.weight ?? 500, o.size, o.family ?? MONO, r[2] - 56);
    ctx.fillStyle = o.ink;
    ctx.textBaseline = "middle";
    ctx.textAlign = o.align ?? "center";
    ctx.fillText(text, o.align ? r[0] + 32 : r[0] + r[2] / 2, r[1] + r[3] / 2 + 3);
  };
  const wire = (x1: number, y1: number, x2: number, y2: number, color: string) => {
    const my = (y1 + y2) / 2;
    ctx.setLineDash([]);
    ctx.lineWidth = 5;
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.bezierCurveTo(x1, my, x2, my, x2, y2);
    ctx.stroke();
  };

  // title block
  rects.push([88, 84, 860, 118, 10]);
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  fit(item.title, 700, 104, SANS, 830);
  ctx.fillStyle = "#F4F1EA";
  ctx.fillText(item.title, 96, 146);

  // stack chips, right-aligned in two rows
  const chips = item.stack.slice(0, 6);
  chips.forEach((t, i) =>
    node([1208 + (i % 3) * 256, 80 + Math.floor(i / 3) * 88, 236, 68, 34], t, {
      fill: "#141814", stroke: "#2A2E2A", ink: "#B9BCB6", size: 29,
    })
  );

  // diagram
  const { client, api } = item.cover;
  const services = item.cover.services.slice(0, 3);
  const centers = services.map((_, i) => 96 + (1100 / services.length) * (i + 0.5));
  wire(646, 440, 646, 580, "#3A413B");
  centers.forEach((x) => wire(646, 760, x, 960, "#4A7A50"));
  node([356, 320, 580, 122, 26], client, { fill: "#111411", stroke: "#3A413B", ink: "#8B928C", size: 38, dash: true });
  node([276, 580, 740, 180, 34], api, { fill: GREEN, stroke: GREEN, ink: "#0A0B0A", size: 62, weight: 700, family: SANS });
  centers.forEach((x, i) =>
    node([x - 172, 960, 344, 140, 26], services[i], { fill: "#152018", stroke: "#4A7A50", ink: "#F4F1EA", size: 36 })
  );

  // what shipped, as a log
  item.built.slice(0, 5).forEach((text, i) => {
    const r: Rect = [1300, 320 + i * 196, 652, 172, 20];
    node(r, "", { fill: "#121512", stroke: "#262B27", ink: "", size: 34 });
    ctx.font = `500 34px ${SANS}`;
    ctx.textAlign = "left";
    ctx.fillStyle = "#C9CCC6";
    const rows = [""];
    for (const word of text.split(" ")) {
      const next = `${rows[rows.length - 1]} ${word}`.trim();
      if (ctx.measureText(next).width <= r[2] - 72) rows[rows.length - 1] = next;
      else rows.push(word);
    }
    if (rows.length > 3) rows[2] += "…";
    rows.slice(0, 3).forEach((t, j, all) =>
      ctx.fillText(t, r[0] + 36, r[1] + r[3] / 2 + (j - (all.length - 1) / 2) * 44)
    );
  });
  // caption
  node([96, 1210, 1100, 90, 18], item.note, {
    fill: "#0A0B0A", stroke: "#262B27", ink: GREEN, size: 28,
  });
  return { canvas: c, map: { size: [W, H], rects } as PartMap };
};

/**
 * Canvas text doesn't trigger web-font loading and `fonts.ready` only covers
 * faces the page already uses, so ask for the board's own faces by name.
 */
const boardFonts = () =>
  Promise.all(
    [`500 30px ${MONO}`, `500 30px ${SANS}`, `700 30px ${SANS}`].map((f) => document.fonts.load(f))
  ).catch(() => undefined); // offline: fall back to system fonts

const boardCache = new Map<string, Promise<Scene>>();

/** Board for one project. Cached, since the archive ring reuses them. */
export const buildBoard = (item: WorkItem, maxWidth: number): Promise<Scene> => {
  const key = `${item.slug}:${maxWidth}`;
  let hit = boardCache.get(key);
  if (!hit) {
    hit = (async () => {
      if (!item.image && item.cover) {
        await boardFonts();
        const { canvas, map } = drawArchitecture({
          title: item.title, note: `${item.sub} · ${item.meta}`, stack: item.stack, cover: item.cover, built: item.study.built,
        });
        return cut(canvas, map);
      }
      const img = await loadImage(item.image!);
      const w = Math.min(maxWidth, img.naturalWidth);
      const [art, ctx] = makeCanvas(w, (w * img.naturalHeight) / img.naturalWidth);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, art.width, art.height);
      return cut(art, PARTS[item.slug] ?? gridParts());
    })();
    hit.catch(() => boardCache.delete(key));
    boardCache.set(key, hit);
  }
  return hit;
};

/** The finale: every archived project, as cards on a slowly turning drum. */
export const buildRing = async (): Promise<Scene> => {
  await boardFonts();
  const TW = 512, TH = 352, cols = 4;
  const rows = Math.ceil(archive.length / cols);
  const [art, ctx] = makeCanvas(TW * cols, TH * rows);
  ctx.imageSmoothingQuality = "high";
  await Promise.all(
    archive.map(async (item, i) => {
      const pic = item.image
        ? await loadImage(item.image)
        : drawArchitecture({ title: item.title, note: item.role, stack: item.stack, cover: item.cover!, built: [] }).canvas;
      const pw = pic instanceof HTMLImageElement ? pic.naturalWidth : pic.width;
      const ph = pic instanceof HTMLImageElement ? pic.naturalHeight : pic.height;
      const s = Math.max(TW / pw, TH / ph);
      const x = (i % cols) * TW, y = Math.floor(i / cols) * TH;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, TW, TH);
      ctx.clip();
      ctx.drawImage(pic, x + (TW - pw * s) / 2, y + (TH - ph * s) / 2, pw * s, ph * s);
      ctx.restore();
    })
  );
  const w = 0.31;
  const slabs = Array.from({ length: SLABS }, (_, i): Slab => {
    const tier = Math.floor(i / RING.perTier);
    const card = (i + tier * 3) % archive.length;
    return {
      x: 0, y: 0, w, h: (w * TH) / TW, r: 0.012,
      uv: [(card % cols) / cols, Math.floor(card / cols) / rows, 1 / cols, 1 / rows],
      lift: 0.3 + 0.7 * (i / SLABS),
      ghost: false,
    };
  });
  const [base] = makeCanvas(2, 2);
  return { kind: "ring", aspect: 1.45, art, base, slabs };
};
