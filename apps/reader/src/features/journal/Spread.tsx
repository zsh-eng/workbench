import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import { Cover } from "./Parts";
import type { Entry } from "./months";
import type { Book } from "./snapshot";

export function Spread({ entries, open }: { entries: Entry[]; open: (b: Book) => void }) {
  const [hover, setHover] = useState<string>();
  const reduced = useReducedMotion();
  const covers = entries.slice(0, 8);
  const index = covers.findIndex((e) => e.book.id === hover);
  const middle = (covers.length - 1) / 2;
  // Reserve the overlap before lifting the jacket. Keep paint order stable.
  const width = covers.length < 5 ? 25 : 24;
  const step = middle ? Math.min(23, (105 - width) / (middle * 2)) : 0;
  return (
    <div className="jr-spread" onPointerLeave={() => setHover(undefined)}>
      <AnimatePresence initial={false}>
        {covers.map(({ book }, i) => {
          const t = middle ? (i - middle) / middle : 0;
          const picked = i === index;
          const shift =
            index < 0 || reduced ? 0 : Math.sign(i - index) * 2.6 - (index - middle) * 0.8;
          // A centred jacket starts at zero. Let CSS interpolate the whole
          // translation so a zero value never loses its container units.
          const offset = (i - middle) * step + shift;
          return (
            <motion.button
              key={book.id}
              aria-label={"View " + book.title}
              style={{ width: width + "%", zIndex: i, translate: `calc(-50% + ${offset}cqw) -50%` }}
              initial={reduced ? false : { opacity: 0, y: 14 }}
              animate={{
                opacity: 1,
                y: Math.abs(t) ** 2 * 9 - (picked && !reduced ? 8 : 0),
                rotate: t * 7,
                scale: picked && !reduced ? 1.04 : 1,
              }}
              exit={{ opacity: 0, y: reduced ? 0 : -12 }}
              transition={{
                duration: reduced ? 0 : 0.28,
                ease: [0.22, 0.68, 0.27, 1],
                opacity: { duration: reduced ? 0 : 0.18 },
              }}
              onPointerEnter={(e) => {
                if (e.pointerType === "mouse") setHover(book.id);
              }}
              onFocus={(e) => {
                if (e.currentTarget.matches(":focus-visible")) setHover(book.id);
              }}
              onBlur={() => setHover(undefined)}
              onClick={() => open(book)}
            >
              <Cover book={book} />
            </motion.button>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
