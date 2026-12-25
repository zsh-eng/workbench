import { ArrowUpRight, Link2, Share } from "lucide-react";
import { reportError, showToast } from "../state";
import type { Sample } from "./Study";

export async function copyLink(url: string) {
  try {
    await navigator.clipboard.writeText(url);
    showToast("Link copied", undefined, { brief: true });
  } catch {
    // Clipboard permission can be unavailable in a browser or embedded view.
    window.prompt("Copy this link", url);
  }
}

export function ArticleLinks({
  article,
  close,
}: {
  article: Sample;
  close: () => void;
}) {
  const { title, url } = article;
  return (
    <div className="article-links">
      <button
        onClick={() => {
          void copyLink(url);
          close();
        }}
      >
        <Link2 /> Copy link
      </button>
      <button
        onClick={() => {
          window.open(url, "_blank", "noopener,noreferrer");
          close();
        }}
      >
        <ArrowUpRight /> Open original
      </button>
      {typeof navigator.share === "function" && (
        <button
          onClick={() => {
            void navigator.share({ title, url }).catch((reason: Error) => {
              if (reason.name !== "AbortError") reportError(reason);
            });
            close();
          }}
        >
          <Share /> Share
        </button>
      )}
    </div>
  );
}
