import { Workspace, loadManaged } from "../shell/workspace";
import { newNote, newAsset, sha } from "../vault/records";
import { pluginEnabled } from "../pluginPreferences";

// Opt-in preview build only. Never mix examples into a selected vault.
export async function openDemo() {
  const id = "guide-examples";
  const { Vault } = await loadManaged();
  const vault = await Vault.open(id);
  const example = import.meta.glob("../../examples/guides/**/*.{md,svg}", {
    query: "?raw",
    import: "default",
    eager: true,
  }) as Record<string, string>;
  const init = async () => {
    await vault.refresh();
    if (vault.entries.size) return;
    const files = new Map<string, Blob>();
    const entries = await Promise.all(
      Object.entries(example).map(async ([key, text]) => {
        const path = key.slice("../../examples/guides/".length);
        if (path.endsWith(".md")) return newNote(path, text, vault.actor);
        const blob = new Blob([text], { type: "image/svg+xml" });
        const digest = await sha(await blob.arrayBuffer());
        files.set(digest, blob);
        return newAsset(path, { type: blob.type, size: blob.size, digest }, vault.actor);
      }),
    );
    await vault.commit(entries, { files });
    localStorage.setItem(
      "damai.guides." + id,
      JSON.stringify(["Storage notes", "Coast walks", "Type studies"]),
    );
  };
  if (navigator.locks) await navigator.locks.request("damai.guide-examples", init);
  else await init();
  const page = vault.byPath("Storage notes/Backups/Snapshots.md");
  const w = await Workspace.openBackend(vault, { id, name: "Guide examples" }, page?.id);
  if (!w.state.mobile && pluginEnabled("guides") && w.state.guides.includes("Storage notes"))
    w.update({ guide: { root: "Storage notes", file: page?.id } });
  return w;
}
