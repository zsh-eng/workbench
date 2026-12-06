import { SYNC_STATUS_STORAGE_KEY } from "@/lib/sync-service";
import type { LabAccount } from "@/features/sync-lab/runtime";
import type { FrameData, ScreenId } from "../frames";
import { accountFor, SIGNED_OUT } from "./account";
import type { FrameStart } from "./boot";
import {
  sampleRows,
  writeRows,
  yourRows,
  yourRowsFor,
  type FrameBooks,
} from "./seed";

/** Your library, read once per frame, the first time a frame shows it. */
let yours: Promise<FrameBooks> | null = null;

const EMPTY: FrameBooks = {
  rows: { tables: {}, files: [] },
  readerBookId: null,
};

/**
 * The account this device remembers, read from its storage and nowhere
 * else: Yours shows your name, as your own Library would.
 */
function yourAccount(): LabAccount {
  try {
    const saved = JSON.parse(
      localStorage.getItem(SYNC_STATUS_STORAGE_KEY) ?? "null",
    ) as {
      user?: { userId: string; name?: string; email?: string };
      expired?: boolean;
    } | null;
    if (!saved?.user) return SIGNED_OUT;
    return {
      status: saved.expired ? "expired" : "signed-in",
      user: {
        id: saved.user.userId,
        name: saved.user.name ?? "",
        email: saved.user.email ?? "",
      },
    };
  } catch {
    return SIGNED_OUT;
  }
}

/** The books for a screen in a state, from the sample, nowhere, or yours. */
async function booksFor(
  screen: ScreenId,
  state: string,
  data: FrameData,
  deviceId: string,
): Promise<FrameBooks> {
  // A new reader has no books and no account, whatever the stage holds.
  if (screen === "home") return EMPTY;
  // The Reader always has a book open: with Empty, or with no book of
  // yours that it can open, it opens the sample's.
  if (screen === "reader") {
    if (data === "yours") {
      yours ??= yourRows();
      const mine = await yours;
      if (mine.readerBookId) return yourRowsFor(mine, screen, state);
    }
    return sampleRows({ deviceId, screen, state });
  }
  if (data === "empty" || (screen === "library" && state === "empty"))
    return EMPTY;
  if (data === "yours") {
    yours ??= yourRows();
    return yourRowsFor(await yours, screen, state);
  }
  return sampleRows({ deviceId, screen, state });
}

/**
 * Puts the screen's books in the frame's database, and signs the frame's
 * reader in or out to match: the sample reader, nobody, or you. A load that
 * a newer choice has cancelled changes nothing: your books, read slowly,
 * must not land after the sample that was chosen next.
 */
export async function loadFrameBooks(
  start: Pick<FrameStart, "deviceId" | "account">,
  screen: ScreenId,
  state: string,
  data: FrameData,
  signal?: { readonly cancelled: boolean },
): Promise<FrameBooks> {
  const books = await booksFor(screen, state, data, start.deviceId);
  if (signal?.cancelled) return books;
  await writeRows(books.rows);
  if (signal?.cancelled) return books;
  const sampleAccount = accountFor(screen, state);
  start.account.set(
    data === "yours" && sampleAccount !== SIGNED_OUT
      ? yourAccount()
      : sampleAccount,
  );
  return books;
}
