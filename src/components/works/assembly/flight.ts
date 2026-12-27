/**
 * Page transition: the project picture itself travels from the 3D board on the
 * home page to its place on the case-study page.
 *
 * The picture is laid out at its destination from the start and *transformed
 * back* to where the board is, tilt and perspective included. Animating that
 * transform to nothing means it lands pixel-exact, on top of the real figure.
 */
export type BoardPose = {
  art: HTMLCanvasElement;
  /** Board centre in the viewport, and its width, in CSS px. */
  x: number;
  y: number;
  width: number;
  /** Radians, applied x · y · z like the engine does. */
  tilt: [number, number, number];
  camera: number;
};

const DURATION = 820;
const EASE = "cubic-bezier(0.7, 0, 0.18, 1)";
const PAGE = "#0A0B0A";

/** The case page marks its picture with this attribute. */
const TARGET = "[data-work-shot]";

const nextFrame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));

const findTarget = async () => {
  const until = performance.now() + 1500;
  while (performance.now() < until) {
    const el = document.querySelector<HTMLElement>(TARGET);
    if (el && el.offsetWidth) return el;
    await nextFrame();
  }
  return null;
};

/** What stays behind: a still copy of the old page, to fade instead of vanish. */
const leaveBehind = (stage: HTMLElement) => {
  const layer = document.createElement("div");
  layer.setAttribute("aria-hidden", "true");
  layer.inert = true;
  Object.assign(layer.style, {
    position: "fixed", inset: "0", zIndex: "90", background: PAGE,
    color: "#F4F1EA", overflow: "hidden", pointerEvents: "none",
  });
  layer.style.setProperty("--work-in", "1"); // the engine sets this further up the tree
  const copy = stage.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("canvas, [data-flight-skip]").forEach((el) => el.remove());
  copy.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
  layer.append(copy);
  document.body.append(layer);
  return { layer, copy };
};

export async function flyToCase(pose: BoardPose, stage: HTMLElement, navigate: () => void) {
  const { art, x, y, width, tilt, camera } = pose;
  const ratio = art.height / art.width;
  const { layer, copy } = leaveBehind(stage);

  // `at` is the box the picture is laid out in; the transform does the rest.
  const place = (at: { left: number; top: number; width: number }) => {
    const cx = at.left + at.width / 2, cy = at.top + (at.width * ratio) / 2;
    const scale = width / at.width;
    Object.assign(art.style, {
      left: `${at.left}px`, top: `${at.top}px`,
      width: `${at.width}px`, height: `${at.width * ratio}px`,
      borderRadius: `${(width * 0.012) / scale}px`,
      transform:
        `translate(${x - cx}px, ${y - cy}px) perspective(${camera}px) ` +
        `rotateX(${tilt[0]}rad) rotateY(${tilt[1]}rad) rotateZ(${tilt[2]}rad) scale(${scale})`,
    });
  };
  Object.assign(art.style, { position: "fixed", zIndex: "91", willChange: "transform", pointerEvents: "none" });
  place({ left: x - width / 2, top: y - (width * ratio) / 2, width });
  document.body.append(art);

  let landed: HTMLElement | null = null;
  const finish = () => {
    window.removeEventListener("popstate", finish);
    if (landed) landed.style.visibility = "";
    layer.remove();
    art.remove();
    art.removeAttribute("style");
  };
  // Going back mid-flight simply drops the picture.
  window.addEventListener("popstate", finish);

  copy.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: "ease-out", fill: "forwards" });
  navigate();

  const figure = await findTarget();
  if (!figure || !art.isConnected) return finish();
  landed = figure;
  figure.style.visibility = "hidden";
  window.scrollTo(0, 0);
  await nextFrame(); // the case page has reset the scroll by now
  if (!art.isConnected) return finish();

  const box = figure.getBoundingClientRect();
  const edge = figure.clientLeft; // the figure's hairline border
  // Pinned to the document, so it stays put if the reader starts scrolling.
  art.style.position = "absolute";
  place({
    left: box.left + edge + window.scrollX,
    top: box.top + edge + window.scrollY,
    width: figure.clientWidth,
  });
  const from = {
    transform: art.style.transform,
    borderRadius: art.style.borderRadius,
    boxShadow: "0 0 0 1px rgba(42, 46, 42, 0)",
  };
  const to = {
    transform: `translate(0px, 0px) perspective(${camera}px) rotateX(0rad) rotateY(0rad) rotateZ(0rad) scale(1)`,
    borderRadius: `${parseFloat(getComputedStyle(figure).borderRadius) - edge}px`,
    boxShadow: `0 0 0 ${edge}px rgba(42, 46, 42, 1)`,
  };
  layer.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: 420, delay: 180, easing: "ease-out", fill: "both",
  });
  const flight = art.animate([from, to], { duration: DURATION, easing: EASE, fill: "forwards" });
  const picture = figure.querySelector("img");
  try {
    await Promise.all([flight.finished, picture?.decode().catch(() => undefined)]);
  } catch {
    // cancelled: nothing left to land
  }
  if (!art.isConnected) return;
  figure.style.visibility = "";
  await nextFrame(); // let the real figure paint before the copy goes
  finish();
}
