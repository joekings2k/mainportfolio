/**
 * Where to cut each screenshot. Rectangles are [x, y, w, h, radius] in the
 * pixels of `size`, one per real UI component, so what floats apart is the
 * interface's own structure rather than an arbitrary grid.
 *
 * A project without an entry still works: it falls back to an even grid.
 */
export type Rect = [x: number, y: number, w: number, h: number, r?: number];
export type PartMap = { size: [number, number]; rects: Rect[] };

const row = (xs: number[], y: number, w: number, h: number, r: number): Rect[] =>
  xs.map((x) => [x, y, w, h, r]);

export const PARTS: Record<string, PartMap> = {
  "toons-central": {
    size: [2296, 1603],
    rects: [
      [160, 38, 88, 46, 6],
      [300, 30, 740, 94, 10],
      [1652, 34, 246, 62, 10],
      [1935, 28, 201, 71, 12],
      [161, 164, 583, 426, 14],
      ...row([782, 1138, 1493], 164, 318, 426, 14),
      [1849, 164, 287, 426, 14],
      [45, 343, 64, 64, 32],
      [2182, 342, 64, 64, 32],
      [159, 686, 1007, 93, 14],
      [1941, 686, 185, 93, 14],
      ...row([159, 561, 963, 1364, 1766], 818, 367, 318, 16),
      ...row([159, 561, 963, 1364, 1766], 1194, 367, 318, 16),
    ],
  },
  numisnest: {
    size: [2324, 1592],
    rects: [
      [48, 95, 516, 62, 8],
      [737, 12, 850, 226, 4],
      [1902, 86, 147, 75, 20],
      [2091, 87, 174, 76, 20],
      [168, 305, 174, 44, 6],
      [169, 389, 135, 162, 12],
      [169, 573, 135, 163, 12],
      [169, 757, 135, 163, 12],
      [169, 941, 135, 163, 12],
      [368, 389, 828, 715, 10],
      [1276, 392, 640, 64, 8],
      [1282, 525, 137, 83, 20],
      [1282, 671, 695, 382, 12],
      [1276, 1073, 604, 34, 6],
      [165, 1204, 100, 36, 6],
      [169, 1250, 762, 197, 34],
      [1282, 1198, 695, 249, 34],
      [169, 1512, 276, 64, 14],
      [2036, 266, 140, 140, 4],
    ],
  },
  "quick-artisan": {
    size: [2380, 1566],
    rects: [
      [160, 70, 322, 112, 8],
      [808, 102, 112, 52, 8],
      [1006, 104, 156, 46, 8],
      [1244, 104, 160, 46, 8],
      [1490, 104, 78, 46, 8],
      [1901, 88, 314, 77, 2],
      [158, 354, 538, 86, 8],
      [702, 354, 620, 86, 8],
      [158, 472, 1022, 96, 8],
      [158, 598, 758, 44, 8],
      [165, 829, 13, 158, 2],
      [208, 836, 992, 148, 8],
      [196, 1095, 314, 94, 6],
      [543, 1095, 314, 94, 6],
      [1378, 350, 1002, 1188, 6],
    ],
  },
};

/** Drawn boards (projects without a screenshot) share one size. */
export const BOARD_SIZE: [number, number] = [2048, 1430];

/** Shape of a project's picture, known before the file has loaded. */
export const aspectOf = (item: { slug: string; image?: string; imageSize?: [number, number] }) => {
  const [w, h] = item.image ? item.imageSize ?? PARTS[item.slug]?.size ?? BOARD_SIZE : BOARD_SIZE;
  return w / h;
};

export const gridParts = (cols = 6, rows = 4): PartMap => ({
  size: [cols * 100, rows * 70],
  rects: Array.from({ length: cols * rows }, (_, i): Rect => [
    (i % cols) * 100,
    Math.floor(i / cols) * 70,
    100,
    70,
    0,
  ]),
});
