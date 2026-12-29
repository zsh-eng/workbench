import type { ReadingStatus } from "@/lib/db";
import { BookMarked, BookOpen, CheckCircle, XCircle, type LucideIcon } from "lucide-react";

export interface ReadingStatusOption {
  value: ReadingStatus;
  label: string;
  icon: LucideIcon;
}

export const READING_STATUS_LABELS: Record<ReadingStatus, string> = {
  "want-to-read": "Want to read",
  reading: "Reading",
  finished: "Finished",
  dnf: "Did not finish",
};

export const READING_STATUS_OPTIONS: ReadingStatusOption[] = [
  {
    value: "want-to-read",
    label: READING_STATUS_LABELS["want-to-read"],
    icon: BookMarked,
  },
  { value: "reading", label: READING_STATUS_LABELS.reading, icon: BookOpen },
  {
    value: "finished",
    label: READING_STATUS_LABELS.finished,
    icon: CheckCircle,
  },
  { value: "dnf", label: READING_STATUS_LABELS.dnf, icon: XCircle },
];
