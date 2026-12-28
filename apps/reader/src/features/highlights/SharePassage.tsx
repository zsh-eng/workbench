import { ChevronLeft, ChevronRight, Download, Share } from "lucide-react";
import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { layOutPassage, type PassageImage } from "./passage-image";

type Layout = Awaited<ReturnType<typeof layOutPassage>>;

export function SharePassage({ passage, close }: { passage: PassageImage; close: () => void }) {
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
  return (
    <Dialog
      defaultOpen
      onOpenChangeComplete={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="max-h-[calc(100dvh-2rem-2*max(env(safe-area-inset-top),env(safe-area-inset-bottom)))] grid-rows-[auto_minmax(0,1fr)] gap-3 p-4 max-[375px]:max-w-[calc(100%-1rem)] max-[375px]:p-3 sm:p-5">
        <div className="mr-10 flex min-h-9 items-center justify-between">
          <DialogTitle>Share passage</DialogTitle>
          {layout && layout.count > 1 && (
            <div className="flex items-center">
              <Button
                variant="ghost"
                size="icon"
                aria-label="Previous image"
                disabled={!index}
                onClick={() => setIndex(index - 1)}
              >
                <ChevronLeft />
              </Button>
              <span role="status" className="text-xs whitespace-nowrap tabular-nums">
                {index + 1} / {layout.count}
              </span>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Next image"
                disabled={index + 1 === layout.count}
                onClick={() => setIndex(index + 1)}
              >
                <ChevronRight />
              </Button>
            </div>
          )}
        </div>
        {layout ? (
          <Paper key={index} layout={layout} index={index} />
        ) : (
          <p role="status">
            {layout === null ? "Couldn’t prepare this image." : "Preparing image…"}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Paper({ layout, index }: { layout: Layout; index: number }) {
  const [file, setFile] = useState<{
    data: File;
    url: string;
    share: boolean;
    alt: string;
  } | null>();
  const [failed, setFailed] = useState(false);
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
  async function share() {
    if (!file) return;
    try {
      await navigator.share({ files: [file.data] });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) setFailed(true);
    }
  }
  return (
    <div className="grid min-h-0 grid-rows-[minmax(0,1fr)_auto] gap-4">
      <div className="overflow-auto overscroll-contain rounded-lg border">
        <div style={{ aspectRatio: layout.aspectRatio }}>
          {file && <img src={file.url} alt={file.alt} className="block w-full" />}
        </div>
      </div>
      {file ? (
        <div>
          {failed && (
            <p role="status" className="mb-2 text-sm">
              Couldn’t share. Download the image instead.
            </p>
          )}
          <div className="flex justify-center gap-2">
            <Button
              render={<a href={file.url} download={file.data.name} />}
              variant={file.share ? "outline" : "default"}
              className="h-11 flex-1 rounded-full"
            >
              <Download />
              Download PNG
            </Button>
            {file.share && (
              <Button className="h-11 flex-1 rounded-full" onClick={share}>
                <Share />
                Share
              </Button>
            )}
          </div>
        </div>
      ) : (
        <p className="py-3 text-center text-sm" role="status">
          {file === null ? "Couldn’t save this image." : "Preparing image…"}
        </p>
      )}
    </div>
  );
}
