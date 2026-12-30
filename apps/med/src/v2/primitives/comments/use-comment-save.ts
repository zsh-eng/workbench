import { useRef, useState } from "react";

/** The design examples and local drafts accept synchronously. A host-backed
 * note reports its own failure and returns false. Keep the text until the
 * host acknowledges it, including while a revision conflict is retried. */
export type CommentSave = void | Promise<boolean>;

export function useCommentSave() {
  const writing = useRef(false);
  const [saving, setSaving] = useState(false);
  const submit = async (save: () => CommentSave, clear: () => void) => {
    if (writing.current) return;
    const posted = save();
    if (!posted) return clear();
    writing.current = true;
    setSaving(true);
    try {
      if (await posted) clear();
    } finally {
      writing.current = false;
      setSaving(false);
    }
  };
  return { writing, saving, submit };
}
