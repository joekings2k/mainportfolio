import { Fragment } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Link } from "react-router-dom";
import type { WorkItem } from "../data";

type Props = {
  /** undefined on the closing slot, which stands for the whole archive */
  item?: WorkItem;
  index: number;
  count: number;
  href: string;
  onOpen: (e: React.MouseEvent) => void;
};

const ease = [0.22, 1, 0.36, 1] as const;
const line = {
  hidden: { y: "110%" },
  show: (i: number) => ({ y: 0, transition: { duration: 0.7, ease, delay: i * 0.05 } }),
};
const fade = {
  hidden: { opacity: 0, y: 12 },
  show: (i: number) => ({ opacity: 1, y: 0, transition: { duration: 0.5, ease, delay: 0.12 + i * 0.05 } }),
};

const firstSentence = (s: string) => /^.*?[.!?](?=\s|$)/.exec(s)?.[0] ?? s;

const Info = ({ item, index, count, href, onOpen }: Props) => {
  const title = item ? item.title : "The full archive";
  const pad = (n: number) => String(n).padStart(2, "0");

  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={title}
        initial="hidden"
        animate="show"
        exit={{ opacity: 0, transition: { duration: 0.15 } }}
        className="flex flex-col gap-4 md:gap-6"
      >
        <motion.div
          variants={fade}
          custom={0}
          className="flex items-center gap-3 font-mono text-[12px] text-[#8B928C]"
        >
          {item ? (
            <>
              <span className="text-[#7BC47F] tabular-nums">
                {pad(index + 1)} / {pad(count)}
              </span>
              <span>{item.badge}</span>
              <span>{item.year}</span>
            </>
          ) : (
            <span className="text-[#7BC47F]">Everything else</span>
          )}
        </motion.div>

        <h3 className="font-bold leading-[0.98] tracking-[-0.035em] text-[#F4F1EA] text-[clamp(34px,5vw,72px)]">
          {title.split(" ").map((word, i) => (
            <Fragment key={i}>
              <span className="inline-block overflow-hidden pb-[0.12em] -mb-[0.12em]">
                <motion.span variants={line} custom={i} className="inline-block">
                  {word}
                </motion.span>
              </span>{" "}
            </Fragment>
          ))}
        </h3>

        <motion.p
          variants={fade}
          custom={1}
          className="text-[15px] md:text-[17px] leading-[1.55] text-[#B9BCB6] max-w-[42ch] text-pretty"
        >
          {item
            ? firstSentence(item.study.overview)
            : "Case studies, code and a few experiments that never shipped."}
        </motion.p>

        {item?.study.outcomeMetrics && (
          <motion.dl variants={fade} custom={2} className="hidden md:flex gap-8">
            {item.study.outcomeMetrics.map((m) => (
              <div key={m.k} className="flex flex-col-reverse gap-1">
                <dt className="text-[13px] text-[#8B928C]">{m.k}</dt>
                <dd className="text-[28px] font-bold tracking-[-0.02em] leading-none tabular-nums text-[#F4F1EA]">
                  {m.v}
                </dd>
              </div>
            ))}
          </motion.dl>
        )}

        {item && (
          <motion.p variants={fade} custom={3} className="font-mono text-[12px] leading-[1.7] text-[#8B928C]">
            {item.stack.join(" · ")}
          </motion.p>
        )}

        <motion.div variants={fade} custom={4}>
          <Link
            to={href}
            onClick={onOpen}
            className="inline-flex items-center gap-2.5 px-5 py-3 rounded-full bg-[#7BC47F] text-[#0A0B0A] font-mono text-[12px] font-semibold transition-transform duration-200 hover:translate-x-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#F4F1EA] focus-visible:ring-offset-4 focus-visible:ring-offset-[#0A0B0A]"
          >
            {item ? "View case" : "View all work"} →
          </Link>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
};

export default Info;
