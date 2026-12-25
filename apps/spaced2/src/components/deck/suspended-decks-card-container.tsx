import { useClock } from "@/components/hooks/use-clock";
import DeckCard from "@/components/deck/deck-card";
import { useCards } from "@/components/hooks/query";

export default function SuspendedDecksCardContainer() {
  const cards = useCards();
  const now = useClock(cards.map(card=>card.suspended?.getTime() ?? 0));
  const suspendedCards = cards.filter(
    (card) => card.suspended && card.suspended.getTime() > now,
  );

  if (suspendedCards.length === 0) return null;

  return (
    <DeckCard
      id="_suspended"
      name="Suspended Cards"
      description=""
      lastModified={new Date(now)}
      cardCount={suspendedCards.length}
    />
  );
}
