import { BookOpen, Star } from "lucide-react";
import type { Book, Source } from "./snapshot";
import { icons } from "./icons";

export function Cover({ book, enlarge = false }: { book: Book; enlarge?: boolean }) {
  return book.cover ? (
    <img
      className="jr-cover"
      src={book.cover}
      alt={enlarge ? book.title : ""}
      draggable={false}
      loading={enlarge ? "eager" : "lazy"}
      {...(enlarge
        ? {
            "data-lightbox": "",
            role: "button",
            tabIndex: 0,
            "aria-label": "Enlarge cover of " + book.title,
          }
        : {})}
    />
  ) : (
    <span className="jr-cover jr-cloth" aria-hidden>
      <BookOpen size={15} />
      <span>{book.title}</span>
    </span>
  );
}

export function Icons({ list }: { list: readonly Source[] }) {
  return (
    <span className="jr-icons">
      {list.map((name) => (
        <img key={name} src={icons[name]} alt={name} title={name} />
      ))}
    </span>
  );
}

export function Rating({ book }: { book: Book }) {
  return book.stars ? (
    <span className="jr-rating" aria-label={book.stars + " out of 5 stars"}>
      {book.stars}
      <Star size={13} fill="currentColor" />
    </span>
  ) : null;
}

export function shortDate(date: string, year = false) {
  return date
    ? new Date(date + "T12:00").toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: year ? "numeric" : undefined,
      })
    : "Undated";
}

const monthYear = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric" });
export function monthName(key: string) {
  return monthYear.format(new Date(key + "-01T12:00"));
}
