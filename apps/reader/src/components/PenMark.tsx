import type { SVGProps } from "react";

/** The icon's open book (public/icon.svg). */
const SPREAD =
  "M58 190C73 176 81 159 100 152C120 145 139 145 158 152C177 159 185 176 200 190C215 176 223 159 242 152C262 145 281 145 300 152C319 159 331 173 342 190C346 196 348 201 347 208C346 216 346 226 338 228C319 233 314 201 296 194C277 187 259 187 240 194C222 201 214 217 200 230C186 217 178 201 160 194C141 187 123 187 104 194C86 201 74 212 62 228C58 234 55 239 55 246C56 254 58 264 66 266C84 270 89 242 106 236C124 230 142 229 160 236C178 243 186 258 200 270C214 258 222 243 240 236C258 229 276 230 294 236C311 242 320 255 334 266";

/** The icon's band (public/icon.svg), which the open book lies over. */
const ICON_BAND =
  "M68 178H343Q348 178 348 187V204Q348 230 332 230H57Q52 230 52 221V204Q52 178 68 178Z";

/** A broad nib at 30°: where the pen lays the path down, edge to edge. */
const BROAD_NIB = [
  "-8.7 5",
  "-7.2 4.2",
  "-5.8 3.3",
  "-4.3 2.5",
  "-2.9 1.7",
  "-1.4 0.8",
  "0 0",
  "1.4 -0.8",
  "2.9 -1.7",
  "4.3 -2.5",
  "5.8 -3.3",
  "7.2 -4.2",
  "8.7 -5",
];

/** The same angle, a little narrower, for the hand's smaller turns. */
const FIST_NIB = [
  "-7.3 4.2",
  "-6 3.5",
  "-4.8 2.8",
  "-3.6 2.1",
  "-2.4 1.4",
  "-1.2 0.7",
  "0 0",
  "1.2 -0.7",
  "2.4 -1.4",
  "3.6 -2.1",
  "4.8 -2.8",
  "6 -3.5",
  "7.3 -4.2",
];

/** The same angle, a narrower nib, for writing. */
const WRITING_NIB = [
  "-3.8 2.4",
  "-2.7 1.7",
  "-1.6 1",
  "-0.5 0.3",
  "0.5 -0.3",
  "1.6 -1",
  "2.7 -1.7",
  "3.8 -2.4",
];

/** The same angle, a fine nib, for drawings about 52 px across. */
const THEME_NIB = [
  "-2.6 1.5",
  "-2.08 1.2",
  "-1.56 0.9",
  "-1.04 0.6",
  "-0.52 0.3",
  "0 0",
  "0.52 -0.3",
  "1.04 -0.6",
  "1.56 -0.9",
  "2.08 -1.2",
  "2.6 -1.5",
];

type Shape = {
  viewBox: string;
  d: string;
  nib: readonly string[];
  /** Drawn first, in --highlighter-band, a little off the line. */
  band?: string;
  /** Moves the band, as the icon's sits lower than its path. */
  bandOffset?: string;
};

/**
 * Reader's pen marks, drawn as its icon is (public/icon.svg): one path laid
 * down along a nib. Icon is the icon's open book over the highlighter's
 * band; Manicule is a pointing hand, a fist with its finger out, which
 * points at the one action on a page or names a mark; Word is "reader"
 * written in one stroke, a signature. Page, a page over the band, is a
 * finished book; Quote, a pair of opening quotation marks, is a shared
 * highlight. Sun, Moon and Half are Light, Dark and Match system;
 * their band is the fill that marks the chosen one.
 * The strokes are in ink, the text colour, and the band in
 * --highlighter-band. Size a mark with a class; `strokeWidth` is in the
 * path's units, so a smaller mark takes a heavier one.
 */
const MARKS = {
  icon: {
    viewBox: "30 120 340 180",
    d: SPREAD,
    nib: BROAD_NIB,
    band: ICON_BAND,
    bandOffset: "0 6",
  },
  manicule: {
    viewBox: "36 108 352 200",
    d: "M64.3 138.9C59 182.9 57 235.2 61.1 283.4C63.2 270.9 71.6 263.5 84.2 262.5C115.6 262.5 140.8 274 165.9 277.1C193.1 280.3 216.2 273 214.1 258.3C213 249.9 203.6 246.8 193.1 247.8C214.1 248.9 233 241.5 229.8 227.9C227.7 219.5 218.3 217.4 207.8 218.5C228.8 219.5 247.6 213.2 244.5 200.7C242.4 192.3 234 190.2 224.6 191.2C267.5 195.4 319.9 193.3 348.2 188.1C367 183.9 371.2 166.1 354.5 160.9C327.2 155.6 295.8 161.9 268.6 161.9C279 155.6 277 138.9 258.1 135.7C233 131.5 205.7 134.7 182.7 132.6C153.3 130.5 128.2 138.9 107.2 149.3C96.8 154.6 90.5 159.8 82.1 161.9C73.7 163 67.4 163 60.1 161.9",
    nib: FIST_NIB,
  },
  word: {
    viewBox: "-10 30 670 160",
    d: "M0 170C14 170 26 171 40 170C48 169 56 170 63 166C74 160 79 150 86 140C93 131 95 122 102 112C104 109 104 102 108 103C112 104 110 109 112 112C115 114 117 118 120 118C126 119 131 110 135 113C141 117 136 125 135 132C133 140 127 146 127 154C127 159 128 165 133 167C137 170 142 166 147 164C157 160 163 153 171 146C178 139 186 134 189 124C191 119 192 113 188 108C186 105 181 103 177 104C170 106 167 112 163 118C159 126 157 133 158 142C158 149 159 155 164 160C169 165 174 167 181 166C190 165 196 159 203 154C214 146 220 137 230 128C237 122 250 121 250 112C249 107 242 105 237 105C229 105 224 112 218 118C212 126 209 134 208 144C208 152 207 161 214 165C220 168 226 164 231 160C239 154 242 147 246 138C251 129 252 121 255 112C253 122 250 130 249 140C248 148 246 155 250 162C252 166 256 168 260 168C267 168 271 162 276 158C287 149 292 140 302 130C309 124 322 122 321 113C321 108 314 105 309 105C301 105 296 112 290 118C284 126 281 134 280 144C280 152 279 161 286 165C292 168 298 164 303 160C311 154 314 147 318 138C326 122 327 107 332 90C336 74 339 61 343 44C340 61 337 75 334 92C330 109 326 123 325 140C324 148 322 155 326 162C328 166 332 168 336 168C343 168 347 161 352 158C360 153 368 152 375 146C383 140 390 134 393 124C395 119 396 113 392 108C390 105 385 103 381 104C374 106 371 112 367 118C363 126 361 133 362 142C362 149 363 155 368 160C373 165 378 167 385 166C394 165 400 159 407 154C416 148 424 144 431 136C438 128 440 119 446 110C448 107 449 101 453 102C456 103 455 108 456 111C459 113 461 117 465 117C470 118 475 109 480 112C485 116 480 125 479 132C477 140 471 146 471 154C472 160 474 165 478 168C485 172 492 170 500 170C522 171 538 170 560 170C589 170 611 170 640 170",
    nib: WRITING_NIB,
  },
  page: {
    viewBox: "30 80 344 228",
    d: "M46 262C63 256 76 248 94 246C114 244 130 246 148 252C169 259 181 273 200 284C204 265 206 249 212 230C219 208 225 190 238 170C251 151 263 137 282 124C299 112 320 89 336 102C351 114 332 136 326 154C319 175 312 192 300 210C288 228 277 241 260 254C246 266 208 264 216 280C225 297 246 264 264 258C281 253 294 247 312 248C329 249 340 257 356 262",
    nib: BROAD_NIB,
    band: ICON_BAND,
    bandOffset: "1 62",
  },
  quote: {
    viewBox: "50 44 120 80",
    d: "M92 58C86 64 79 67 74 74C69 80 65 86 63 94C62 99 62 104 64 108C66 111 68 114 72 114C76 114 79 111 80 108C81 105 78 102 77 99M156 58C150 64 143 67 138 74C133 80 129 86 127 94C126 99 126 104 128 108C130 111 132 114 136 114C140 114 143 111 144 108C145 105 142 102 141 99",
    nib: BROAD_NIB,
  },
  sun: {
    viewBox: "4 4 94 94",
    d: "M50 30C61 30 70 39 70 50C70 61 61 70 50 70C39 70 30 61 30 50C30 40 38 31 48 30M81 50L90 50M71.9 71.9L78.3 78.3M50 81L50 90M28.1 71.9L21.7 78.3M19 50L10 50M28.1 28.1L21.7 21.7M50 19L50 10M71.9 28.1L78.3 21.7",
    nib: THEME_NIB,
    band: "M33.5 52A18 18 0 1 0 69.5 52A18 18 0 1 0 33.5 52Z",
  },
  moon: {
    viewBox: "4 4 94 94",
    d: "M63 15C41 17 24 33 24 52C24 72 40 86 60 86C72 86 81 80 85 71C65 76 48 66 46 48C45 34 52 22 63 15",
    nib: THEME_NIB,
    band: "M65 18C43 20 26 36 26 55C26 75 42 89 62 89C74 89 83 83 87 74C67 79 50 69 48 51C47 37 54 25 65 18Z",
  },
  half: {
    viewBox: "4 4 94 94",
    d: "M50 17C68 17 83 32 83 50C83 68 68 83 50 83C32 83 17 68 17 50C17 33 30 19 47 17C49 38 49 62 50 83",
    nib: THEME_NIB,
    band: "M52 23A30 30 0 0 1 52 83Z",
  },
} as const satisfies Record<string, Shape>;

/** `band={false}` leaves the band out: a choice fills only the chosen mark. */
export function PenMark({
  mark,
  strokeWidth,
  band = true,
  ...props
}: { mark: keyof typeof MARKS; strokeWidth: number; band?: boolean } & Omit<
  SVGProps<SVGSVGElement>,
  "viewBox"
>) {
  const shape: Shape = MARKS[mark];
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={shape.viewBox}
      fill="none"
      aria-hidden="true"
      {...props}
    >
      {band && shape.band && (
        <path
          d={shape.band}
          transform={
            shape.bandOffset ? `translate(${shape.bandOffset})` : undefined
          }
          fill="var(--highlighter-band)"
        />
      )}
      <g
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {shape.nib.map((offset) => (
          <path key={offset} d={shape.d} transform={`translate(${offset})`} />
        ))}
      </g>
    </svg>
  );
}
