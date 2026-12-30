type Repository = { id: string; name: string; path: string };
type Thread = { checkout?: string; linked?: boolean; repository?: Repository };

/** A draft names a repository, a running thread names its actual checkout.
 * A missing selection must not silently switch to a different repository. */
export function fileTarget(
  repos: readonly Repository[],
  thread?: Thread,
  draft?: { repositoryId: string },
) {
  if (!draft && thread) {
    const root = thread.checkout || thread.repository?.path;
    if (!root) return;
    const folder = root.split("/").filter(Boolean).pop();
    const name = thread.repository?.name;
    return { path: root, label: name && thread.linked ? name + " · " + folder : (name ?? folder) };
  }
  const id = draft?.repositoryId || thread?.repository?.id;
  const repo = id ? repos.find((item) => item.id === id) : repos[0];
  if (repo) return { path: repo.path, label: repo.name };
}
