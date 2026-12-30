import { useCallback, useLayoutEffect, useRef, useState } from "react";

/** The design examples and local drafts accept synchronously. A host-backed
 * note clears only on acknowledgement. If its field is no longer mounted,
 * the caller can retain an unconfirmed submission elsewhere in the window. */
export type CommentSave = void | Promise<boolean | { recover: () => void }>;

export function useCommentSave() {
  const mounted = useRef(true);
  // Either order is possible. Move a failed save out of the field when
  // leaving, or recover straight away if its answer arrives after leaving.
  const failed = useRef<(() => void) | null>(null);
  const leave = useCallback(() => {
    const recover = failed.current;
    failed.current = null;
    recover?.();
  }, []);
  const discard = () => {
    failed.current = null;
  };
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      leave();
    };
  }, [leave]);
  const writing = useRef(false);
  const [saving, setSaving] = useState(false);
  const submit = async (save: () => CommentSave, clear: () => void) => {
    if (writing.current) return;
    const posted = save();
    discard();
    if (!posted) return clear();
    writing.current = true;
    setSaving(true);
    try {
      const result = await posted;
      if (result === true) clear();
      else if (result) {
        failed.current = result.recover;
        if (!mounted.current) leave();
      }
    } finally {
      writing.current = false;
      setSaving(false);
    }
  };
  return { writing, saving, submit, leave, discard };
}
