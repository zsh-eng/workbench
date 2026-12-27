import { useEarlierIndex } from "../earlier/store";
import { useMemo, useState } from "react";
import { journalQuery } from "@/hooks/place-queries";
import { useQuery } from "@tanstack/react-query";
import { useStoreQuery } from "@/lib/observe-stores";
import { PlaceHeader, usePlaceSearch } from "@/components/PlaceHeader";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  accountHistory,
  cachedHistory,
  importedHistory,
  invalidHistoryId,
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
  invalidId,
  close,
}: {
  invalidId: string | null;
  history: (ImportedHistory & { fileId?: string }) | null;
  close: () => void;
}) {
  const target = invalidId ?? history?.fileId;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  async function update(file?: File) {
    setBusy(true);
    setError("");
    try {
      if (file) await replaceHistory(file);
      else await removeHistory(target);
      close();
    } catch (e) {
      setError(
        e instanceof SyntaxError || (e instanceof Error && e.name === "ZodError")
          ? "Choose a Reader history file (.json)."
          : e instanceof RangeError
            ? "Choose a file under 32 MB."
            : accountHistory
              ? "Couldn’t sync history. Check your connection and try again."
              : "Couldn’t save history. Check device storage.",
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
            ? target
              ? "Remove this import from all your devices? Reader books and progress will stay."
              : "Only imported history on this device will be removed."
            : invalidId
              ? "Reader can’t open this account import. Remove it to import another file."
              : accountHistory
                ? history?.fileId
                  ? "Synced across your devices."
                  : "Import a Reader history file (.json) across your devices."
                : "Import a Reader history file (.json) on this device. Imports don’t sync."}
        </DialogDescription>
        {!removing && !invalidId && (
          <div className="space-y-3">
            {history &&
              (["Libby", "Goodreads", "Kindle", "Play Books", "Readest", "NLB"] as const).map(
                (s) => {
                  const fields = {
                    Libby: "libby",
                    Goodreads: "goodreads",
                    Kindle: "kindle",
                    "Play Books": "playBooks",
                    Readest: "readest",
                    NLB: "nlb",
                  } as const;
                  const n = history.books.filter((b) =>
                    s === "Libby" ? b.libby.length : b[fields[s]],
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
                },
              )}
            {history?.readerFrom && (
              <p className="text-sm text-muted-foreground">
                Libby visits count as reference only from{" "}
                {new Date(history.readerFrom + "T12:00").toLocaleDateString("en-GB", {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                })}
                .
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
            {!target && (
              <label className="flex min-h-11 cursor-pointer items-center justify-center rounded-full bg-foreground px-4 text-sm font-medium text-background focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2">
                {busy
                  ? "Saving…"
                  : history && !accountHistory
                    ? "Replace imported history"
                    : "Import history"}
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
            )}
            {(history || invalidId) && (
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
  const { data: records, isError } = useQuery(journalQuery);
  const imports = useStoreQuery(
    ["journalImports"],
    () => load(importedHistory),
    "",
    cachedHistory(),
  );
  const invalidId = useStoreQuery(["journalImports"], invalidHistoryId);
  const error = isError || imports === failed;
  const history = imports === failed ? undefined : imports;
  const { editions } = useEarlierIndex();
  const books = useMemo(
    () => (records && history !== undefined ? journalBooks(records, history, editions) : undefined),
    [records, history, editions],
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
        <HistorySettings
          key={invalidId ?? history?.fileId ?? "local"}
          invalidId={invalidId ?? null}
          history={history}
          close={() => setManage(false)}
        />
      )}
    </main>
  );
}
