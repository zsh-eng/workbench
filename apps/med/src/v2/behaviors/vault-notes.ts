/** The Markdown files of the registered Obsidian vaults. No React or DOM. */

/** A Markdown file in a registered Obsidian vault. */
export interface VaultNote {
  vaultId: string;
  vaultName: string;
  path: string;
  title: string;
}

/** One vault's answer to a read of its files. */
export interface VaultListing {
  readonly vault: { readonly id: string; readonly name: string };
  /** The paths of the vault's files; null when the read failed. */
  readonly files: readonly string[] | null;
}

const sameNote = (a: VaultNote, b: VaultNote | undefined) =>
  b !== undefined &&
  a.vaultId === b.vaultId &&
  a.vaultName === b.vaultName &&
  a.path === b.path &&
  a.title === b.title;

/**
 * The notes after a read of every vault. A vault whose read failed keeps the
 * notes that it had, so one bad vault does not empty the list. A vault that
 * is not registered now loses its notes. Gives `previous` back when nothing
 * changed, so that what depends on the list does not run again.
 */
export function collectVaultNotes(
  previous: readonly VaultNote[],
  listings: readonly VaultListing[],
): readonly VaultNote[] {
  const next = listings.flatMap(({ vault, files }): VaultNote[] =>
    files === null
      ? previous.filter((note) => note.vaultId === vault.id)
      : files
          .filter((path) => path.endsWith(".md"))
          .map((path) => ({
            vaultId: vault.id,
            vaultName: vault.name,
            path,
            title: path.split("/").at(-1)?.replace(/\.md$/, "") ?? path,
          })),
  );
  return next.length === previous.length && next.every((note, at) => sameNote(note, previous[at]))
    ? previous
    : next;
}
