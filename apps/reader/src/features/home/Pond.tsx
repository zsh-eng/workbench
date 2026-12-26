export function Pond() {
  const trees = [
    [13, 20],
    [20, 32],
    [29, 27],
    [36, 40],
    [44, 35],
    [51, 49],
    [60, 31],
    [66, 40],
    [112, 27],
    [120, 32],
    [126, 22],
    [138, 21],
    [208, 25],
    [218, 36],
    [225, 23],
    [236, 30],
    [245, 44],
    [253, 29],
    [263, 34],
    [275, 24],
  ] as const;
  return (
    <svg
      className="mx-auto w-[187px] max-w-full"
      viewBox="0 0 290 99"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="182" cy="38" r="28" fill="var(--yellow-secondary)" stroke="none" />
      <path
        d="M1 68h287M96 65q9-5 17-3l13-4 9 1 9-4h12l8-3 25 4 14-5 7 1 27 13"
        fill="var(--background)"
      />
      <path
        d="M132 62l17-3 8 1 8-4 12 2m-24-3 9-2 18 3m3 5 12-5 16-1m-17 3 22-1"
        strokeWidth=".8"
      />
      {trees.map(([x, h]) => (
        <g key={x} transform={"translate(" + x + " " + (65 - h) + ") scale(" + h / 40 + ")"}>
          <path
            d="M0 1l-5 12 4-2-7 12 5-2-7 11 9-3v10h2V29l8 4-6-12 5 3-7-14 4 3z"
            fill="currentColor"
          />
          <path d="M1 15l2 3m-4 5-3 3m5-3 3 4" stroke="var(--background)" strokeWidth=".8" />
        </g>
      ))}
      <path
        d="M5 68l10-5 9-1 10-4 10 2 8-3 11 3 18-3 15 1 19 5 15 5zm182 0 16-4 13-3 11 1 10-6 14 3 10 4 12-1 10 6"
        fill="currentColor"
      />
      <path
        d="M28 66l10-4 5 2m-8 2 7-2 14 1m-2-3 9 2m162 2 14-5 5 2m-8 2 5-2m9 3 10-1"
        stroke="var(--background)"
        strokeWidth="1"
      />
      <path d="M66 61V45l13-13 12 13v16z" fill="var(--background)" />
      <path d="M78 32h22l11 14H89zm13 14h17v15H91z" fill="currentColor" />
      <path d="M95 38v-9h4v10M64 46l15-15 13 15M76 61V48h6v13" fill="var(--background)" />
      <path d="M95 49h8v7h-8z" fill="var(--yellow-secondary)" />
      <path d="M99 49v7m-4-3h8m-32 7V49m-2-2h5m10 0h4m-4 4h4m-4 4h4M78 39v2m-1 12v1" />
      <path d="M96 24c7-3-3-5 3-9s2-6 5-8M152 22q5-1 7 3 2-6 8-5m-36 10q5 0 6 3 1-5 6-4m-17-11q4 0 5 3 1-5 6-5" />
      <path
        d="M7 72h34m-18 4h47m-27-4h52M56 79h22m-6-3h14m-3 4h16m-26 3h12m-58-3h6m7 4h12m6 3h20m-5 4h6m22-19h18m-2 5h16m-8-5h14m53 0h24m-10 4h14m-3-4h48m-39 4h23m-9 4h23m-76-1h20m5 0h20m-27 4h12m-8 4h18m-15 5h8m3-8h9m2-8h33m-24-5h28"
        strokeWidth="1"
        opacity=".8"
      />
      <path d="M139 73h23m-12 3h13m-25 8h17m-4 3h28m-20 3h13m-8 4h11m-15 3h7m9-24h10m-61 15h15m-41-4h10m-15 4h5m22-7h11" />
      <path d="M145 77q17 4 38 0l-7 5h-23z" fill="currentColor" />
      <path d="M149 78l30-1m-14 0 11 9" />
    </svg>
  );
}
