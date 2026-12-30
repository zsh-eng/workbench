import { ChevronLeft, ChevronRight, Copy, Download, Share } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { layOutPassage, type PassageImage } from "./passage-image";

type Layout = Awaited<ReturnType<typeof layOutPassage>>;

export function SharePassage({ passage }: { passage: PassageImage }) {
  const [layout, setLayout] = useState<Layout | null>();
  const [index, setIndex] = useState(0);
  useEffect(() => {
    let live = true;
    void layOutPassage(passage).then(
      (result) => {
        if (live) setLayout(result);
      },
      () => {
        if (live) setLayout(null);
      },
    );
    return () => {
      live = false;
    };
  }, [passage]);
  if (!layout)
    return (
      <p role="status" className="px-5 py-10 text-center text-sm">
        {layout === null ? "Couldn’t prepare this image." : "Preparing image…"}
      </p>
    );
  return (
    <div className="flex min-h-0 flex-col px-5 pt-2 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
      {layout.count > 1 && (
        <div className="flex items-center justify-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            className="size-11 rounded-full"
            aria-label="Previous image"
            disabled={!index}
            onClick={() => setIndex(index - 1)}
          >
            <ChevronLeft />
          </Button>
          <span role="status" className="text-sm whitespace-nowrap tabular-nums">
            {index + 1} / {layout.count}
          </span>
          <Button
            variant="ghost"
            size="icon"
            className="size-11 rounded-full"
            aria-label="Next image"
            disabled={index + 1 === layout.count}
            onClick={() => setIndex(index + 1)}
          >
            <ChevronRight />
          </Button>
        </div>
      )}
      <Paper key={index} layout={layout} index={index} />
    </div>
  );
}

function Paper({ layout, index }: { layout: Layout; index: number }) {
  const [file, setFile] = useState<{
    data: File;
    url: string;
    share: boolean;
    alt: string;
  } | null>();
  const [feedback, setFeedback] = useState("");
  useEffect(() => {
    let live = true;
    let url: string | undefined;
    async function prepare() {
      const { data, alt } = await layout.image(index);
      if (!live) return;
      url = URL.createObjectURL(data);
      let share = false;
      try {
        share = typeof navigator.share === "function" && !!navigator.canShare?.({ files: [data] });
      } catch {
        /* File sharing may be blocked in this browser. */
      }
      setFile({ data, url, share, alt });
    }
    void prepare().catch(() => {
      if (live) setFile(null);
    });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [layout, index]);
  // A desktop browser may allow pasting a PNG into a post without
  // offering a system share sheet. Keep the download in both cases.
  const canCopy =
    typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function";
  async function copy() {
    if (!file) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": file.data })]);
      setFeedback("Image copied.");
    } catch {
      setFeedback("Couldn’t copy. Download the image instead.");
    }
  }
  async function share() {
    if (!file) return;
    try {
      await navigator.share({ files: [file.data] });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError"))
        setFeedback("Couldn’t share. Download the image instead.");
    }
  }
  return (
    <>
      <div data-detent-scroll="" className="order-first min-h-0 overflow-y-auto pb-0!">
        <div
          className="overflow-hidden rounded-xl border"
          style={{ aspectRatio: layout.aspectRatio }}
        >
          {file && <img src={file.url} alt={file.alt} className="block w-full" />}
        </div>
      </div>
      <div className={layout.count === 1 ? "mt-4 shrink-0" : "shrink-0"}>
        {file ? (
          <>
            {feedback && (
              <p role="status" className="mb-2 text-sm">
                {feedback}
              </p>
            )}
            <div className="flex justify-center gap-2">
              <Button
                render={<a href={file.url} download={file.data.name} />}
                variant={file.share || canCopy ? "outline" : "default"}
                className="h-11 flex-1 rounded-full px-2"
              >
                <Download />
                Download PNG
              </Button>
              {file.share ? (
                <Button className="h-11 flex-1 rounded-full px-2" onClick={share}>
                  <Share />
                  Share
                </Button>
              ) : canCopy ? (
                <Button className="h-11 flex-1 rounded-full px-2" onClick={copy}>
                  <Copy />
                  Copy image
                </Button>
              ) : null}
            </div>
          </>
        ) : (
          <p className="py-3 text-center text-sm" role="status">
            {file === null ? "Couldn’t save this image." : "Preparing image…"}
          </p>
        )}
      </div>
    </>
  );
}
