import avatarUrl from "../../assets/placebitmoji.png";

/**
 * Everything the transition needs to know about the portrait, in the image's
 * own pixels. To swap the picture: use a cut-out on a transparent background
 * and update the eye positions. `eyes[0]` is the one the camera dives into.
 */
export const AVATAR = {
  url: avatarUrl,
  width: 1017,
  height: 1372,
  /** Point that sits in the middle of the screen. */
  center: { x: 512, y: 705 },
  /** Ellipse used to inflate the flat drawing into a head. */
  head: { x: 575, y: 760, rx: 350, ry: 500, depth: 270 },
  eyes: [
    { x: 694, y: 719 },
    { x: 387, y: 767 },
  ],
  irisRadius: 41,
  pupilRadius: 21,
  /** Catch-light offset from the eye centre. */
  glint: { x: -10, y: -15, r: 11 },
} as const;

/**
 * Depth of the inflated head at a point, in image pixels. A smooth bell rather
 * than a true ellipsoid: a hard rim would bunch the dots into a visible ring.
 */
export function headDepth(x: number, y: number): number {
  const { head } = AVATAR;
  const d2 = ((x - head.x) / head.rx) ** 2 + ((y - head.y) / head.ry) ** 2;
  return head.depth * (1.35 * Math.exp(-d2 * 0.9) - 0.35);
}
