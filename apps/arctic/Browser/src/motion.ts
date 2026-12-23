/**
 * Moves the library's cards to their new places when a change adds or
 * removes one: swiped rows slide away, the cards below close the gap, and
 * a new card fades in at its place. Only the cards on screen take part, so
 * a long library costs no more than a short one. Without view transitions,
 * or with reduced motion, the change simply happens.
 */
export async function listMotion<T>(
  update: () => Promise<T>,
  shelf = false,
): Promise<T> {
  const grid = document.querySelector<HTMLElement>(
    shelf ? ".shelf-main" : ".grid",
  );
  if (
    !grid?.checkVisibility() ||
    !document.startViewTransition ||
    matchMedia("(prefers-reduced-motion: reduce)").matches
  )
    return update();
  const named: HTMLElement[] = [];
  const name = () => {
    for (const card of grid.querySelectorAll<HTMLElement>(
      shelf ? ".swipe-track" : ".card",
    )) {
      const box = card.getBoundingClientRect();
      if (box.top > innerHeight) break;
      if (box.bottom < 0 || !card.dataset.id) continue;
      // On phones the action is a sibling of the card's content. Capture
      // both in one layer so the label travels with the departing row.
      const layer =
        card.closest<HTMLElement>(".swipe-track[data-archiving]") ?? card;
      layer.style.setProperty(
        "view-transition-name",
        `card-${card.dataset.id.slice(0, 20)}`,
      );
      named.push(layer);
    }
  };
  name();
  let result!: T;
  const transition = document.startViewTransition(async () => {
    result = await update();
    // The store renders the change in a microtask; let it finish.
    await new Promise((resolve) => setTimeout(resolve));
    name();
  });
  transition.ready.catch(() => {});
  void transition.finished
    .finally(() => {
      for (const card of named)
        card.style.removeProperty("view-transition-name");
    })
    .catch(() => {});
  await transition.updateCallbackDone;
  return result;
}
