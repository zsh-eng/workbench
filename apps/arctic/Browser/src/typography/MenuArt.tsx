// Small two-tone illustrations for reading commands. The same silhouettes
// follow a command from the library to the reader and the long-press plate.
import type { ReactNode } from "react";

function drawing(art: ReactNode) {
  return function MenuArt() {
    return (
      <svg
        className="menu-art"
        aria-hidden="true"
        viewBox="0 0 24 24"
        width="24"
        height="24"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {art}
      </svg>
    );
  };
}

export const SavedBook = drawing(
  <g transform="rotate(-9 12 12)">
    <rect x="4" y="2" width="16" height="20" rx="3" fill="#376a99" />
    <rect x="5" y="16.9" width="14" height="3.9" rx="1.8" fill="#fff4e1" />
    <path fill="#68a3d9" d="M7 2h11q2 0 2 2v12H7q-2 0-3 1V5q0-3 3-3Z" />
    <path stroke="#376a99" strokeWidth="1.3" d="M7.5 3v12" />
    <path stroke="white" strokeWidth="1.6" d="M11 6h5.5" />
    <path fill="#f2674e" d="M12 18h4v5l-2-1.5-2 1.5Z" />
  </g>,
);
export const Ribbon = drawing(
  <g transform="rotate(9 12 12)">
    <path
      fill="#db5645"
      d="M5 5q0-3 3-3h8q3 0 3 3v16q0 2-1.6.9L12 18l-5.4 3.9Q5 23 5 21Z"
    />
    <path fill="#fb8166" d="M5 5q0-3 3-3h8q3 0 3 3v2L5 15Z" />
    <path stroke="#fff4df" strokeWidth="1.6" d="M9 6h6" />
  </g>,
);
export const ArchiveBox = drawing(
  <>
    <rect x="3.5" y="7" width="17" height="14" rx="2.6" fill="#ce8950" />
    <path fill="#efb26e" d="M3.5 10h17v7q0 2-2 2h-13q-2 0-2-2Z" />
    <rect x="1.5" y="3.5" width="21" height="6" rx="2" fill="#f6c988" />
    <path stroke="#915733" strokeWidth="2" d="M9.5 13h5" />
  </>,
);
export const FinishedSeal = drawing(
  <>
    <circle cx="12" cy="12.8" r="10" fill="#327563" />
    <circle cx="12" cy="11.3" r="9.8" fill="#57ab8a" />
    <path stroke="white" strokeWidth="2.4" d="m7.2 11.3 3.1 3.2 6.6-6.6" />
  </>,
);
export const StoppedSeal = drawing(
  <>
    <circle cx="12" cy="12.8" r="10" fill="#697481" />
    <circle cx="12" cy="11.3" r="9.8" fill="#98a2b2" />
    <path stroke="white" strokeWidth="2.5" d="M7.7 11.3h8.6" />
  </>,
);
export const Marker = drawing(
  <>
    <path stroke="#f7cc52" strokeWidth="3" d="M3 20.5h17" />
    <g transform="rotate(39 12 12)">
      <path fill="#765331" d="M10 17h4v4l-4 2Z" />
      <path fill="#d78d24" d="M8 13h8l-2 5h-4Z" />
      <rect x="8" y="0" width="8" height="15" rx="2" fill="#ffcd50" />
      <path stroke="#fff0ac" strokeWidth="1.6" d="M10.5 3v8" />
      <path stroke="#bd751b" strokeWidth="1.3" d="M8.5 13h7" />
    </g>
  </>,
);
export const Books = drawing(
  <>
    <rect x="2" y="4" width="5.5" height="17" rx="1.5" fill="#6397c5" />
    <rect x="8.5" y="2" width="5" height="19" rx="1.5" fill="#dc725a" />
    <path stroke="#ffedd8" strokeWidth="1.3" d="M3 8h3.5m3-2h3m-3 11h3" />
    <rect
      x="17"
      y="5"
      width="5"
      height="16"
      rx="1.5"
      transform="rotate(-15 19 20)"
      fill="#e8ae53"
    />
  </>,
);

function queueSheet(remove: boolean) {
  return drawing(
    <>
      <rect x="2.5" y="2" width="16" height="20" rx="3" fill="#9384c6" />
      <path stroke="#fff" strokeWidth="1.6" d="M6.5 7h8m-8 4h6m-6 4h2" />
      <circle cx="17" cy="16.5" r="6.5" fill="#5d529b" />
      <path
        stroke="white"
        strokeWidth="1.7"
        d={remove ? "M14 16.5h6" : "M14 16.5h6m-3-3v6"}
      />
    </>,
  );
}
export const QueueAdd = queueSheet(false);
export const QueueRemove = queueSheet(true);
