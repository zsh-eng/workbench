import { useMemo, useState } from "react";
import { useStoreQuery } from "@/lib/observe-stores";
import { PlaceHeader, usePlaceSearch } from "@/components/PlaceHeader";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  cachedHistory,
  importedHistory,
  journalRecords,
  replaceHistory,
  removeHistory,
  type ImportedHistory,
} from "@/data/journal";
import { useLibraryCoverUrls } from "@/hooks/use-library-cover-urls";
import { Journal } from "./Journal";
import { journalBooks } from "./snapshot";
import { icons } from "./icons";
function HistorySettings({
  history,
  close,
}: {
  history: ImportedHistory | null;
  close: () => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  async function update(file?: File) {
    setBusy(true);
    setError("");
    try {
      if (file) await replaceHistory(file);
      else await removeHistory();
      close();
    } catch (e) {
      setError(
        e instanceof SyntaxError || (e instanceof Error && e.name === "ZodError")
          ? "Choose a valid Reader history file (.json). Your journal is unchanged."
          : "Couldn’t save this change. Check the available storage and try again.",
      );
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent>
        <DialogTitle>{removing ? "Remove imported history?" : "Journal sources"}</DialogTitle>
        <DialogDescription>
          {removing
            ? "This removes Libby, Goodreads and Kindle history from this profile on this device. Reader books, sessions and notes stay intact."
            : "Reader updates automatically. A history file adds Libby, Goodreads and Kindle to this profile on this device. Keep the file to use it on another device."}
        </DialogDescription>
        {!removing && (
          <div className="space-y-3">
            {(["Libby", "Goodreads", "Kindle"] as const).map((s) => {
              const n = history?.books.filter((b) =>
                s === "Goodreads" ? b.goodreads : s === "Kindle" ? b.kindle : b.libby.length,
              ).length;
              return (
                <div key={s} className="flex items-center gap-3 text-sm">
                  <img alt="" className="size-6 rounded-md" src={icons[s]} />
                  {s}
                  <span className="ml-auto text-muted-foreground">
                    {n ? n + (n === 1 ? " book" : " books") : "No import"}
                  </span>
                </div>
              );
            })}
            {history?.books.some((b) => b.kindle) && (
              <p className="text-sm text-muted-foreground">
                Only dated highlights and sessions add Kindle days. Device timers stay with each
                book. Gaps can include reading in print or other apps.
              </p>
            )}
            {history?.readerFrom && (
              <p className="text-sm text-muted-foreground">
                From{" "}
                {new Date(history.readerFrom + "T12:00").toLocaleDateString("en-GB", {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                })}
                , Libby visits count as reference only. You can still search the passages.
              </p>
            )}
          </div>
        )}
        {error && (
          <p className="text-sm" role="alert">
            {error}
          </p>
        )}
        {removing ? (
          <div className="flex justify-end gap-2">
            <Button variant="ghost" disabled={busy} onClick={() => setRemoving(false)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={busy} onClick={() => void update()}>
              Remove history
            </Button>
          </div>
        ) : (
          <>
            <label className="flex min-h-11 cursor-pointer items-center justify-center rounded-full bg-foreground px-4 text-sm font-medium text-background focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2">
              {busy ? "Saving…" : history ? "Replace imported history" : "Import history"}
              <input
                className="sr-only"
                type="file"
                accept=".json"
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void update(file);
                }}
              />
            </label>
            {history && (
              <Button variant="ghost" disabled={busy} onClick={() => setRemoving(true)}>
                Remove imported history
              </Button>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
const emptyBooks: Awaited<ReturnType<typeof journalRecords>>["books"] = [];
const failed = Symbol("failed");
async function load<T>(read: () => Promise<T>): Promise<T | typeof failed> {
  try {
    return await read();
  } catch (error) {
    console.error("Couldn't read journal", error);
    return failed;
  }
}

export function JournalPage() {
  const search = usePlaceSearch();
  const [manage, setManage] = useState(false);
  const library = useStoreQuery(
    ["books", "readingState", "readingSessions", "highlights", "notes"],
    () => load(journalRecords),
  );
  const imports = useStoreQuery(
    ["journalImports"],
    () => load(importedHistory),
    "",
    cachedHistory(),
  );
  const error = library === failed || imports === failed;
  const records = library === failed ? undefined : library;
  const history = imports === failed ? undefined : imports;
  const books = useMemo(
    () => (records && history !== undefined ? journalBooks(records, history) : undefined),
    [records, history],
  );
  const { coverUrls } = useLibraryCoverUrls(records?.books ?? emptyBooks, {
    loadRemainingInBackground: true,
  });
  const data = useMemo(
    () =>
      books?.map((b) => (b.readerId ? { ...b, cover: coverUrls.get(b.readerId) ?? b.cover } : b)) ??
      [],
    [books, coverUrls],
  );
  return (
    <main className="jr-page">
      <h1 className="sr-only">Journal</h1>
      <PlaceHeader
        current="journal"
        search={search}
        label="Search journal"
        placeholder="Book or author"
      />
      {error ? (
        <p role="alert" className="py-24 text-center text-sm text-muted-foreground">
          Reading history couldn’t be loaded on this device.{" "}
          <button className="underline" onClick={() => window.location.reload()}>
            Retry
          </button>
        </p>
      ) : (
        <Journal
          records={records}
          ready={!!books}
          books={data}
          text={search.terms}
          manage={() => setManage(true)}
        />
      )}
      {manage && history !== undefined && (
        <HistorySettings history={history} close={() => setManage(false)} />
      )}
    </main>
  );
}
