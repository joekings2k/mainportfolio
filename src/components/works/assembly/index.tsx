import { useCallback, useEffect, useRef, useState } from "react";
import { motion, useMotionValue, useScroll, useSpring } from "framer-motion";
import { Link, useNavigate } from "react-router-dom";
import { archiveLink, goWorks, works, type ArchiveLang } from "../data";
import type { SwitchProps } from "..";
import Rail from "../sections/rail";
import StackSwitch from "../sections/stackSwitch";
import { createAssembly, type AssemblyEngine } from "./engine";
import Info from "./info";
import { flyToCase } from "./flight";

const ITEMS = { js: works, go: goWorks };
/** Scroll distance from one project to the next, in viewports. */
const STEP = 1.25;

type Props = { lang: ArchiveLang; switchProps: SwitchProps; onFail: () => void };

/**
 * Selected Work as one object that keeps rebuilding itself. Each screenshot is
 * cut along its real UI components; scrolling lifts them off the page, turns
 * them over, and the same pieces come down as the next project.
 */
const Assembly = ({ lang, switchProps, onFail }: Props) => {
  const track = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  const info = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const engine = useRef<AssemblyEngine | null>(null);
  const opening = useRef(false);
  const navigate = useNavigate();

  const [shown, setShown] = useState<{ lang: ArchiveLang; slot: number }>({ lang, slot: 0 });
  const [ready, setReady] = useState(false);
  const count = ITEMS[lang].length;
  const slots = count + 1;
  const item = ITEMS[shown.lang][shown.slot];
  const href = item ? `/work/${item.slug}` : archiveLink;

  const { scrollYProgress } = useScroll({ target: track, offset: ["start start", "end end"] });

  const firstLang = useRef(lang);
  useEffect(() => {
    try {
      engine.current = createAssembly({
        track: track.current!,
        canvas: canvas.current!,
        slot: slot.current!,
        info: info.current!,
        items: ITEMS,
        lang: firstLang.current,
        onShow: (l, s) => setShown({ lang: l, slot: s }),
        onReady: () => setReady(true),
        onFail,
      });
    } catch (err) {
      console.warn("Work assembly disabled:", err);
      onFail();
    }
    return () => {
      engine.current?.destroy();
      engine.current = null;
    };
  }, [onFail]);

  const goTo = useCallback(
    (i: number) => {
      const el = track.current;
      if (!el) return;
      const p = Math.max(0, Math.min(slots - 1, i)) / (slots - 1);
      const top = el.getBoundingClientRect().top + window.scrollY;
      window.scrollTo({ top: top + p * (el.offsetHeight - window.innerHeight), behavior: "smooth" });
    },
    [slots]
  );

  // A new stack rebuilds the board in place. If we are between two projects,
  // finish the current step first so there is a whole board to rebuild.
  useEffect(() => {
    engine.current?.switchTo(lang);
    const el = track.current;
    if (!el || el.getBoundingClientRect().top > 0 || el.getBoundingClientRect().bottom < window.innerHeight) return;
    goTo(Math.round(scrollYProgress.get() * (slots - 1)));
  }, [lang, goTo, scrollYProgress, slots]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      const r = track.current?.getBoundingClientRect();
      if (!step || !r || r.top > 1 || r.bottom < window.innerHeight - 1) return;
      goTo(shown.slot + step);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goTo, shown.slot]);

  const open = async (e: React.MouseEvent) => {
    // leave new-tab clicks and the archive link to the browser
    if (!item || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    if (opening.current) return;
    opening.current = true;
    const pose = await engine.current?.lift();
    if (pose && stage.current) flyToCase(pose, stage.current, () => navigate(href));
    else navigate(href);
  };

  // "View case" chip trailing the cursor over the board
  const px = useMotionValue(0), py = useMotionValue(0);
  const sx = useSpring(px, { stiffness: 420, damping: 34 });
  const sy = useSpring(py, { stiffness: 420, damping: 34 });
  const [over, setOver] = useState(false);

  return (
    <section
      ref={track}
      className="relative"
      style={{ height: `${((slots - 1) * STEP + 1) * 100}vh` }}
    >
      <div ref={stage} className="sticky top-0 h-screen overflow-hidden">
        <canvas
          ref={canvas}
          aria-hidden
          className="absolute inset-0 w-full h-full pointer-events-none"
        />

        <div className="relative h-full flex flex-col pt-9 pb-7">
          <div
            className="w-full max-w-[1320px] mx-auto pl-6 pr-20 md:pl-14 md:pr-24 min-[1420px]:pr-14 flex items-center justify-between gap-6"
            style={{ opacity: "var(--work-in, 0)" }}
          >
            <div className="flex items-center gap-3.5 font-mono text-[12px] tracking-[0.18em] uppercase text-[#6E7470]">
              <span className="inline-flex items-center justify-center w-6 h-6 rounded-full border border-[#2A2E2A] text-[10px] text-[#F4F1EA]">
                03
              </span>
              <span className="hidden sm:inline">Selected Work</span>
            </div>
            <StackSwitch id="works-track" size="sm" {...switchProps} />
          </div>

          <div className="flex-1 min-h-0 w-full max-w-[1320px] mx-auto px-6 md:px-14 flex flex-col-reverse justify-center md:grid md:grid-cols-[minmax(0,0.62fr)_minmax(0,1fr)] md:items-center gap-8 md:gap-14">
            <div ref={info}>
              <Info
                item={item}
                index={shown.slot}
                count={ITEMS[shown.lang].length}
                href={href}
                onOpen={open}
              />
            </div>

            <div
              ref={slot}
              className="relative w-full mx-auto"
              style={{ aspectRatio: "1.45", maxWidth: "calc((100vh - 250px) * 1.45)" }}
            >
              <Link
                to={href}
                onClick={open}
                tabIndex={-1}
                aria-label={item ? `View ${item.title} case study` : "Open the full archive"}
                className="absolute inset-0 block md:cursor-none"
                onPointerMove={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  px.set(e.clientX - r.left);
                  py.set(e.clientY - r.top);
                }}
                onPointerEnter={(e) => {
                  // scrolling can slide the board under a still cursor
                  const r = e.currentTarget.getBoundingClientRect();
                  sx.jump(e.clientX - r.left);
                  sy.jump(e.clientY - r.top);
                  setOver(e.pointerType !== "touch");
                }}
                onPointerLeave={() => {
                  setOver(false);
                  engine.current?.press(false);
                }}
                onPointerDown={() => engine.current?.press(true)}
                onPointerUp={() => window.setTimeout(() => engine.current?.press(false), 80)}
              >
                <motion.span
                  aria-hidden
                  data-flight-skip
                  className="absolute left-0 top-0 pointer-events-none whitespace-nowrap px-4 py-2.5 rounded-full bg-[#7BC47F] text-[#0A0B0A] font-mono text-[11px] tracking-[0.12em] uppercase font-semibold"
                  style={{ x: sx, y: sy, translateX: 14, translateY: 14 }}
                  initial={false}
                  animate={{ scale: over ? 1 : 0, opacity: over ? 1 : 0 }}
                  transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
                >
                  {item ? "View case" : "Open archive"}
                </motion.span>
              </Link>
              {!ready && (
                <div className="absolute inset-0 rounded-[10px] border border-dashed border-[#2A2E2A] pointer-events-none" />
              )}
            </div>
          </div>

          <div style={{ opacity: "var(--work-in, 0)" }}>
            <Rail
              className="max-w-[1320px]"
              scrollYProgress={scrollYProgress}
              centerIndex={shown.slot}
              workCount={count}
              totalSlots={slots}
              onPrev={() => goTo(shown.slot - 1)}
              onNext={() => goTo(shown.slot + 1)}
            />
          </div>
        </div>
      </div>
    </section>
  );
};

export default Assembly;
