import FlashcardContent from "@/components/flashcard-content";
import {
  Carousel,
  CarouselApi,
  CarouselContent,
  CarouselItem,
} from "@/components/ui/carousel";
import { CardWithMetadata } from "@/lib/types";
import { cn, isEventTargetInput } from "@/lib/utils";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

const FLIP_CARD_KEY = " ";

function Sides({ api, current }: { api: CarouselApi; current: number }) {
  return (
    <div
      className="relative flex rounded-full bg-muted-foreground/10 p-1"
      aria-label="Card side"
      role="group"
    >
      <span
        aria-hidden
        className={cn(
          "absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-full bg-background shadow-sm motion-safe:transition-transform motion-safe:duration-200",
          current === 2 && "translate-x-full",
        )}
      />
      {["Question", "Answer"].map((label, i) => (
        <button
          key={label}
          type="button"
          aria-pressed={current === i + 1}
          className="relative h-9 w-24 rounded-full text-sm font-medium text-muted-foreground aria-pressed:text-foreground active:scale-95 motion-safe:transition"
          onClick={() =>
            api?.scrollTo(
              i,
              window.matchMedia("(prefers-reduced-motion: reduce)").matches,
            )
          }
        >
          {label}
        </button>
      ))}
    </div>
  );
}

// Review carousel for mobile view of reviewing flashcards
export default function MobileReviewCarousel({
  card,
}: {
  card: CardWithMetadata;
}) {
  const [api, setApi] = useState<CarouselApi>();
  const subscribe = useCallback((notify: () => void) => {
    api?.on("select", notify);
    return () => {api?.off("select", notify);};
  }, [api]);
  const current = useSyncExternalStore(subscribe, () => (api?.selectedScrollSnap() ?? 0) + 1);

  useEffect(
    function resetCarousel() {
      if (!api) return;
      api.scrollTo(0, true);
    },
    [card.id, api],
  );

  useEffect(
    function updateCurrent() {
      if (!api) {
        return;
      }

      const handleSpacePress = (event: KeyboardEvent) => {
        if (
          isEventTargetInput(event) ||
          (event.target instanceof Element && event.target.closest("button"))
        ) {
          return;
        }

        if (event.key === FLIP_CARD_KEY) {
          event.preventDefault();

          const current = api.selectedScrollSnap();
          // Assume that there is only 2 slides in the carousel
          const nextIndex = current === 0 ? 1 : 0;
          api.scrollTo(nextIndex, true);
        }
      };
      window.addEventListener("keydown", handleSpacePress);
      return () => {
        window.removeEventListener("keydown", handleSpacePress);
      };
    },
    [api],
  );

  return (
    <div className="flex flex-col items-center gap-2 w-full pt-12 min-[404px]:pt-4">
      <Sides api={api} current={current} />
      <Carousel className="w-full max-w-md pt-3" setApi={setApi}>
        <CarouselContent>
          <CarouselItem>
            <div className="p-1">
              <FlashcardContent content={card.front} />
            </div>
          </CarouselItem>
          <CarouselItem>
            <div className="p-1">
              <FlashcardContent content={card.back} />
            </div>
          </CarouselItem>
        </CarouselContent>
      </Carousel>
    </div>
  );
}
