import { useStatisticsClock } from "@/components/hooks/use-clock";
import DeckCard from "@/components/deck/deck-card";
import { useCards } from "@/components/hooks/query";

export default function AllDecksCardContainer() {
  const cards = useCards();
  const now = useStatisticsClock();

  return (
    <DeckCard
      id="_all"
      name="All Cards"
      description=""
      lastModified={new Date(now)}
      cardCount={cards.length}
    />
  );
}
