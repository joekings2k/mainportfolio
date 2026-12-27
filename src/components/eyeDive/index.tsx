import { useEffect, useRef, useState, type ReactNode } from "react";
import { createEyeDive } from "./engine";
import { PIN_VIEWPORTS, TL } from "./timeline";

type Props = {
  /** Must contain a `[data-dive-source]` headline. */
  hero: ReactNode;
  /** Must contain a `[data-dive-target]` heading. */
  about: ReactNode;
};

const canDive = () => {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
  return !!document.createElement("canvas").getContext("webgl2");
};

/**
 * Home → About as one unbroken, scroll-driven shot: the hero headline crumbles
 * into particles, the particles gather into a portrait, the camera falls into
 * its pupil, and the same particles come out the other side as the About
 * heading. Scrolling back up plays it in reverse.
 *
 * The About section slides up over the last viewport of the pinned stage, so
 * the heading the particles land on is the real, selectable DOM heading.
 * Without WebGL2, or with reduced motion on, the two sections simply stack.
 */
const EyeDive = ({ hero, about }: Props) => {
  const [enabled, setEnabled] = useState(canDive);
  const root = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const heroBox = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!enabled) return;
    const source = root.current?.querySelector<HTMLElement>("[data-dive-source]");
    const target = root.current?.querySelector<HTMLElement>("[data-dive-target]");
    if (!source || !target) return;
    try {
      return createEyeDive({
        track: track.current!,
        stage: stage.current!,
        canvas: canvas.current!,
        hero: heroBox.current!,
        source,
        target,
      });
    } catch (err) {
      console.warn("EyeDive disabled:", err);
      setEnabled(false);
    }
  }, [enabled]);

  const pin = PIN_VIEWPORTS * 100;
  // Theme flips when the viewport's midline crosses this point of the track.
  const lightUntil = TL.dark * pin + 50;

  return (
    <div ref={root}>
      <section
        id="home"
        ref={track}
        className="relative"
        style={{ height: enabled ? `${pin + 100}vh` : undefined }}
      >
        <div
          data-theme="light"
          className="absolute inset-x-0 top-0 pointer-events-none"
          style={{ height: enabled ? `${lightUntil}vh` : "100%" }}
        />
        {enabled && (
          <div
            data-theme="dark"
            className="absolute inset-x-0 bottom-0 pointer-events-none"
            style={{ top: `${lightUntil}vh` }}
          />
        )}
        <div ref={stage} className="sticky top-0 h-screen overflow-hidden bg-white">
          <div ref={heroBox}>{hero}</div>
          {enabled && (
            <canvas
              ref={canvas}
              aria-hidden
              className="absolute inset-0 z-30 w-full h-full pointer-events-none"
            />
          )}
        </div>
      </section>

      <section
        id="about"
        className="relative z-10"
        style={
          enabled
            ? {
                marginTop: "-100vh",
                // See-through where it overlaps the stage, solid below it.
                background:
                  "linear-gradient(transparent calc(100vh - 1px), #0A0B0A calc(100vh - 1px))",
              }
            : { background: "#0A0B0A" }
        }
      >
        {about}
      </section>
    </div>
  );
};

export default EyeDive;
