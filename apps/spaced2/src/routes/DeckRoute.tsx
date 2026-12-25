import { isAiGenerated } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { setDeckPaused } from "@/lib/sync/operation";
import { toast } from "sonner";
import CardsTable from "@/components/cards-table";
import { useCardsForDeck, useDeck } from "@/components/hooks/query";
import ReturnToTop from "@/components/return-to-top";
import SearchBar from "@/components/search-bar";
import { Separator } from "@radix-ui/react-dropdown-menu";
import { useState } from "react";
import { useParams } from "react-router";

export default function DeckRoute() {
  const params = useParams();
  const deckId = params.deckId as string;

  const deck = useDeck(deckId);
  const cards = useCardsForDeck(deckId);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const filteredCards = cards.filter((card) =>
    (card.front.toLowerCase() + card.back.toLowerCase()).includes(search.toLowerCase()),
  );
  const reverseChronologySortedCards = filteredCards.sort((a, b) => b.createdAt - a.createdAt);

  if (!deck) {
    return <div>Deck not found</div>;
  }

  return (
    <div className="md:px-24 xl:px-0 col-span-12 xl:col-start-3 xl:col-end-11">
      <ReturnToTop />
      <SearchBar search={search} setSearch={setSearch} placeholder="Search cards..." />
      <div className="mb-4 px-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl md:text-4xl font-bold tracking-wide break-words min-w-0">
            {deck.name}
          </h1>
          <Button
            variant="outline"
            size="sm"
            disabled={saving}
            onClick={async () => {
              setSaving(true);
              try {
                await setDeckPaused(deck.id, !deck.paused);
              } catch {
                toast.error("Could not save the deck. Try again.");
              } finally {
                setSaving(false);
              }
            }}
          >
            {deck.paused ? "Resume reviews" : "Pause reviews"}
          </Button>
        </div>
        {deck.paused && (
          <p className="mt-2 text-sm text-muted-foreground">
            Reviews paused. Cards in other active decks still appear.
          </p>
        )}
        <p className="text-sm text-muted-foreground">
          {[isAiGenerated(deck.id) && "AI-generated deck", deck.description]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <Separator className="my-4" />
      <CardsTable cards={reverseChronologySortedCards} />
    </div>
  );
}
