import { DeferredDialog, lazyDialog } from "@/components/deferred-dialog";
import { Suspense } from "react";
import type { CardWithMetadata } from "@/lib/types";
import type { CardContentFormValues } from "@/lib/form-schema";

const EditFlashcardSession = lazyDialog(() => import("./edit-flashcard-session"));

export type EditFlashcardActions = {
  bookmarked: boolean;
  onBookmark: (bookmarked: boolean) => void;
  onDelete: () => void;
  onBury: () => void;
  suspended?: Date;
  onUnsuspend?: () => void;
};

export type EditFlashcardResponsiveProps = {
  card: CardWithMetadata;
  onEdit: (values: CardContentFormValues) => void | Promise<void>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions?: EditFlashcardActions;
};

export default function EditFlashcardResponsive(props: EditFlashcardResponsiveProps) {
  if (!props.open) return null;
  return (
    <Suspense
      fallback={<DeferredDialog title="Opening editor…" open onOpenChange={props.onOpenChange} />}
    >
      <EditFlashcardSession key={props.card.id} {...props} />
    </Suspense>
  );
}
