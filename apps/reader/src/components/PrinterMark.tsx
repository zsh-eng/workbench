import type { SVGProps } from "react";

type Mark =
  | "reader"
  | "pointer"
  | "book"
  | "quotes"
  | "time"
  | "sun"
  | "moon"
  | "half"
  | "calendar"
  | "chart";

/** Roman silhouettes for small controls, engraved details at display sizes.
 * Colour is a second ink, so the outline still works in monochrome. */
export function PrinterMark({
  mark,
  selected = false,
  ...props
}: SVGProps<SVGSVGElement> & { mark: Mark; selected?: boolean }) {
  const accent = (ink: string) => (selected ? `var(--${ink}-line)` : "currentColor");
  const viewBox =
    mark === "reader" ? "58 58 284 284" : mark === "pointer" ? "0 23 100 57" : "0 0 100 100";
  return (
    <svg aria-hidden="true" viewBox={viewBox} fill="currentColor" {...props}>
      {mark === "reader" && (
        <>
          <path
            className="dark:hidden"
            d="M320 83H177C110 83 74 115 74 160C74 203 107 229 150 233C161 236 165 245 165 259C165 291 147 301 106 303V312H221V93H247V312H261V161C261 119 281 100 320 92Z"
          />
          <path
            className="hidden dark:block"
            d="M320 83H177C110 83 76 115 76 160C76 202 109 228 151 232C162 234 166 243 166 258C166 290 147 301 106 303V312H219V93H249V312H262V161C262 119 282 100 320 92Z"
          />
          <circle cx="306" cy="291" r="22" fill="var(--destructive)" />
        </>
      )}
      {mark === "pointer" && (
        <g fillRule="evenodd">
          <path d="M2 34H23V73H2ZM10 63A3 3 0 1 0 16 63A3 3 0 1 0 10 63" />
          <path d="M28 38C35 36 38 28 51 28H89C99 28 100 41 89 42L64 44C69 46 69 51 65 54C68 56 67 62 63 64C65 71 59 75 53 75H43Q37 75 28 70ZM32 41V67Q39 71 45 71H55C61 71 61 66 56 66H49V63H58C64 63 65 57 59 57H51V54H60C65 54 66 48 60 48H55C49 55 43 57 37 58L36 55C46 53 51 47 52 42L89 38C94 38 94 32 89 32H51C41 32 39 39 32 41Z" />
        </g>
      )}
      {mark === "book" && (
        <>
          <path d="M4 25H10V74Q30 70 50 84Q70 70 90 74V25H96V82Q70 78 50 88Q30 78 4 82Z" />
          <path fill={accent("yellow")} d="M15 15C30 13 41 18 47 25V77Q34 66 15 68Z" />
          <path d="M85 15C70 13 59 18 53 25V77Q66 66 85 68Z" />
        </>
      )}
      {mark === "quotes" &&
        [0, 43].map((x) => (
          <path
            key={x}
            transform={`translate(${x} 0)`}
            fill={x ? accent("magenta") : "currentColor"}
            d="M45 16C22 26 10 42 10 61C10 77 19 84 30 84C40 84 47 77 47 67C47 58 40 51 31 51C27 51 25 50 26 46C28 36 36 27 47 20Z"
          />
        ))}
      {mark === "calendar" && (
        <>
          <path
            fillRule="evenodd"
            d="M8 19H92V90H8ZM15 38V83H85V38ZM26 8H34V19H26ZM66 8H74V19H66Z"
          />
          <path d="M25 48H35V58H25ZM45 48H55V58H45ZM65 48H75V58H65ZM25 66H35V76H25ZM45 66H55V76H45Z" />
          <circle cx="70" cy="71" r="8" fill={accent("green")} />
        </>
      )}
      {mark === "chart" && (
        <>
          <path d="M7 81H93V87H7ZM14 48H32V75H14ZM68 34H86V75H68Z" />
          <path fill={accent("blue")} d="M41 13H59V75H41Z" />
        </>
      )}
      {mark === "time" && (
        <>
          <path
            fillRule="evenodd"
            d="M17 7H83V13H17ZM17 87H83V93H17ZM24 17H76C76 33 68 40 55 50C68 60 76 67 76 83H24C24 67 32 60 45 50C32 40 24 33 24 17ZM30 22C32 34 40 40 50 47C60 40 68 34 70 22ZM30 78H70C68 65 59 60 50 53C41 60 32 65 30 78Z"
          />
          <path fill={accent("blue")} d="M35 30H65L50 44ZM28 79Q42 73 50 64Q58 73 72 79Z" />
        </>
      )}
      {mark === "sun" && (
        <>
          {Array.from({ length: 16 }, (_, i) => (
            <path
              key={i}
              transform={`rotate(${i * 22.5} 50 50)`}
              d={i % 2 ? "M48 20 49 11H51L52 20Z" : "M46 19Q49 11 49 3H51Q51 11 54 19Z"}
            />
          ))}
          <circle cx="50" cy="50" r="24" fill={accent("yellow")} />
        </>
      )}
      {mark === "moon" && (
        <>
          <path
            fill={accent("blue")}
            d="M57 10C34 9 12 26 12 51C12 74 30 90 52 90C72 90 87 76 91 57C85 64 76 68 66 68C49 68 37 55 37 39C37 26 45 15 57 10Z"
          />
          <path d="M69 18C70 32 72 35 83 37C72 38 70 41 69 55C67 41 66 38 55 37C66 35 67 32 69 18Z" />
        </>
      )}
      {mark === "half" && (
        <>
          {selected && <circle cx="50" cy="50" r="36" fill={accent("green")} />}
          <path
            fillRule="evenodd"
            d="M50 12A38 38 0 1 0 50 88A38 38 0 1 0 50 12ZM57 17A33.7 33.7 0 0 1 43 83Z"
          />
        </>
      )}
    </svg>
  );
}
