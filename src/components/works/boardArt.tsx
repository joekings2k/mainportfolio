import { useEffect, useRef } from "react";
import type { WorkItem } from "./data";
import { buildBoard } from "./assembly/scenes";

/** The drawn architecture board, exactly as it appears in Selected Work. */
const BoardArt = ({ item }: { item: WorkItem }) => {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let live = true;
    buildBoard(item, 2048).then(({ art }) => {
      const c = ref.current;
      if (!live || !c) return;
      c.width = art.width;
      c.height = art.height;
      c.getContext("2d")!.drawImage(art, 0, 0);
    });
    return () => {
      live = false;
    };
  }, [item]);

  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={`${item.title} architecture diagram`}
      className="w-full h-full"
    />
  );
};

export default BoardArt;
