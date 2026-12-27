import FlashcardContent from "@/components/flashcard-content";
import { Carousel, CarouselApi, CarouselContent, CarouselItem } from "@/components/ui/carousel";
import { CardWithMetadata } from "@/lib/types";
import { isEventTargetInput } from "@/lib/utils";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

const FLIP_CARD_KEY = " ";

function SideDots({ api, current }: { api: CarouselApi; current: number }) {
  return (
    <div className="flex" aria-label="Card side" role="group">
      {["Question", "Answer"].map((label, i) => (
        <button
          key={label}
          type="button"
          aria-label={label}
          aria-pressed={current === i}
          className="group flex h-12 w-11 cursor-pointer items-center px-0.5 outline-none first:justify-end"
          onClick={() =>
            api?.scrollTo(i, window.matchMedia("(prefers-reduced-motion: reduce)").matches)
          }
        >
          <span
            aria-hidden
            className="size-2 rounded-full bg-muted-foreground/30 group-aria-pressed:bg-primary group-focus-visible:ring-2 group-focus-visible:ring-ring group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-background motion-safe:transition-colors"
          />
        </button>
      ))}
    </div>
  );
}

// Review carousel for mobile view of reviewing flashcards
export default function MobileReviewCarousel({ card }: { card: CardWithMetadata }) {
  const [api, setApi] = useState<CarouselApi>();
  const subscribe = useCallback(
    (notify: () => void) => {
      api?.on("select", notify);
      return () => {
        api?.off("select", notify);
      };
    },
    [api],
  );
  const current = useSyncExternalStore(subscribe, () => api?.selectedScrollSnap() ?? 0);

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
    <div className="flex w-full flex-col items-center">
      <SideDots api={api} current={current} />
      <Carousel className="w-full max-w-md" setApi={setApi}>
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
