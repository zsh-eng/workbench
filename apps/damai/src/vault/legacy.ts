import type { Vault } from "./store";
import { sha } from "./records";

// Only redirect the untouched collection from web 0.1.0. Compare the exact
// ordered paths, Markdown and illustration digest without bundling the notes.
// Never modify this database, even on a match. It stays in the vault picker.
export async function untouchedPreview(vault: Vault) {
  if (vault.key !== "sample" || vault.entries.size !== 10) return false;
  const rows = [...vault.entries.values()].sort((a, b) => b.createdAt - a.createdAt);
  for (const [i, row] of rows.entries()) {
    if (
      row.deleted ||
      row.encoding ||
      row.snapshot !== undefined ||
      row.createdAt !== row.updatedAt ||
      row.createdAt !== rows[0].createdAt - (i === 9 ? 200_000 : i * 10_000) ||
      [row.editedAt, row.nameAt, row.trashAt].some(
        (stamp) => stamp.n !== 1 || stamp.actor !== rows[0].editedAt.actor,
      )
    )
      return false;
  }
  const content = rows.map((row) => [row.path, row.asset?.digest ?? row.text]);
  if (
    (await sha(new TextEncoder().encode(JSON.stringify(content)).buffer)) !==
    "4dd2b99a5e5834388f8b25f91d24b2a2cb6f2b705a6031a2943890f0b78c59ec"
  )
    return false;
  return !(await vault.binding()) && (await vault.candidates()).next().done === true;
}
